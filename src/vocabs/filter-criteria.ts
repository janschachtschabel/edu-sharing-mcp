/**
 * filter-criteria.ts – turning caller-supplied vocabulary LABELS into the URIs
 * the repository filters on, and reporting the ones that did not resolve.
 *
 * Lived in `tools/shared.ts` until 2026-08-04, because the MCP tools were the
 * first callers. The REST layer and two `services/` modules then imported it
 * from there, which pointed the dependency the wrong way: this is vocabulary
 * domain logic — it knows `resolveVocab` and the active profile, and nothing
 * about MCP. As a leaf module every layer may depend on it.
 *
 * Which property a filter addresses, which vocabulary resolves it and which
 * licence keys a group stands for all come from the profile (`profile.ts`);
 * this module holds the rules for turning a caller's words into criteria.
 */

import type { SearchCriterion } from '../repo/repo-api.js';
import { resolveVocab, type VocabKey } from './vocabs.js';
import { suggestVocab } from './vocab-suggest.js';
import { DERIVE_RESOURCE_TYPE } from '../repo/repo-config.js';
import { PROFILE, filterProperty, vocabTable, type Dimension, type Profile } from '../profile/profile.js';

/** A search criterion carrying the human label the URI was resolved from. */
export interface LabeledCriterion {
  property: string;
  values: string[];
  label?: string;
}

export interface UnresolvedFilter {
  field: string;
  value: string;
  suggestions?: string[];
  /**
   * `unsupported`: the active profile has no such dimension (or does not let it
   * be filtered), so no value could have matched. Absent: the value did not
   * resolve against the dimension's vocabulary.
   */
  reason?: 'unsupported';
}

/**
 * Words that unambiguously name a MEDIUM → the vocabulary label to filter on.
 *
 * "Arbeitsblatt KI" means "search KI, restrict to worksheets": stripping the
 * medium (which `query-expand.ts` does, to stop it emptying the result set)
 * recovers the hits but throws the constraint away. This puts it back where it
 * belongs.
 *
 * CURATED on purpose — `resolveVocab` cannot be used to decide membership,
 * because it fuzzy-matches. Measured 2026-08-21: `material` resolves to
 * Übungsmaterial and `bildungsinhalte` resolves to **Bild**, so deriving from
 * whatever resolves would silently turn "Bildungsinhalte zur Optik" into a
 * search for pictures. A word only appears here if it names one medium and
 * nothing else; generic words (Material, Medien, Bildungsinhalte, Inhalt,
 * Beispiel) and framing words (Unterrichtsstunde, Klasse) deliberately do not,
 * and are merely stripped from the topic variant.
 *
 * `aufgabe`/`grafik`/`film` are absent for a different reason: they resolve to
 * nothing at all, so a filter built from them would silently match no records.
 */
const MEDIUM_TO_LRT: ReadonlyMap<string, string> = new Map([
  ['video', 'Video'], ['videos', 'Video'],
  ['erklärvideo', 'Video'], ['erklärvideos', 'Video'],
  ['lernvideo', 'Video'], ['lernvideos', 'Video'],
  ['arbeitsblatt', 'Arbeitsblatt'], ['arbeitsblätter', 'Arbeitsblatt'],
  ['übung', 'Übung'], ['übungen', 'Übung'],
  ['bild', 'Bild'], ['bilder', 'Bild'],
  ['simulation', 'Simulation'], ['simulationen', 'Simulation'],
  ['podcast', 'Podcast'], ['podcasts', 'Podcast'],
]);

/**
 * The content type a free-text query asks for, or `undefined`.
 *
 * Whole words only: "Videokonferenz" is a subject, not a request for a video.
 * The first medium word wins — a query naming two is asking something this
 * single-valued filter cannot express, and picking one beats guessing a
 * combination.
 */
export function deriveResourceTypeFromQuery(query: string): string | undefined {
  for (const word of query.toLowerCase().split(/[^\wäöüß]+/)) {
    const label = MEDIUM_TO_LRT.get(word);
    if (label) return label;
  }
  return undefined;
}

