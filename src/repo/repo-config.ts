/**
 * repo-config.ts – WLO / edu-sharing environment config + fetch foundation.
 *
 * The server points at a single edu-sharing instance per process. Pick it via
 * the ``REPOSITORY_URL`` env variable (e.g.
 * ``https://redaktion.openeduhub.net/edu-sharing`` or
 * ``https://repository.staging.openeduhub.net/edu-sharing``). The endpoint paths
 * (``/rest/search/v1/...``, ``/rest/node/v1/...``, ``/components/render/<id>``,
 * ``/components/topic-pages?...``) are identical across instances, so the only
 * difference between prod and staging is the base URL. This module owns the
 * resolved config and the ``propertyFilter`` helpers that both the search and
 * node clients use. The node/response types live in ``repo-types.ts`` and the
 * fetch wrapper with its credential boundary in ``repo-fetch.ts``.
 */

import { log } from '../server/logger.js';
import { PROFILE, collectionTextProperty, dimension, type Dimension } from '../profile/profile.js';

/**
 * Sanitize a repository URL input. Forgives common user-typo cases:
 *
 *   - leading/trailing whitespace
 *   - one or more trailing slashes
 *   - a trailing ``/rest`` segment that users sometimes paste from the
 *     REST docs (the MCP server appends ``/rest`` itself, so a double
 *     ``/rest/rest`` would 404)
 *   - missing protocol → defaults to ``https://``
 *
 * Returns the empty string for empty/whitespace-only input so the
 * caller can decide whether to apply a default.
 */
export function sanitizeRepositoryUrl(raw: string): string {
  let s = (raw ?? '').trim();
  if (!s) return '';
  // Strip one or more trailing slashes.
  s = s.replace(/\/+$/, '');
  // Common paste mistake: trailing /rest segment (which we add ourselves).
  // ``\/rest$`` after slash-stripping covers both ``…/rest`` and ``…/rest/``.
  s = s.replace(/\/rest$/i, '');
  // Bare hostname → prepend https:// so the URL is parseable by fetch().
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  // Auto-append /edu-sharing when only the bare host was given
  // (e.g. "https://repository.staging.openeduhub.net").
  if (!/\/edu-sharing(\/|$)/i.test(s)) s += '/edu-sharing';
  return s;
}

/**
 * Frontend base URL (e.g. ``https://repository.example.org/edu-sharing``).
 * Resolved once from ``REPOSITORY_URL`` at module load. Logs a warning when
 * the configured value looks suspicious (e.g. ends in ``/components`` or
 * contains ``/edu-sharing`` twice) — those are typically the result of pasting a
 * deep link instead of the repository root.
 *
 * **There is no default.** Unset, this is the empty string and both entry
 * points refuse to start (`requireRepositoryUrl`). A built-in target means a
 * forgotten variable lands SOMEWHERE: when the default was the production
 * redaction instance, a deployment whose `.env` simply lacked the line wrote a
 * record into the live catalogue, with nothing in the log to say which
 * repository was in use. Any fixed default also ties a neutral edu-sharing
 * server to one particular instance. Naming the repository is therefore the
 * one setting every deployment has to make out loud.
 */
export const REPOSITORY_URL: string = (() => {
  const resolved = sanitizeRepositoryUrl(process.env['REPOSITORY_URL'] ?? '');
  if (!resolved) return '';

  // Soft validation — warn but don't crash. We log to stderr so stdio
  // transport users still see the warning even if stdout is reserved
  // for MCP framing.
  const suspicious: string[] = [];
  if (/\/components($|\/)/i.test(resolved)) {
    suspicious.push('URL ends in "/components" — looks like a deep page link, not the repository root');
  }
  // Lookahead (?=...) instead of capture-group so adjacent matches
  // ("/edu-sharing/edu-sharing") are counted separately.
  if ((resolved.match(/\/edu-sharing(?=\/|$)/gi)?.length ?? 0) > 1) {
    suspicious.push('URL contains "/edu-sharing" more than once');
  }
  if (suspicious.length > 0) {
    log.warn('REPOSITORY_URL looks suspicious', {
      issues: suspicious,
      resolved,
      expected: 'https://<host>/edu-sharing (no trailing /rest, no /components)',
    });
  }
  return resolved;
})();

