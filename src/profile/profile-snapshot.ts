/**
 * profile-snapshot.ts – capturing an instance's vocabularies, and noticing when
 * a captured snapshot no longer matches the instance.
 *
 * One module for both sides on purpose: `npm run generate:profile` writes the
 * snapshot from what `widgetVocabularies` reads, and the server compares that
 * snapshot against the live metadata set with `compareVocabularies` at startup.
 * A second copy of either rule would let the generator and the check disagree
 * about what "the instance's vocabulary" is.
 *
 * The comparison only WARNS. The snapshot decides behaviour; adopting live
 * values automatically would make a running server depend on whether the
 * repository answered at boot, and a label that changes silently is how a
 * licence once came to read as its opposite ("urheberrechtsfrei").
 */

import { BASE_URL, MDS_ID } from '../repo/repo-config.js';
import { repoFetch } from '../repo/repo-fetch.js';
import { readJson } from '../repo/read-json.js';
import { log } from '../server/logger.js';
import { PROFILE, type Profile, type VocabularyEntry } from './profile.js';

/** The part of a metadata-set definition this module reads. */
export interface MetadataSetDefinition {
  widgets?: Array<{
    id?: string;
    type?: string;
    values?: Array<{ id?: string; caption?: string }>;
  }>;
}

/** `GET /mds/v1/metadatasets/-home-/<id>`: the whole definition, widgets included. */
export async function fetchMetadataSet(
  metadataSet: string = MDS_ID,
  timeoutMs?: number,
): Promise<MetadataSetDefinition> {
  const url = `${BASE_URL}/mds/v1/metadatasets/-home-/${encodeURIComponent(metadataSet)}`;
  const res = await repoFetch(url, {
    headers: { Accept: 'application/json' },
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
  });
  if (!res.ok) throw new Error(`metadata set ${metadataSet}: HTTP ${res.status}`);
  const body = await readJson<MetadataSetDefinition>(res, `metadata set ${metadataSet}`);
  if (!body) throw new Error(`metadata set ${metadataSet}: response is not JSON`);
  return body;
}

/**
 * The declared values of each property's widget, as `{id, label}`. A property
 * without a widget, or whose widget declares no values, is absent. The first
 * widget with an id wins: a metadata set may declare one property in several
 * views, and the repository resolves it the same way.
 */
export function widgetVocabularies(
  definition: MetadataSetDefinition,
  properties: string[],
): Record<string, VocabularyEntry[]> {
  const out: Record<string, VocabularyEntry[]> = {};
  const wanted = new Set(properties);
  for (const widget of definition.widgets ?? []) {
    const id = widget.id;
    if (!id || !wanted.has(id) || out[id]) continue;
    const values = (widget.values ?? [])
      .filter(v => typeof v.id === 'string' && v.id !== '')
      .map(v => ({ id: v.id as string, label: v.caption ?? '' }));
    if (values.length) out[id] = values;
  }
  return out;
}

/** How one property's snapshot differs from the live vocabulary. */
export interface VocabularyDrift {
  property: string;
  /** Live values the snapshot does not know: they show as raw keys. */
  added: string[];
  /** Snapshot values the instance no longer declares. */
  removed: string[];
  /** Values whose label changed. */
  relabelled: Array<{ id: string; snapshot: string; live: string }>;
  /** The instance declares no vocabulary for the property at all any more. */
  missing: boolean;
}

/** Compares snapshot against live, per property of the snapshot. Pure. */
export function compareVocabularies(
  snapshot: Record<string, VocabularyEntry[]>,
  live: Record<string, VocabularyEntry[]>,
): VocabularyDrift[] {
  const drift: VocabularyDrift[] = [];
  for (const [property, entries] of Object.entries(snapshot)) {
    const now = live[property];
    if (!now) {
      drift.push({ property, added: [], removed: [], relabelled: [], missing: true });
      continue;
    }
    const before = new Map(entries.map(e => [e.id, e.label]));
    const after = new Map(now.map(e => [e.id, e.label]));
    const added = [...after.keys()].filter(id => !before.has(id));
    const removed = [...before.keys()].filter(id => !after.has(id));
    const relabelled = [...after.entries()]
      .filter(([id, label]) => before.has(id) && before.get(id) !== label)
      .map(([id, label]) => ({ id, snapshot: before.get(id) as string, live: label }));
    if (added.length || removed.length || relabelled.length) {
      drift.push({ property, added, removed, relabelled, missing: false });
    }
  }
  return drift;
}

/** One line per drifting property, with up to three examples each. */
export function describeDrift(drift: VocabularyDrift[]): string[] {
  const sample = (ids: string[]) =>
    ids.slice(0, 3).map(id => `"${id}"`).join(', ') + (ids.length > 3 ? ', …' : '');
  return drift.map(d => {
    if (d.missing) return `${d.property}: the instance declares no vocabulary for it any more`;
    const parts: string[] = [];
    if (d.added.length) parts.push(`${d.added.length} new (${sample(d.added)})`);
    if (d.removed.length) parts.push(`${d.removed.length} gone (${sample(d.removed)})`);
    if (d.relabelled.length) {
      const r = d.relabelled[0]!;
      parts.push(`${d.relabelled.length} relabelled (e.g. "${r.id}": "${r.snapshot}" → "${r.live}")`);
    }
    return `${d.property}: ${parts.join(', ')}`;
  });
}

/**
 * Compares the active profile's snapshot with the live metadata set once and
 * logs what differs. Never throws and never changes behaviour; an unreachable
 * repository is a warning too. Started from the entry points only — never at
 * module load, or every test would reach for the network.
 */
export function startVocabularyDriftCheck(profile: Profile = PROFILE): void {
  const properties = Object.keys(profile.vocabularies);
  if (!properties.length) return;
  void (async () => {
    try {
      const live = widgetVocabularies(await fetchMetadataSet(profile.metadataSet, 30_000), properties);
      const drift = compareVocabularies(profile.vocabularies, live);
      if (!drift.length) {
        log.info('vocabulary snapshot matches the repository', { profile: profile.id });
        return;
      }
      log.warn('vocabulary snapshot differs from the repository — the snapshot stays in effect', {
        profile: profile.id,
        metadataSet: profile.metadataSet,
        differences: describeDrift(drift),
        fix: `npm run generate:profile -- --id ${profile.id} --mds ${profile.metadataSet}`,
      });
    } catch (err) {
      log.warn('vocabulary snapshot could not be compared with the repository', {
        profile: profile.id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
}