/**
 * Fill in the content type the QUERY asks for, when the caller named none.
 *
 * An explicit `learningResourceType` always wins — the caller said what it
 * wants, and second-guessing that from prose would be worse than useless. The
 * derived value is returned in the params, so it flows through
 * `buildFilterCriteria` like any other filter and is therefore DISCLOSED in
 * `_queryMeta` rather than narrowing a search silently.
 */
export function withDerivedResourceType<T extends { query?: string; learningResourceType?: string }>(params: T): T {
  if (params.learningResourceType || !DERIVE_RESOURCE_TYPE) return params;
  const derived = deriveResourceTypeFromQuery(params.query ?? '');
  return derived ? { ...params, learningResourceType: derived } : params;
}

/**
 * The sentence a DERIVED content-type filter owes the answer — same rule and
 * same home as `licenseFilterNotice` below: a filter the caller never asked for
 * must be visible where the reader looks, and `_queryMeta` is the trailing
 * block a measured real client never hands to the model (2026-08-19). Without
 * it, "Podcast zur Französischen Revolution" with zero podcasts reads as a bare
 * "Keine Inhalte gefunden." over a topic holding 480 records.
 *
 * Empty for an explicit filter: the caller chose it, and reporting their own
 * choice back as a discovery is noise.
 */
export function derivedResourceTypeNotice(derivedType: string | undefined, kept: number): string {
  if (!derivedType) return '';
  if (kept === 0) {
    return `Hinweis: Der Inhaltstyp „${derivedType}" wurde aus der Anfrage abgeleitet und hat das Ergebnis geleert — `
      + `ohne diesen Filter kann es Treffer geben. Query nur mit dem Thema stellen oder learningResourceType explizit setzen.`;
  }
  return `Hinweis: Inhaltstyp „${derivedType}" aus der Anfrage abgeleitet und als Filter angewandt (learningResourceType). `
    + `Für alle Materialarten die query nur mit dem Thema stellen.`;
}

export function buildFilterCriteria(params: {
  educationalContext?: string;
  discipline?: string;
  userRole?: string;
  publisher?: string;
  learningResourceType?: string;
  license?: string;
}, profile: Profile = PROFILE): {
  criteria: SearchCriterion[];
  labeled: LabeledCriterion[];
  unresolved: UnresolvedFilter[];
} {
  const criteria: SearchCriterion[] = [];
  const labeled: LabeledCriterion[] = [];
  // Vocab filters the caller gave that didn't resolve to a URI — they get
  // silently dropped from the search, so we report them (with fuzzy
  // "Meintest du?" suggestions) for self-correction.
  const unresolved: UnresolvedFilter[] = [];
  const reportUnresolved = (field: string, value: string, vocab: VocabKey | undefined) => {
    const suggestions = vocab ? suggestVocab(value, vocab) : [];
    unresolved.push(suggestions.length ? { field, value, suggestions } : { field, value });
  };

  // Request order is the order the criteria are sent in; it is kept stable so
  // a query reads the same in logs and `_queryMeta` whatever the profile says.
  const requested: Array<[Dimension, string | undefined]> = [
    ['educationalContext', params.educationalContext],
    ['discipline', params.discipline],
    ['userRole', params.userRole],
    ['publisher', params.publisher],
    ['license', params.license],
    ['learningResourceType', params.learningResourceType],
  ];

  for (const [name, value] of requested) {
    if (!value) continue;
    const property = filterProperty(name, profile);
    if (!property) {
      // The profile has no such dimension, or does not let it be filtered: the
      // filter is dropped, and said so — silence would read as "applied".
      unresolved.push({ field: name, value, reason: 'unsupported' });
      continue;
    }
    const table = vocabTable(name, profile);

    if (name === 'license') {
      // The only vocabulary here that does NOT resolve to a URI: edu-sharing
      // stores and filters licences as bare keys (`CC_BY`, `PDM`). Measured on
      // staging 2026-08-09 — `ccm:commonlicense_key` narrows an ngsearch
      // ("Optik" 756 -> 343 for CC_BY), while `virtual:license` and `ccm:license`
      // answer 400 DAOValidationException. `resolveVocab` accepts the label and
      // the key alike, so both spellings work.
      const keys = resolveLicenseSelection(value, profile);
      if (!keys) {
        reportUnresolved(name, value, table);
      } else if (keys.length === 1) {
        criteria.push({ property, values: keys });
        labeled.push({ property, values: keys, label: value });
      } else {
        // A SET of licences (a licence group such as OER) cannot be expressed
        // upstream, and this was measured rather than assumed — the OR that
        // works on `ccm:oeh_extendedType` does not transfer: two values at
        // `ccm:commonlicense_key` answer 400 DAOValidationException, the
        // criterion repeated twice AND-s (343 + 110 → 110), and an "A OR B"
        // string matches 0. So the group sends NO criterion and is applied
        // locally by `filterByExactLicense`. Narrowing upstream on `CC_BY` would
        // cover the two CC members but silently lose every public-domain record
        // — missing a category the caller asked for is worse than a wider page.
        labeled.push({ property, values: keys, label: value });
      }
      continue;
    }

    if (!table) {
      // Free text (the publisher on WLO): matched as given.
      criteria.push({ property, values: [value] });
      labeled.push({ property, values: [value], label: value });
      continue;
    }

    const uri = resolveVocab(value, table);
    if (uri) {
      criteria.push({ property, values: [uri] });
      labeled.push({ property, values: [uri], label: value });
    } else {
      reportUnresolved(name, value, table);
    }
  }

  return { criteria, labeled, unresolved };
}