/**
 * The configured repository URL, or a throw that says how to set it. Called
 * first by every entry point (`http.ts`, `stdio.ts`), so an unconfigured server
 * stops at startup instead of answering each tool call with an unparseable
 * upstream URL.
 */
export function requireRepositoryUrl(): string {
  if (!REPOSITORY_URL) {
    throw new Error(
      'REPOSITORY_URL is not set. Name the edu-sharing instance to serve, ' +
        'e.g. REPOSITORY_URL=https://repository.example.org/edu-sharing (see .env.example).',
    );
  }
  return REPOSITORY_URL;
}

/** REST API base — ``<repository-url>/rest``. */
export const BASE_URL: string = `${REPOSITORY_URL}/rest`;

/**
 * The OEH metadata set. `DERIVE_RESOURCE_TYPE` and `COLLECTION_TYPE` still key
 * their defaults on it; the metadata set itself comes from the profile.
 */
const OEH_METADATA_SET_ID = 'mds_oeh';

/**
 * Resolve the id of the metadata set the search endpoints are addressed to
 * (``/search/v1/queries/-home-/<id>/ngsearch``). The id is a path segment, so
 * anything outside ``[A-Za-z0-9_.-]`` is refused (``valid: false``) and the
 * profile's metadata set is used instead — a value containing ``/`` or ``?``
 * would otherwise redirect the request to another endpoint. Pure for
 * testability; ``fallback`` is the active profile's set unless a test names one.
 */
export function resolveMetadataSetId(
  raw: string | undefined,
  fallback: string = PROFILE.metadataSet,
): { id: string; valid: boolean } {
  const explicit = (raw ?? '').trim();
  if (!explicit) return { id: fallback, valid: true };
  if (!/^[A-Za-z0-9_.-]+$/.test(explicit)) return { id: fallback, valid: false };
  return { id: explicit, valid: true };
}

/**
 * Metadata set the search endpoints are addressed to: the profile's, unless
 * ``MDS_ID`` names another (a repository that does not carry the profile's set
 * answers 400; ``-default-`` selects the repository's own).
 */
export const MDS_ID: string = (() => {
  const raw = process.env['MDS_ID'];
  const r = resolveMetadataSetId(raw);
  if (!r.valid) {
    log.warn('MDS_ID is not a plain identifier — using the default', {
      value: raw,
      fallback: r.id,
    });
  }
  return r.id;
})();

/**
 * Whether a medium word in a free-text query ("Video …", "Arbeitsblatt …") is
 * turned into a content-type filter. The filter addresses
 * ``ccm:oeh_lrt_aggregated``, which only the OEH metadata set accepts as a
 * search criterion — on another set the repository answers 400 and the whole
 * search fails over a filter the caller never asked for. ``DERIVE_RESOURCE_TYPE``
 * overrides (1/true/yes/on or 0/false/no/off); unset follows the metadata set.
 * Pure for testability.
 */
