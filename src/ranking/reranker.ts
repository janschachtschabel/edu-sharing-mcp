/**
 * reranker.ts – Client-side relevance scoring + multi-query RRF reranking
 * Ported from wlo-search-app/src/searchStrategy.ts + api.ts.
 * Query expansion (variants, synonyms, stopwords) lives in query-expand.ts.
 */

import { logTerm } from '../server/log-privacy.js';
import type { EduNode, SearchResponse, SearchCriterion, NgsearchContentType } from '../repo/repo-api.js';
import { ngsearch, resolvePositiveInt } from '../repo/repo-api.js';
import type { QueryVariant } from './query-expand.js';
import { expandQuery } from './query-expand.js';
import { nodeTitle, queryTerms as signalTerms, termMatches } from '../nodes/node-match.js';
import { log } from '../server/logger.js';
import { PROFILE, dimension, type Dimension } from '../profile/profile.js';

/** Licences that earn the open-licence bonus: the profile's `OER` group, if it has one. */
const OPEN_LICENSES: readonly string[] = PROFILE.licenseGroups['OER'] ?? [];

/** Whether the node carries a value on the property the profile names for `name`. */
function hasValue(props: Record<string, string[]>, name: Dimension): boolean {
  const property = dimension(name)?.property;
  return !!property && !!props[property]?.[0];
}

// Candidate pool PER search variant for ranking — NOT the number of results
// delivered (that is maxResults). Smaller pool = faster/smaller fetches at
// minimally lower recall. Default 25 (reduced from 40), overridable via the
// ``POOL_SIZE`` env var.
const POOL_SIZE: number = resolvePositiveInt(process.env['POOL_SIZE'], 25, 'POOL_SIZE');

// Final-score blend: text/metadata quality dominates, cross-variant RRF
// consensus nudges the order, and appearing in several variants earns a small
// bonus capped below either weight — so consensus can break ties but never
// outvote actual relevance.
const QUALITY_WEIGHT = 0.8;
const RRF_WEIGHT = 0.1;
const APPEARANCE_BONUS_MAX = 0.1;

// ── Relevance Scoring ────────────────────────────────────────────────────────

// Scoring and the local matcher must agree on what counts as a hit — they were
// two copies of `text.includes(term)`, and the copy here decided the ranking a
// user sees. `termMatches` holds the rule and the measurement behind it.
const termInText = termMatches;

function computeRelevanceScore(node: EduNode, query: string): number {
  let score = 0;
  const props = node.properties ?? {};
  const queryLower = query.toLowerCase();
  // Drop stopwords: a stopword ("die", "und", …) must not act as a relevance
  // signal (a title merely containing "die" is not a match). Phrase-level checks
  // below still use the full `queryLower`, so exact-phrase matches are unaffected.
  const queryTerms = signalTerms(queryLower);

  // Shared title chain (node-match.ts) so a node titled only at cm:title /
  // node-level scores against its real title, not an empty string.
  const title = nodeTitle(node).toLowerCase();
  const desc  = (props['cclom:general_description']?.[0] ?? '').toLowerCase();
  const keywords = (props['cclom:general_keyword'] ?? []).map((k: string) => k.toLowerCase());
  const allKw = keywords.join(' ');

  // Title relevance. The phrase check goes through `termMatches` too: it awards
  // the largest single bonus here (+30), and for a ONE-WORD query it is exactly
  // the substring test the term branch below already had to give up. A phrase of
  // more than three characters — which every multi-word query is — still matches
  // anywhere, so real phrase behaviour is untouched.
  if (termInText(queryLower, title)) {
    score += 30;
    if (title === queryLower) score += 20;
    else if (title.startsWith(queryLower)) score += 10;
  } else {
    for (const term of queryTerms) {
      if (termInText(term, title)) score += 8;
    }
    if (queryTerms.length > 1 && queryTerms.every(t => termInText(t, title))) score += 12;
  }

  // Keyword relevance
  let kwHits = 0;
  for (const term of queryTerms) {
    if (keywords.includes(term)) { score += 10; kwHits++; }
    else if (termInText(term, allKw)) score += 5;
  }
  if (queryTerms.length > 1 && kwHits === queryTerms.length) score += 10;

  // Description relevance
  if (termInText(queryLower, desc)) score += 8;
  else { for (const term of queryTerms) { if (termInText(term, desc)) score += 3; } }

  // Penalty: not in title or keywords
  const inTitle = queryTerms.some(t => termInText(t, title));
  const inKw    = queryTerms.some(t => termInText(t, allKw));
  if (!inTitle && !inKw) score -= 20;

  // Metadata quality
  if (node.preview?.url && !node.preview.isIcon) score += 3;
  if (hasValue(props, 'educationalContext')) score += 2;
  if (hasValue(props, 'discipline')) score += 2;
  if (hasValue(props, 'learningResourceType')) score += 1;
  const licenseProperty = dimension('license')?.property;
  const license = licenseProperty ? props[licenseProperty]?.[0] ?? '' : '';
  if (license && OPEN_LICENSES.includes(license)) score += 3;
  if (desc.length > 100) score += 2;
  else if (desc.length > 30) score += 1;
  if (hasValue(props, 'publisher')) score += 1;
  if (props['ccm:wwwurl']?.[0] ?? node.content?.url) score += 1;

  return Math.max(score, 0);
}