/**
 * Keep only the hits whose licence is EXACTLY the requested one.
 *
 * The upstream criterion narrows but does not isolate: measured on staging
 * 2026-08-09, `ccm:commonlicense_key=CC_BY` returns 343 hits for "Optik"
 * including CC BY-ND, CC BY-NC-SA and CC BY-NC-ND — the key matches the CC-BY
 * family, and quoting the value changes nothing. Sub-keys behave the same way
 * one level down (`CC_BY_NC` covers `CC_BY_NC_SA`). So the one licence nobody
 * can isolate upstream is plain CC BY, which is precisely the one people filter
 * for when they intend to remix, and the extra hits are MORE restrictive than
 * what they asked for. That is the harmful direction, so the exact match is
 * enforced here.
 *
 * Runs before the result cap, like `dedupeByUrl`: a copy of the wrong licence
 * must not occupy a slot. The page is not widened to compensate, so a
 * family-heavy page returns fewer results than asked for — while the reported
 * total counts the records with exactly this licence, aggregated server-side by
 * `exactLicenseTotal` (services/license-search.ts), NOT the family the criterion
 * matched. Nodes are compared on the resolved KEY, because the formatted node
 * carries the display label ("CC BY-SA 4.0"), not the key — the same resolution
 * the count applies to its facet buckets, so both agree on what counts.
 *
 * A caller-supplied licence that did not resolve never reaches this function —
 * `buildFilterCriteria` reports it as unresolved and no filtering happens at all.
 *
 * A RECORD whose own licence does not resolve is dropped, and that is the rule
 * rather than a side effect of the comparison (operator's decision 2026-08-09):
 * what is not declared cannot be declared free. It decides a lot of material —
 * 105 969 of staging's 403 431 records carry no `ccm:commonlicense_key` at all
 * (26.3 %; production 88 200 of 318 696, 27.7 %).
 */
/**
 * The one licence BUNDLE beside the individual licences: material that may
 * actually be reused.
 *
 * Membership follows the 5R / Open-Definition reading (reuse, revise, remix,
 * redistribute, retain): public-domain-equivalent plus the two share-alike-or-
 * freer Creative Commons licences. **NC and ND are deliberately out** — ND
 * forbids revision and NC restricts reuse, so including them would answer "may
 * I adapt this?" with material nobody may adapt, which is the same failure the
 * family over-match caused. `CUSTOM`, `NONE` and `SCHULFUNK` are out because
 * they say nothing verifiable about reuse.
 */