export function resolveDeriveResourceType(raw: string | undefined, metadataSetId: string): boolean {
  const v = (raw ?? '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return metadataSetId === OEH_METADATA_SET_ID;
}

export const DERIVE_RESOURCE_TYPE: boolean = resolveDeriveResourceType(
  process.env['DERIVE_RESOURCE_TYPE'],
  MDS_ID,
);

/**
 * Collection type sent when a collection is created or renamed. The curated
 * kind is `EDITORIAL`, which WLO's portals use; a plain edu-sharing knows the
 * neutral `default`. ``COLLECTION_TYPE`` overrides; unset follows the metadata
 * set. Pure for testability.
 */
export function resolveCollectionType(raw: string | undefined, metadataSetId: string): string {
  const v = (raw ?? '').trim();
  if (/^[A-Za-z0-9_]+$/.test(v)) return v;
  return metadataSetId === OEH_METADATA_SET_ID ? 'EDITORIAL' : 'default';
}

export const COLLECTION_TYPE: string = resolveCollectionType(process.env['COLLECTION_TYPE'], MDS_ID);

/**
 * Parse the optional root collection id. Whitespace-only counts as unset. Pure
 * for testability (like ``sanitizeRepositoryUrl``).
 */
export function parseRootCollectionId(raw: string | undefined): string | undefined {
  return (raw ?? '').trim() || undefined;
}

/**
 * Optional nodeId of a collection whose children ARE the repository's
 * top-level collections — for a repository that groups its entry points under
 * one parent (WLO keeps its subject portals under "WLO",
 * ``5e40e372-735c-4b17-bbf7-e827a5702b57`` on prod and staging).
 *
 * Unset, ``getTopLevelCollections`` asks the collection API for the level-0
 * collections instead. That is a different set on a repository that has such a
 * parent: on WLO staging it returns 30 public level-0 collections (anonymous)
 * and none of the portals (measured 2026-12-03), so a WLO deployment must set
 * this.
 *
 * Repository-bound: node ids only carry over between id-faithful mirrors.
 */
export const ROOT_COLLECTION_ID: string | undefined =
  parseRootCollectionId(process.env['ROOT_COLLECTION_ID']);

/**
 * Optional nodeId of the WLO collection that holds ALL skillsets (each a
 * sub-collection, each holding the skill records whose attached file is the
 * SKILL.md). When set, the skill search walks that subtree; unset, it searches
 * the whole repository for records of the `ai_skill` content type. It also
 * makes `GET /api/collection` without a `nodeId` default to this collection.
 *
 * The subtree walk is not an optimisation but the only mechanism available:
 * `virtual:parent_recursive` is refused by `ngsearch` with 400
 * `DAOValidationException` (measured 2026-08-08 on both instances), so a
 * collection-scoped query cannot be expressed at all.
 */
export const SKILLS_COLLECTION_ID: string = (process.env['SKILLS_COLLECTION_ID'] ?? '').trim();

/**
 * `DISABLE_SKILL_SEARCH` — drop `search_skill`, the repository-wide skill
 * search, for a deployment that has moved to the registry process (a skill is
 * reached through the collection that approves it, `get_skill_registry`).
 *
 * `get_skill` and `get_skill_registry` are unaffected: the registry hands out
 * nodeIds and `get_skill` is what they are for. Only an explicit truthy value
 * switches it off — the string "false" must not read as "yes".
 */
export const DISABLE_SKILL_SEARCH: boolean =
  /^(1|true|yes|on)$/i.test((process.env['DISABLE_SKILL_SEARCH'] ?? '').trim());

/** Bounded numeric env value; anything unparseable falls back to the default. */
function envMs(name: string, fallback: number, min: number, max: number): number {
  const raw = Number((process.env[name] ?? '').trim());
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.round(raw)));
}

/**
 * `SKILL_CACHE` — keep each collection's skill registry warm in the
 * background so a collection result can carry its catalogue for free. **On by
 * default**; only an explicit off value disables it.
 *
 * What it replaces: a per-search registry lookup, which made every search pay
 * ~1.0–1.4 s per collection (measured 2026-08-10) and was therefore off. The
 * cache pays that cost once, off the request path, and remembers the answer.
 */
export const SKILL_CACHE: boolean =
  !/^(0|false|no|off)$/i.test((process.env['SKILL_CACHE'] ?? '').trim());

/** How often the background tick drains the queue and renews stale entries. */
export const SKILL_CACHE_REFRESH_MS: number =
  envMs('SKILL_CACHE_REFRESH_MS', 300_000, 60_000, 3_600_000);