// ── Merge + RRF ranking ──────────────────────────────────────────────────────

const RRF_K = 60;

interface ScoredNode {
  node: EduNode;
  nodeId: string;
  rrfScore: number;
  qualityScore: number;
  finalScore: number;
  appearances: number;
}

function getNodeId(node: EduNode): string {
  return node.ref?.id ?? node.properties?.['sys:node-uuid']?.[0] ?? '';
}

function isDeletedNode(node: EduNode): boolean {
  // Full title chain (incl. cm:title + node.title): a page variant titled only
  // at cm:title must not be misclassified as a deleted placeholder.
  const title = nodeTitle(node);
  const desc  = node.properties?.['cclom:general_description']?.[0] ?? '';
  if (title.includes('Element wurde gelöscht') || title.includes('Element was removed')) return true;
  if (desc.includes('Element wurde gelöscht') || desc.includes('Element was removed')) return true;
  if (!title.trim()) return true;
  return false;
}

function mergeAndRank(
  results: { variant: QueryVariant; response: SearchResponse }[],
  query: string,
): ScoredNode[] {
  const nodeMap = new Map<string, ScoredNode>();

  for (const { variant, response } of results) {
    for (let rank = 0; rank < response.nodes.length; rank++) {
      const node = response.nodes[rank];
      const nodeId = getNodeId(node);
      if (!nodeId) continue;
      const rrfContribution = variant.weight / (RRF_K + rank + 1);
      if (nodeMap.has(nodeId)) {
        const ex = nodeMap.get(nodeId)!;
        ex.rrfScore += rrfContribution;
        ex.appearances += 1;
      } else {
        nodeMap.set(nodeId, { node, nodeId, rrfScore: rrfContribution, qualityScore: 0, finalScore: 0, appearances: 1 });
      }
    }
  }

  const entries = Array.from(nodeMap.values());
  for (const e of entries) e.qualityScore = computeRelevanceScore(e.node, query);

  const maxRrf     = Math.max(...entries.map(e => e.rrfScore), 0.001);
  const maxQuality = Math.max(...entries.map(e => e.qualityScore), 1);
  for (const e of entries) {
    const normRrf     = e.rrfScore / maxRrf;
    const normQuality = e.qualityScore / maxQuality;
    const bonus       = Math.min(e.appearances / results.length, 1) * APPEARANCE_BONUS_MAX;
    e.finalScore = normQuality * QUALITY_WEIGHT + normRrf * RRF_WEIGHT + bonus;
  }

  // Deterministic tie-breaker: when scores are equal, sort by nodeId
  // (lexicographically). Otherwise the order depends on the JS engine's
  // sort stability + insertion order from the parallel `Promise.allSettled`
  // — which can flip between calls and gives the impression of "random"
  // results.
  entries.sort((a, b) => {
    if (b.finalScore !== a.finalScore) return b.finalScore - a.finalScore;
    return a.nodeId.localeCompare(b.nodeId);
  });

  // Same stopword-filtered term list as computeRelevanceScore: the floor must
  // be calibrated on the terms that can actually score, or a stopword-heavy
  // query over-filters and silently flips to the RRF-only fallback below.
  const minScore   = Math.max(5, signalTerms(query).length * 3);
  const passing = entries.filter(e => e.qualityScore >= minScore);
  // Graceful degradation: if the text-overlap quality floor would discard
  // EVERY hit (e.g. the backend matched via full-text/PDF body or keywords
  // not echoed in cclom:title/general_keyword), fall back to the RRF-ranked
  // pool instead of returning nothing. `entries` is already sorted by
  // finalScore, so the best candidates stay on top.
  return passing.length > 0 ? passing : entries;
}

// ── Public: Enhanced search ──────────────────────────────────────────────────

/**
 * What a caller may trade for speed. Every field defaults to the single
 * search's behaviour — `search_content` and `searchAll` pass none of them; the
 * batch search (`services/content-search-many.ts`) passes all three.
 */
export interface EnhancedSearchOptions {
  /** Keep only the best N variants by weight (`expandQuery` sorts them, so `full` survives). */
  maxVariants?: number;
  /** Candidates read per variant, instead of `POOL_SIZE`. */
  poolSize?: number;
  /** Runs each repository request — the seam for a pool SHARED across searches. */
  schedule?: <T>(task: () => Promise<T>) => Promise<T>;
}