/**
 * Licence GROUPS come from the profile (`licenseGroups`), because which keys a
 * repository has, and which of them count as freely reusable, is a property of
 * the instance. WLO's `OER` group follows the 5R / Open-Definition reading
 * (reuse, revise, remix, redistribute, retain): CC_0, PDM, CC_BY, CC_BY_SA.
 * NC and ND are deliberately out — ND forbids revision and NC restricts reuse —
 * and so are `CUSTOM`, `NONE` and `SCHULFUNK`, which say nothing verifiable
 * about reuse.
 *
 * `COPYRIGHT_FREE` was in that group until 2026-08-12 and does not belong: the
 * repository describes it as "Das Werk ist kostenfrei zugänglich. Nutzung und
 * Quellenangabe gemäß den allgemeingültigen gesetzlichen Regelungen (UrhG)" —
 * free of charge to access, with ordinary copyright otherwise. It answered
 * 12 445 of 403 461 records (measured 2026-08-12) to callers asking for "every
 * freely reusable licence", the direction `filterByExactLicense` calls the
 * harmful one: a surplus MORE restrictive than what was asked for.
 */

/** Words a caller may use for the `OER` group instead of its name. */
const OER_ALIASES = ['oer', 'oer-lizenz', 'oer-lizenzen', 'freie lizenz', 'freie lizenzen', 'offene lizenz', 'offene lizenzen'];

/** The keys of the profile's licence group `input` names, or `undefined`. */
function licenseGroup(input: string, profile: Profile): string[] | undefined {
  const lower = input.toLowerCase();
  const groups = profile.licenseGroups;
  const name = OER_ALIASES.includes(lower)
    ? 'OER'
    : Object.keys(groups).find(g => g.toLowerCase() === lower);
  const keys = name ? groups[name] : undefined;
  return keys ? [...keys] : undefined;
}

/**
 * Turn one `license` input into the set of repository keys it selects: a
 * licence group, a single licence, or nothing when it does not resolve. One
 * place, so the upstream criterion and the local exactness pass can never
 * disagree about what the caller asked for.
 */
export function resolveLicenseSelection(input: string | undefined, profile: Profile = PROFILE): string[] | null {
  const raw = (input ?? '').trim();
  if (!raw) return null;
  const group = licenseGroup(raw, profile);
  if (group) return group;
  const key = resolveVocab(raw, 'license');
  return key ? [key] : null;
}

/**
 * How large an upstream page to request when a licence filter is set.
 *
 * `filterByExactLicense` throws away the family members the repository could
 * not exclude, so without headroom it starves: measured live 2026-08-09,
 * "Optik" + CC BY 4.0 has 343 backend hits and the first page of ten held not
 * one exact CC BY record — the answer was "0 Treffer" for a filter with 343
 * hits behind it. Unlike duplicate copies, this over-match is SYSTEMATIC (the
 * key is a family prefix), which is what justifies paying for it here and
 * nowhere else. 50 is the repository page this project already uses as its
 * upper bound elsewhere; a family-heavy query can still come back short, and
 * `total` keeps reporting the real backend count either way.
 */
export const LICENSE_PAGE = 50;

/** The upstream page size for a request, widened only when a licence is filtered. */
export function pageSizeForLicense(base: number, license: string | undefined): number {
  return license ? Math.max(base, LICENSE_PAGE) : base;
}

export function filterByExactLicense<T extends { license: string }>(
  nodes: T[],
  requested: string | undefined,
): T[] {
  const wanted = resolveLicenseSelection(requested);
  if (!wanted) return nodes;
  const allowed = new Set(wanted);
  return nodes.filter(n => {
    const key = resolveVocab(n.license, 'license');
    return key !== null && allowed.has(key);
  });
}