/**
 * How long a remembered answer stands before it is checked again.
 *
 * Never below the refresh interval — a TTL shorter than the tick would re-queue
 * every entry on every tick and turn the cache into a crawler.
 */
export const SKILL_CACHE_TTL_MS: number =
  Math.max(SKILL_CACHE_REFRESH_MS, envMs('SKILL_CACHE_TTL_MS', 600_000, 60_000, 86_400_000));

// Logged at module load, so each appears once per process rather than once per
// session: behaviour that is missing on purpose must be visible to whoever
// inherits the deployment, or it reads as a broken server.
if (DISABLE_SKILL_SEARCH) {
  log.info('DISABLE_SKILL_SEARCH is set — search_skill is not registered', {
    unaffected: ['get_skill', 'get_skill_registry'],
  });
}
if (!SKILL_CACHE) {
  log.info('SKILL_CACHE is off — collection results carry no skill catalogue', {
    stillAvailable: ['get_skill_registry', 'includeSkillRegistry: true'],
  });
}

/**
 * Which skill tool surface is registered:
 *
 *   `two-tool` (default) — `search_skill` returns a catalogue, `get_skill`
 *       loads the one the model picked. The model sees what it is choosing
 *       between, and a wrong pick costs one extra call.
 *   `one-tool` — `get_skill_for_task` ranks and loads the top match itself.
 *       Fewer round-trips, but the choice is invisible to the caller.
 *
 * An unrecognised value keeps the default and warns: silently registering a
 * different tool surface than the operator asked for would show up as a missing
 * tool with nothing to explain it. Override via ``SKILL_TOOL_MODE``.
 */
export function resolveSkillToolMode(raw: string | undefined): 'two-tool' | 'one-tool' {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'one-tool' || s === 'two-tool') return s;
  if (s) {
    log.warn('SKILL_TOOL_MODE is not a known value — using the default', {
      value: s, accepted: ['two-tool', 'one-tool'], fallback: 'two-tool',
    });
  }
  return 'two-tool';
}

export const SKILL_TOOL_MODE: 'two-tool' | 'one-tool' =
  resolveSkillToolMode(process.env['SKILL_TOOL_MODE']);

/**
 * How much `search` (the ChatGPT knowledge-convention tool) puts in its answer:
 *
 *   `lean` (default) — the convention's minimum: `{results:[{id,title,url}]}`,
 *       no widget. What the convention documents, and the only shape that has
 *       been seen to work in Deep Research.
 *   `rich` — the same payload PLUS the `search_all` buckets
 *       (content/collections/topicPages with full metadata) and the results
 *       widget, so a host that picks `search` over `search_all` no longer
 *       falls back to three fields and no interface.
 *
 * The default is `lean` on purpose. `search` takes a single `query` string by
 * convention (developers.openai.com/api/docs/mcp), so the buckets are the only
 * part of `search_all` that can be copied at all — and whether a connector
 * accepts sibling keys next to `results` is NOT measured. A third-party report
 * describes connectors dropping "any or all items" that do not match the
 * expected shape, which would make `search` return nothing in Deep Research
 * without any error to see. Turning `rich` on is therefore a deliberate act,
 * reversible by an env change rather than a deploy. Override via
 * ``SEARCH_OUTPUT_MODE``.
 */
export function resolveSearchOutputMode(raw: string | undefined): 'lean' | 'rich' {
  const s = (raw ?? '').trim().toLowerCase();
  if (s === 'lean' || s === 'rich') return s;
  if (s) {
    log.warn('SEARCH_OUTPUT_MODE is not a known value — using the default', {
      value: s, accepted: ['lean', 'rich'], fallback: 'lean',
    });
  }
  return 'lean';
}

export const SEARCH_OUTPUT_MODE: 'lean' | 'rich' =
  resolveSearchOutputMode(process.env['SEARCH_OUTPUT_MODE']);