/** A ranked search's answer plus what a caller comparing several searches needs. */
export interface ScoredSearch {
  response: SearchResponse;
  /** nodeId → final rerank score (0…1, relative to the best hit of THIS query). */
  scores: Map<string, number>;
  /**
   * The window was the last one: every variant answered, and each came back
   * short of a full pool. A variant that failed tells nothing, so with one of
   * those the end is never claimed.
   */
  exhausted: boolean;
  /** A variant did not answer — the list may lack hits, and an empty one is no finding. */
  incomplete: boolean;
}

export async function enhancedSearch(
  query: string,
  contentType: NgsearchContentType,
  additionalCriteria: SearchCriterion[],
  maxResults: number,
  skipCount = 0,
): Promise<SearchResponse> {
  return (await enhancedSearchScored(query, contentType, additionalCriteria, maxResults, skipCount)).response;
}

/** `enhancedSearch` with its scores and window state — for a caller that compares hits ACROSS searches. */
export async function enhancedSearchScored(
  query: string,
  contentType: NgsearchContentType,
  additionalCriteria: SearchCriterion[],
  maxResults: number,
  skipCount = 0,
  opts: EnhancedSearchOptions = {},
): Promise<ScoredSearch> {
  const variants = expandQuery(query).slice(0, opts.maxVariants);
  const poolSize = opts.poolSize ?? POOL_SIZE;

  const settled = await Promise.allSettled(
    variants.map(async variant => {
      const criteria = [...variant.criteria, ...additionalCriteria];
      // skipCount is the backend offset applied per variant before the pool is
      // merged/reranked — enables "more results" paging. Default 0 = first page.
      const request = () => ngsearch(criteria, contentType, poolSize, skipCount);
      // Without a scheduler the request is sent directly, with no extra turn.
      const response = await (opts.schedule ? opts.schedule(request) : request());
      return { variant, response };
    })
  );

  const successful = settled
    .filter((r): r is PromiseFulfilledResult<{ variant: QueryVariant; response: SearchResponse }> => r.status === 'fulfilled')
    .map(r => r.value);

  // One variant failing is what allSettled is for — the others still answer.
  // But ALL of them failing is not an empty result set, it is a search that
  // could not be performed: the repository is unreachable, or it rejected our
  // credentials. Reporting "0 hits" there turns a configuration fault into an
  // apparent fact about the world, and the model passes it on as one. Measured
  // 2026-07-31: a wrong service password made every call 401 and every search
  // answer "Gefundene Treffer gesamt: 0" with no error at all.
  if (successful.length === 0) {
    const reason = settled.find(r => r.status === 'rejected')?.reason;
    const detail = reason instanceof Error ? reason.message : String(reason ?? 'unknown');
    log.warn('every query variant failed — reporting an error, not an empty result', { query: logTerm(query), detail });
    throw new Error(`search failed: no query variant could be executed (${detail})`);
  }

  const ranked   = mergeAndRank(successful, query);
  const filtered = ranked.filter(r => !isDeletedNode(r.node));
  const top      = filtered.slice(0, maxResults);
  const topNodes = top.map(r => r.node);
  // Report the TRUE backend hit count of the primary full-query variant
  // (label "full:…") as the total. Previously this was clamped to
  // filtered.length (≤ the merged POOL_SIZE window), badly under-reporting
  // "found N" for broad queries. `count` stays the number returned this page.
  const fullVariant = successful.find(r => r.variant.label.startsWith('full:'));
  const apiTotal = fullVariant
    ? fullVariant.response.pagination.total
    : Math.max(...successful.map(r => r.response.pagination.total), 0);

  return {
    response: {
      nodes: topNodes,
      pagination: { total: apiTotal, from: skipCount, count: topNodes.length },
    },
    scores: new Map(top.map(r => [r.nodeId, r.finalScore])),
    exhausted: successful.length === settled.length && successful.every(r => r.response.nodes.length < poolSize),
    incomplete: successful.length < settled.length,
  };
}

/** Simple reranking for already-fetched nodes (used for collection contents). */
export function rerankNodes(nodes: EduNode[], query: string): EduNode[] {
  if (!query.trim() || nodes.length === 0) return nodes;
  return nodes
    .filter(n => !isDeletedNode(n))
    .map(n => ({ node: n, score: computeRelevanceScore(n, query), id: getNodeId(n) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.id.localeCompare(b.id);
    })
    .map(s => s.node);
}

/** Deterministic alphabetical sort by title (with nodeId tie-breaker). */
export function sortByTitle(nodes: EduNode[]): EduNode[] {
  return [...nodes].sort((a, b) => {
    const ta = nodeTitle(a).toLowerCase();
    const tb = nodeTitle(b).toLowerCase();
    if (ta !== tb) return ta.localeCompare(tb, 'de');
    return getNodeId(a).localeCompare(getNodeId(b));
  });
}