/**
 * Say so when the local licence pass threw away candidates — silence here reads
 * as "there is nothing", which is false.
 *
 * The repository cannot isolate a licence (the key matches a family) and cannot
 * OR a set, so exactness happens locally over a bounded window. Measured live
 * 2026-08-09: `Optik` + CC BY-NC 4.0 matched 172 records in the NC family and
 * returned none of them, because the checked candidates held only its NC-SA and
 * NC-ND relatives. A bare "0 Treffer" would send the caller looking for material
 * that is there.
 *
 * Returns '' when nothing was dropped.
 *
 * FIVE paths accept `license` and every one of them discloses — three MCP tools
 * (`search_content`, `search_all` and `search_within_collection`)
 * plus `/api/search` and `/api/collection`. The two REST endpoints report the
 * counts as `licenseFilter {checked, kept}`; `/api/search?format=html` renders
 * this sentence from them, and so does the search-results widget's empty state
 * in its own two languages. Keep that count honest when adding a path: it was
 * "THREE" while two REST paths silently dropped the disclosure, and the number
 * is the thing a maintainer checks against.
 *
 * Their totals mean different things: a corpus count from the facet for the two
 * searches, a count within the examined window for the collection. The sentence
 * therefore says only what holds on all of them ("counts records with exactly
 * this licence") and leaves the window disclosure to the collection tool's own
 * sample hint. Saying "server-side" here was false on the collection path.
 */
export function licenseFilterNotice(
  before: number,
  after: number,
  license: string | undefined,
): string {
  if (!license || after >= before) return '';
  const head = after === 0
    ? `ⓘ Kein Treffer mit genau der Lizenz "${license}" unter den ${before} geprüften Kandidaten.`
    : `ⓘ ${before - after} von ${before} geprüften Treffern hatten nicht genau die Lizenz "${license}" und wurden entfernt.`;
  return `${head} Die Gesamtzahl zählt nur Datensätze mit genau dieser Lizenz; das Repository kann Lizenzen ohnehin nur als FAMILIE filtern (CC_BY erfasst auch NC/ND), die Feinauswahl passiert deshalb hier.`;
}

/**
 * Say that a page of BUNDLE results does not continue the previous one.
 *
 * The bundle cannot be expressed as one upstream query, so it asks once per
 * licence key and hands the same `skipCount` to each (`services/license-search.ts`).
 * Page two is therefore "the second page of every licence", not "the next eight
 * results": material repeats and material is skipped. There is no fix at this
 * layer — one ordering across five result sets is not something the repository
 * can produce — so the honest move is to say so and name the alternative the
 * schemas already carry.
 *
 * Silent on the first page (nothing is being continued) and for a single
 * licence, which pages normally because it is one upstream query.
 */
export function licensePagingNotice(license: string | undefined, skipCount: number): string {
  const keys = resolveLicenseSelection(license);
  if (!keys || keys.length <= 1 || skipCount <= 0) return '';
  return `ⓘ "${license}" fasst ${keys.length} Lizenzen zusammen, die einzeln durchsucht werden — diese Seite ist deshalb keine Fortsetzung der vorherigen, sondern die nächste Seite jeder einzelnen Lizenz. Zum verlässlichen Weiterblättern die bereits gesehenen IDs über excludeNodeIds mitgeben.`;
}

/**
 * Render a human-readable warning for vocab filters that did not resolve, so the
 * hint rides in the tool's visible content — not only in `_queryMeta`. Returns
 * '' when nothing is unresolved. Each line names the dropped filter and, when
 * available, up to three "Meintest du?" suggestions.
 */
export function formatUnresolvedHint(unresolved: UnresolvedFilter[]): string {
  if (!unresolved.length) return '';
  return unresolved
    .map(u => {
      if (u.reason === 'unsupported') {
        return `⚠ Filter ${u.field} wird auf diesem Repository nicht unterstützt; "${u.value}" wurde ignoriert.`;
      }
      const head = `⚠ Filter "${u.value}" für ${u.field} nicht erkannt und ignoriert.`;
      return u.suggestions?.length ? `${head} Meintest du: ${u.suggestions.join(', ')}?` : head;
    })
    .join('\n');
}