/**
 * nodeId of the inbox new records land in when the server writes under the
 * SERVICE account (a personal login writes to `-userhome-` instead).
 *
 * Defaults to `-inbox-`, the repository's own alias for the writing user's
 * inbox, because node ids are repository-bound: a hardcoded one would write
 * into whatever node carries that id on the configured instance. An operator
 * who wants records filed into a shared folder sets `INBOX_ID` to its nodeId.
 */
export const INBOX_ID: string = (process.env['INBOX_ID'] ?? '').trim() || '-inbox-';

/** An authority name as edu-sharing spells it: `GROUP_…`, a user name, no spaces. */
const AUTHORITY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.@-]{0,127}$/;

/**
 * The authority a submission for editorial review is addressed to, or empty.
 *
 * The receiver is part of a repository's workflow configuration, so there is no
 * default: a guessed one produces a submission that answers 200 and lands in
 * nobody's queue (measured on stock edu-sharing, where the WirLernenOnline
 * group does not exist). WirLernenOnline sets `GROUP_ORG_WLO-Uploadmanager`.
 */
export function resolveReviewReceiver(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? '';
  return AUTHORITY_PATTERN.test(trimmed) ? trimmed : '';
}

export const REVIEW_RECEIVER: string = resolveReviewReceiver(process.env['REVIEW_RECEIVER']);

/**
 * Read an integer from a raw env value, refusing anything that is not a plain
 * run of digits at or above ``min``. ``name`` identifies the variable in the
 * warning, which is the point of the check: ``parseInt`` stops at the first
 * non-digit, so ``FETCH_TIMEOUT_MS=20s`` used to resolve to a 20 ms timeout
 * — a deployment where every upstream call fails, with nothing in the log
 * pointing at the cause. Same shape, same trap: ``MAX_BODY_BYTES=1MB`` becomes a
 * one-byte cap that answers every request with 413. A value we cannot fully
 * parse is refused, and saying so is more useful than half-accepting it.
 *
 * Unset and empty stay silent: not configuring an optional variable is normal.
 */
function resolveInt(raw: string | undefined, fallback: number, name: string, min: number): number {
  const s = (raw ?? '').trim();
  if (!s) return fallback;
  if (/^\d+$/.test(s)) {
    const v = parseInt(s, 10);
    if (v >= min) return v;
  }
  log.warn('env value is not an integer in the accepted range — using the default', {
    variable: name, value: s, fallback, minimum: min,
  });
  return fallback;
}

/** `resolveInt` with a floor of 1 — for a value where 0 would break the server. */
export function resolvePositiveInt(raw: string | undefined, fallback: number, name: string): number {
  return resolveInt(raw, fallback, name, 1);
}

/**
 * `resolveInt` with a floor of 0 — for the rate limits, where `0` is documented
 * and meaningful ("disable the limiter, a WAF sits in front"). Using the
 * positive parser for those would quietly turn "off" back into the default,
 * which is the opposite of what the operator asked for.
 */
export function resolveNonNegativeInt(raw: string | undefined, fallback: number, name: string): number {
  return resolveInt(raw, fallback, name, 0);
}

/**
 * Default per-request upstream timeout, in milliseconds.
 *
 * Measured on staging 2026-08-02, per call, not per pipeline:
 *
 *   creating a `ccm:io`   4.2 – 8.0 s   (18 samples — by far the slowest)
 *   writing metadata      0.5 – 0.9 s
 *   reading a node        0.3 – 0.4 s
 *   search (ngsearch)     0.5 – 2.4 s   (production: max 1.1 s)
 *
 * The previous 10 s left 28 % headroom over the slowest of those, and that was
 * not enough: a create timed out in real use while the repository had already
 * made the record, so the tool reported a failure about a record that exists.
 * 20 s is ~2.8× the measured worst case and still bounds a hung socket to
 * something a caller can wait out.
 */
export const DEFAULT_FETCH_TIMEOUT_MS = 20_000;

/**
 * Per-request upstream timeout in milliseconds. Without it a hung
 * edu-sharing socket would block the MCP tool call indefinitely. Override via
 * ``FETCH_TIMEOUT_MS``.
 */
export const FETCH_TIMEOUT_MS: number =
  resolvePositiveInt(process.env['FETCH_TIMEOUT_MS'], DEFAULT_FETCH_TIMEOUT_MS, 'FETCH_TIMEOUT_MS');

/**
 * Base URL of the text-extraction service used to read the full text of a
 * material that is only LINKED (`ccm:wwwurl`) and whose text the repository has
 * not stored. Each edu-sharing instance normally runs its own, so the address is
 * configuration, not code — and there is deliberately NO default.
 *
 * A default used to point at the staging service, which meant any deploy that
 * had not set the variable shipped the URLs of its material to a host in a
 * different environment. Unset therefore disables the external path entirely,
 * logged at info level and naming the variable: the service is optional (a
 * stock edu-sharing has none), so its absence is a configuration fact rather
 * than a fault. The repository's own `/textContent` then remains the only
 * source. Trailing slashes are stripped so callers can append
 * a path safely.
 *
 * A value that cannot serve as a base for `${url}/from-url` — no scheme, not
 * http(s), or carrying a query/fragment — disables the service and warns too: a
 * typo must not redirect material URLs to a host the operator never chose.
 */
export function resolveExtractionUrl(raw: string | undefined): string {
  const s = (raw ?? '').trim();
  if (s === '') {
    log.info('text-extraction service not configured: TEXT_EXTRACTION_URL is not set', {
      variable: 'TEXT_EXTRACTION_URL',
      effect: 'full text comes from the repository /textContent only',
    });
    return '';
  }
  const candidate = s.replace(/\/+$/, '');

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    log.warn('text-extraction service disabled: TEXT_EXTRACTION_URL is not a URL', { value: candidate });
    return '';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    log.warn('text-extraction service disabled: expected an http(s) URL', { protocol: parsed.protocol });
    return '';
  }
  if (parsed.search || parsed.hash) {
    log.warn('text-extraction service disabled: base URL must carry no query or fragment', { value: candidate });
    return '';
  }
  return candidate;
}

export const TEXT_EXTRACTION_URL: string = resolveExtractionUrl(process.env['TEXT_EXTRACTION_URL']);

/**
 * Timeout for full-text reads, both from the repository and from the extraction
 * service. Deliberately larger than ``DEFAULT_FETCH_TIMEOUT_MS``: `/textContent`
 * was measured at a median of 4.6 s and a maximum of 9.2 s (2026-07-28), and the
 * extraction service renders pages, which is slow for the same reason. The gap
 * between the two is the point — full text is the one call allowed to take
 * longer than everything else.
 */
export const DEFAULT_TEXT_TIMEOUT_MS = 25_000;

/** Override via ``TEXT_TIMEOUT_MS``. */
export const TEXT_TIMEOUT_MS: number =
  resolvePositiveInt(process.env['TEXT_TIMEOUT_MS'], DEFAULT_TEXT_TIMEOUT_MS, 'TEXT_TIMEOUT_MS');

/**
 * Concurrent upstream fetches while resolving Themenseiten-Varianten to their
 * owning collections (search_topic_pages Mode C). This listing is the
 * server's most fan-out-heavy path, so its wall-clock scales inversely with
 * this number — while the number itself bounds the load a single tool call may
 * put on edu-sharing. Raise it on a well-provisioned repository and watch the
 * upstream error rate. Override via ``TOPIC_POOL``; default 10.
 */
export const TOPIC_POOL: number =
  resolvePositiveInt(process.env['TOPIC_POOL'], 10, 'TOPIC_POOL');

/**
 * How many characters one main section of a compendium text may contribute when
 * the whole text is fetched (`get_collection_text` without a `query`).
 *
 * A cap and not a page size: every section still appears, each cut on its own,
 * so the outline stays complete and no section disappears behind another. What
 * a main section IS depends on the document and is worked out in
 * `services/compendium-view.ts` — measured, it is the H2 level, because all ten
 * texts on staging that carry headings put their title in the single H1.
 *
 * Measured 2026-08-18 over the 11 collections on staging that carry such a
 * text: at the default of 2000 exactly ONE of them changes (Optik, 65 250 →
 * 18 744 characters, 6 of its 12 sections cut) and the other nine are returned
 * untouched. The cap is there for the outlier, not for the normal case.
 *
 * Operator setting rather than a tool parameter: it exists so that an answer
 * cannot grow without bound, and a caller who can raise it has no cap.
 * Override via ``COMPENDIUM_SECTION_MAX``; default 2000.
 */
export const COMPENDIUM_SECTION_MAX: number =
  resolvePositiveInt(process.env['COMPENDIUM_SECTION_MAX'], 2000, 'COMPENDIUM_SECTION_MAX');

/** A dimension's read and write properties, as the profile names them. */
function plainProps(name: Dimension): string[] {
  const spec = dimension(name);
  if (!spec) return [];
  return spec.writeProperty ? [spec.property, spec.writeProperty] : [spec.property];
}

/** `plainProps` with each property's `_DISPLAYNAME` companion after it. */
function labelledProps(name: Dimension): string[] {
  return plainProps(name).flatMap(p => [p, `${p}_DISPLAYNAME`]);
}

// ── Property filter (O2: request only fields that are actually used) ──────────
//
// edu-sharing accepts ``propertyFilter`` ONLY as a REPEATED query param
// (``&propertyFilter=a&propertyFilter=b``). A comma-separated list yields 0
// properties (verified against staging 2026-06). ``_DISPLAYNAME`` companion
// fields MUST be listed explicitly — but then come back correctly.
//
// DISPLAY_PROPS = the set actually consumed by formatter.ts + reranker.ts
// (instead of ``-all-`` with ~59 properties/node → ~24 → much smaller payloads
// across 6 query variants × up to 40 hits).
export const DISPLAY_PROPS: string[] = [
  // Title + description + ranking
  'cclom:title', 'cm:title', 'cm:name',
  'cclom:general_description', 'cclom:general_keyword',
  // Vocabulary dimensions, each with its server-side label, on the properties
  // the profile names (both the read and, where it differs, the write one)
  ...(['discipline', 'educationalContext', 'userRole', 'learningResourceType'] as const)
    .flatMap(name => labelledProps(name)),
  // Links / license / source
  'ccm:wwwurl',
  ...plainProps('license'),
  ...plainProps('publisher'),
  'ccm:replicationsource', 'ccm:replicationsource_DISPLAYNAME', // source (e.g. Klexikon)
  'ccm:author_freetext',
  // Collection editorial text (collections/portals only). In the projection
  // for the SIGNAL alone: `formatNode` turns it into `hasCompendium` and drops
  // the text (user decision 2026-08-20 — the raw value is uncapped, and one
  // Optik hit shipped 37 428 chars into every search answer). The text itself
  // travels only via get_collection_text or the includeCompendium enrichment.
  ...(collectionTextProperty() ? [collectionTextProperty()!] : []),
  // Structure / IDs
  'ccm:page_config_ref',
  'sys:node-uuid', 'virtual:primaryparent_nodeid',
];

/**
 * Appends the ``propertyFilter`` to the query params. ``props`` undefined OR
 * empty ⇒ ``-all-`` (full set, e.g. for get_node_details). Otherwise ONE
 * repeated ``propertyFilter`` param per field (that is the only format
 * edu-sharing accepts for field selection).
 */
export function appendPropertyFilter(params: URLSearchParams, props?: string[]): void {
  if (props && props.length > 0) {
    for (const p of props) params.append('propertyFilter', p);
  } else {
    params.append('propertyFilter', '-all-');
  }
}
