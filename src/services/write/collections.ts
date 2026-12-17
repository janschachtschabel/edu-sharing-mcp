/**
 * services/write/collections.ts – creating and curating collections.
 *
 * A collection (`ccm:map`) holds REFERENCES to material, not the material. That
 * distinction runs through this whole module and is the reason two of its five
 * functions exist separately:
 *
 *   removeFromCollection → takes an item OUT of one collection
 *   deleting the node    → destroys the material for everyone, everywhere
 *
 * They differ by one path segment (`/collection/v1/collections/…/references/{n}`
 * versus `/node/v1/nodes/…/{n}`), which is exactly the kind of difference a
 * conversation can blur. Deleting material is deliberately NOT in this file.
 *
 * Each function answers a `MutationOutcome`: the call's own result AND what the
 * record showed afterwards. A `200` from these endpoints is not evidence — the
 * collection route is measured to discard `cm:description` while answering one,
 * and the mechanism that discards a write when the caller lacks the right is
 * not endpoint-specific. So every function here reads back before it reports.
 */

import { BASE_URL, REPOSITORY_URL, COLLECTION_TYPE } from '../../repo/repo-config.js';
import { repoFetch, HEADERS } from '../../repo/repo-fetch.js';
import { readJson } from '../../repo/read-json.js';
import { log } from '../../server/logger.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import { ORDER_POSITION_PROPERTY, getNodeMetadata, getCollectionContents } from '../../repo/repo-node.js';
import { titleFromProperties } from '../../nodes/node-match.js';
import { getNodeCollections } from '../node-collections.js';
import { failureDetail, updateNodeMetadata } from './nodes.js';
import { WRITABLE_FIELDS } from './fields.js';
import { confirmDeleted, type MutationOutcome } from './verify.js';
import { toRepositoryPath, type PreparedRequest, type PrepareOutcome } from './prepared-request.js';
import { LISTING_PAGE, readWholeListing } from './collection-children.js';

/** Where a top-level collection is created. Sub-collections name their parent. */
const ROOT = '-root-';


export interface CollectionFields {
  title: string;
  description?: string;
  /**
   * More fields of the collection, by property — written through the node
   * route beside the description and read back with it. The collection endpoint
   * itself accepts neither (see `writeDescription`).
   */
  extra?: Record<string, string[]>;
}

export type CreateCollectionOutcome =
  | {
      status: 'created';
      nodeId: string;
      /**
       * What the record showed afterwards. Never `failed` — by this point the
       * collection exists, and only what it contains is in question.
       */
      check: MutationOutcome;
    }
  /** `httpStatus` where the repository refused: a 4xx wrote nothing, a 5xx is no proof of that. */
  | { status: 'failed'; detail: string; httpStatus?: number };

function collectionPath(collection: string, suffix = ''): string {
  return `${BASE_URL}/collection/v1/collections/-home-/${encodeURIComponent(collection)}${suffix}`;
}

/**
 * The body both create and rename send.
 *
 * Three things here are measured against staging, and each of them was found by
 * a 500 rather than by reading the API:
 *
 *   - the top-level `title` is MANDATORY. The endpoint derives the node name
 *     from it; without it the call fails with `cmNameReadableName is null`.
 *     `properties['cm:title']` alone is not enough, however plausible it looks.
 *   - `ref.id` is mandatory on the update, even though the id is already in the
 *     path. The DTO is read, not the URL.
 *   - `cm:description` is NOT accepted here. The call answers 200 and stores
 *     nothing, so the description travels separately — see `writeDescription`.
 */
function collectionBody(fields: CollectionFields, data: CollectionData, collection?: string): string {
  const body: Record<string, unknown> = {
    title: fields.title,
    properties: { 'cm:title': [fields.title] },
    collection: data,
  };
  if (collection) body['ref'] = { id: collection, repo: '-home-' };
  return JSON.stringify(body);
}

/**
 * The `collection` object of the repository's collection DTO. The repository
 * stores EVERY one of these fields from whatever a create or update sends —
 * `CollectionServiceElastic.asProps` writes type, scope, colour, view type and
 * `cm:description` unconditionally — so a field left out is a field set to
 * nothing.
 */
export interface CollectionData {
  type?: string;
  scope?: string;
  description?: string;
  [field: string]: unknown;
}

/** Scope of a collection nobody has shared yet. */
const PRIVATE_SCOPE = 'MY';

/**
 * A scope as read, turned into the scope to send back. `CUSTOM_PUBLIC` is one
 * the repository DERIVES when reading (a `CUSTOM` collection readable by
 * everyone); sent, it lands in the branch of `setScope` that rewrites the
 * permission list with no entries, so it travels as the `CUSTOM` it is stored
 * as. Every other value, absence included, goes back unchanged: on an update a
 * missing scope leaves the permissions alone, while `MY` would reset them.
 */
export function storableScope(scope: string | undefined | null): string | undefined {
  if (!scope) return undefined;
  return scope === 'CUSTOM_PUBLIC' ? 'CUSTOM' : scope;
}

/**
 * The scope of a NEW collection whose parent has `parentScope`, following the
 * repository's own frontend (`create-collection.service.ts`, `getScope`): a
 * collection is private until it is shared, a sub-collection stays in the scope
 * of its parent. Created without a scope, the repository stores none and its
 * frontend labels the collection "Unbekannter Typ".
 */
export function scopeForNewCollection(parentScope: string | undefined | null): string {
  return storableScope(parentScope) ?? PRIVATE_SCOPE;
}

/**
 * The scope a new child of `parent` (null = top level) is created with. An
 * unreadable parent falls back to private, as the repository's frontend does
 * for a parent without a scope.
 */
export async function newCollectionScope(parent: string | null): Promise<string> {
  const parentData = parent ? await readCollectionData(parent) : null;
  return scopeForNewCollection(parentData?.scope);
}

/**
 * Read a collection's DTO `collection` object. Null when the collection could
 * not be read or the body carried none.
 */
async function readCollectionData(collection: string): Promise<CollectionData | null> {
  const res = await repoFetch(collectionPath(collection), { headers: { Accept: 'application/json' } });
  if (!res.ok) return null;
  const body = await readJson<{ collection?: { collection?: CollectionData } }>(res, 'readCollectionData');
  return body?.collection?.collection ?? null;
}

/**
 * Write a collection's description through the node route.
 *
 * Measured: the collection endpoint discards `cm:description` while answering
 * 200 — one more instance of the silent drop this whole pipeline exists for.
 * The node metadata endpoint stores it.
 */
async function writeDescription(collection: string, fields: CollectionFields): Promise<string | null> {
  const desired: Record<string, string[]> = {
    ...(fields.description ? { 'cm:description': [fields.description] } : {}),
    ...(fields.extra ?? {}),
  };
  if (Object.keys(desired).length === 0) return null;
  const { statuses } = await updateNodeMetadata(collection, desired, { commit: false });
  const failed = statuses.filter(s => !s.ok);
  return failed.length
    ? failed.map(s => `${s.property === 'cm:description' ? 'Beschreibung' : (WRITABLE_FIELDS[s.property]?.label ?? s.property)}: ${s.detail ?? 'unbekannter Fehler'}`).join('; ')
    : null;
}

/**
 * Read the collection back and check that the fields are in it.
 *
 * Title and description travel on different routes, so they can land
 * independently — the report names which one is missing, because "nicht
 * vollständig gespeichert" tells a curator nothing they can act on.
 */
async function confirmCollection(collection: string, fields: CollectionFields): Promise<MutationOutcome> {
  const node = await getNodeMetadata(collection);
  if (!node) {
    return {
      status: 'unverified',
      detail: `Die Sammlung „${collection}“ war zur Kontrolle nicht lesbar.`,
    };
  }
  const missing = collectionMismatch(node, fields);
  if (missing.length === 0) return { status: 'ok' };
  return { status: 'not_visible', detail: `Nicht im Datensatz angekommen: ${missing.join(', ')}.` };
}

/**
 * What a collection as read lacks of what was asked for — labels, empty when it
 * landed in full. The one rule of "landed" for a single read-back and for the
 * tree read-back alike. `scope` is compared only when the caller states one:
 * a metadata read carries no `collection` object, a tree read does.
 */
export function collectionMismatch(
  node: { properties?: Record<string, string[]>; collection?: { scope?: string | null } },
  fields: CollectionFields,
  scope?: string,
): string[] {
  const missing: string[] = [];
  const storedTitle = node.properties?.['cm:title']?.[0]?.trim() ?? '';
  if (storedTitle !== fields.title.trim()) {
    missing.push(`Titel (im Datensatz steht „${sanitizeText(storedTitle)}“)`);
  }
  if (fields.description) {
    const storedDescription = node.properties?.['cm:description']?.[0]?.trim() ?? '';
    if (storedDescription !== fields.description.trim()) missing.push('Beschreibung');
  }
  for (const [property, values] of Object.entries(fields.extra ?? {})) {
    const stored = new Set(node.properties?.[property] ?? []);
    if (!values.every(v => stored.has(v))) missing.push(WRITABLE_FIELDS[property]?.label ?? property);
  }
  if (scope !== undefined) {
    const stored = node.collection?.scope;
    // `CUSTOM_PUBLIC` is what the repository derives for a `CUSTOM` collection readable by everyone.
    if (storableScope(stored) !== storableScope(scope)) missing.push(`Sichtbarkeit (im Datensatz steht „${sanitizeText(stored ?? 'keine')}“)`);
  }
  return missing;
}

/**
 * Write the description, then check both fields in ONE read.
 *
 * Shared by create and rename: after the collection endpoint has been called,
 * the two do exactly the same thing, and the wording of what landed must not
 * drift between them.
 */
async function finishCollection(collection: string, fields: CollectionFields): Promise<MutationOutcome> {
  const failure = await writeDescription(collection, fields);
  const check = await confirmCollection(collection, fields);
  if (check.status === 'ok' || !failure) return check;
  // The read-back says something is missing and the description write already
  // said why — carrying the upstream reason spares a second round of guessing.
  const detail = `${check.detail} Dabei abgelehnt — ${failure}`;
  return check.status === 'not_visible'
    ? { status: 'not_visible', detail }
    : { status: 'unverified', detail };
}

/**
 * Is the material in the collection (or out of it)?
 *
 * Goes through `getNodeCollections` rather than a collection listing because
 * that is the path whose behaviour is measured: filing material creates a
 * REFERENCE with its own id, and the usage endpoint only knows the original —
 * given a reference it answers `200` with an empty array. `getNodeCollections`
 * resolves the original first, so the check cannot mistake a reference id for
 * "in no collection".
 */
async function confirmReference(
  collection: string,
  nodeId: string,
  expected: 'present' | 'absent',
): Promise<MutationOutcome> {
  let listed;
  try {
    listed = await getNodeCollections(nodeId);
  } catch (err) {
    return { status: 'unverified', detail: err instanceof Error ? err.message : String(err) };
  }
  if (!listed) {
    return { status: 'unverified', detail: `Das Material „${nodeId}“ war zur Kontrolle nicht lesbar.` };
  }
  const present = listed.collections.some(c => c.nodeId === collection);
  if (present === (expected === 'present')) return { status: 'ok' };
  return {
    status: 'not_visible',
    detail: expected === 'present'
      ? 'Das Material wird noch nicht als Teil der Sammlung geführt.'
      : 'Das Material wird weiterhin als Teil der Sammlung geführt.',
  };
}

/**
 * Create a collection. `parent` null puts it at the top level.
 */
export async function createCollection(
  parent: string | null,
  fields: CollectionFields,
): Promise<CreateCollectionOutcome> {
  // A sub-collection stays in the scope of its parent; an unreadable parent
  // falls back to private, as the repository's frontend does for a parent
  // without a scope.
  const data: CollectionData = { type: COLLECTION_TYPE, scope: await newCollectionScope(parent) };
  const res = await repoFetch(collectionPath(parent ?? ROOT, '/children'), {
    method: 'POST',
    headers: HEADERS,
    body: collectionBody(fields, data),
  });
  if (!res.ok) return { status: 'failed', detail: await failureDetail(res), httpStatus: res.status };

  // An unparseable body takes the same route as one carrying no id: the POST was
  // accepted, so something may exist — reporting a plain failure would invite a
  // retry and a second collection.
  const created = await readJson<{ collection?: { ref?: { id?: string } } }>(res, 'createCollection');
  const nodeId = created?.collection?.ref?.id;
  if (!nodeId) {
    return {
      status: 'failed',
      detail: 'Das Repository hat die Sammlung angelegt, aber keine verwertbare Antwort mit ID zurückgegeben. ' +
        'Bitte im Repository nachsehen, bevor der Vorgang wiederholt wird.',
    };
  }
  log.info('collection created', { nodeId, parent: parent ?? ROOT });

  // The collection exists either way; whatever did not land is reported beside
  // it, not turned into a failed create — that would suggest nothing exists and
  // invite a second collection.
  let check: MutationOutcome;
  try {
    check = await finishCollection(nodeId, fields);
  } catch (err) {
    check = {
      status: 'unverified',
      detail: `Die Sammlung ist angelegt; Beschreibung und Rücklesen ließen sich nicht abschließen (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
  return { status: 'created', nodeId, check };
}

/**
 * Finish a collection whose CREATE landed without its answer: write what
 * travels beside the title and read everything back. For a caller that finds
 * such a collection by title on its next call — `createCollection` never got to
 * this part, and "existing" would hide that nothing of it was written. Never
 * throws: what could not be checked is reported as exactly that.
 */
export async function completeCollection(collection: string, fields: CollectionFields): Promise<MutationOutcome> {
  try {
    return await finishCollection(collection, fields);
  } catch (err) {
    return {
      status: 'unverified',
      detail: `Beschreibung und Rücklesen ließen sich nicht abschließen (${err instanceof Error ? err.message : String(err)}).`,
    };
  }
}

/** Change a collection's title and description. */
export async function renameCollection(
  collection: string,
  fields: CollectionFields,
): Promise<MutationOutcome> {
  // The update stores every collection field it is sent, so the current ones go
  // back unchanged — sending only the title would reset type, scope, colour and
  // description. Without them there is nothing safe to send.
  const current = await readCollectionData(collection);
  if (!current) {
    return {
      status: 'failed',
      detail: `Die Sammlung „${collection}“ war nicht lesbar. Ohne ihre aktuellen Angaben (Typ, Sichtbarkeit, ` +
        'Beschreibung) würde das Umbenennen sie überschreiben, deshalb wurde nichts gesendet.',
    };
  }
  const data: CollectionData = {
    ...current,
    type: current.type || COLLECTION_TYPE,
    scope: storableScope(current.scope),
    description: fields.description ?? current.description ?? '',
  };
  const res = await repoFetch(collectionPath(collection), {
    method: 'PUT',
    headers: HEADERS,
    body: collectionBody(fields, data, collection),
  });
  if (!res.ok) return { status: 'failed', detail: await failureDetail(res), httpStatus: res.status };
  return await finishCollection(collection, fields);
}

/** Where a collection's reference to one material lives. */
function referencePath(collection: string, nodeId: string): string {
  return collectionPath(collection, `/references/${encodeURIComponent(nodeId)}`);
}

/**
 * The filing request as data, for someone else to send.
 *
 * The embedded case (E2): a repository page performs the write with the
 * visitor's own session, so it needs to be told which call to make. It is
 * deliberately built from the same `referencePath` the executing function uses
 * — the endpoint knowledge measured here must not gain a second copy in a
 * browser bundle, where it would drift silently.
 */
export function addToCollectionRequest(collection: string, nodeId: string): PreparedRequest {
  return {
    method: 'PUT',
    path: toRepositoryPath(referencePath(collection, nodeId), REPOSITORY_URL),
  };
}

/**
 * Put existing material into a collection.
 *
 * PUT with NO body — the node is named in the path. Sending one is at best
 * ignored and at worst rejected.
 */
export async function addToCollection(collection: string, nodeId: string): Promise<MutationOutcome> {
  const res = await repoFetch(
    referencePath(collection, nodeId),
    { method: 'PUT', headers: { Accept: 'application/json' } },
  );
  if (!res.ok) return { status: 'failed', detail: await failureDetail(res), httpStatus: res.status };
  log.info('content added to collection', { collection, nodeId });
  return await confirmReference(collection, nodeId, 'present');
}

/**
 * How far into a collection the reference lookup will page before giving up.
 * A bound is needed because the listing is caller-driven; when it is reached the
 * answer is "we did not find out", never "it is not in there".
 */
const REFERENCE_SCAN_MAX = 500;

export type ReferenceLookup =
  /**
   * `direct`: the node in the collection is no reference but the RECORD itself,
   * filed there as an original. Measured on staging 2026-11-14:
   * `DELETE …/references/{id}` on it answers 200 and deletes the MATERIAL — the
   * record answers 404 afterwards. A removal therefore refuses it
   * ({@link IS_ORIGINAL}): every removal promises that the material stays.
   */
  | { status: 'found'; referenceId: string; direct?: true }
  /** The listing was read in full and holds no reference for this material. */
  | { status: 'absent' }
  | { status: 'unknown'; detail: string };

/**
 * Find the REFERENCE node a collection holds for a material.
 *
 * Measured against staging 2026-08-03, and the reason this function exists:
 * `DELETE …/references/{originalId}` answers `200` and removes NOTHING — the
 * reference node was still readable 15 s later and `/usage/v1` still listed the
 * collection. The same call with the REFERENCE id removed it, and the usage
 * endpoint reflected that immediately. The `PUT` that files material takes the
 * ORIGINAL id, so the two directions genuinely need different ids; that
 * asymmetry is invisible in the API and cost this tool its entire function.
 *
 * The listing comes from `/node/v1/nodes/{collection}/children` rather than the
 * collection API's own `children/references`, which is index-backed: measured,
 * it answered `200` with zero rows for a reference that demonstrably existed.
 *
 * Accepts either id from the caller: search hands out originals, a collection
 * listing hands out references, and both reach a curator.
 */
export async function findReference(collection: string, nodeId: string): Promise<ReferenceLookup> {
  let scanned = 0;
  for (;;) {
    let page;
    try {
      page = await getCollectionContents(collection, 'files', LISTING_PAGE, scanned, ['ccm:original']);
    } catch (err) {
      return {
        status: 'unknown',
        detail: `Der Inhalt der Sammlung „${sanitizeText(collection)}“ war nicht lesbar `
          + `(${err instanceof Error ? err.message : String(err)}).`,
      };
    }

    for (const node of page.nodes) {
      const referenceId = node.ref?.id ?? '';
      const originalId = node.originalId ?? node.properties?.['ccm:original']?.[0] ?? '';
      if (!referenceId) continue;
      if (referenceId === nodeId || originalId === nodeId) {
        // No original of its own, or one that points at itself: this IS the record.
        const direct = !originalId || originalId === referenceId;
        return { status: 'found', referenceId, ...(direct ? { direct: true as const } : {}) };
      }
    }

    scanned += page.nodes.length;
    if (page.nodes.length === 0 || scanned >= (page.pagination.total || scanned)) return { status: 'absent' };
    if (scanned >= REFERENCE_SCAN_MAX) {
      return {
        status: 'unknown',
        detail: `Die Sammlung enthält mehr als ${REFERENCE_SCAN_MAX} Einträge; in den ersten `
          + `${REFERENCE_SCAN_MAX} kommt dieses Material nicht vor. Ob es weiter hinten liegt, ist offen.`,
      };
    }
  }
}

/** One entry of a collection, by both ids a caller may hold. */
export interface CollectionMember {
  /** The node IN the collection — what `/order` and a removal take. */
  referenceId: string;
  /** The record it stands for: the original's id, or its own where an original is filed directly. */
  materialId: string;
  title: string;
  /** An explicit position is set on it (`ORDER_POSITION_PROPERTY`). */
  hasPosition: boolean;
}

/**
 * A collection's contents, each with both of its ids — whole, or why not.
 *
 * The second place (beside {@link findReference}) that reads a reference's
 * original: callers that remove and order contents ask here instead of reading
 * `originalId` themselves. `stored` asks for the order the repository holds.
 */
export async function listMembers(
  collection: string, opts: { max: number; stored?: boolean },
): Promise<CollectionMember[] | 'unread' | 'too_many'> {
  const props = ['ccm:original', 'cclom:title', 'cm:title', 'cm:name', ORDER_POSITION_PROPERTY];
  const nodes = await readWholeListing(async (skip, size) => {
    try {
      return (await getCollectionContents(collection, 'files', size, skip, props, { stored: opts.stored === true })).nodes;
    } catch { return null; }
  }, LISTING_PAGE, opts.max);
  if (typeof nodes === 'string') return nodes;
  return nodes.flatMap((node) => {
    const referenceId = node.ref?.id;
    if (!referenceId) return [];
    const original = node.originalId ?? node.properties?.['ccm:original']?.[0];
    return [{
      referenceId,
      // The property points at the record ITSELF on an original — compared, not trusted.
      materialId: original && original !== referenceId ? original : referenceId,
      title: sanitizeText(titleFromProperties(node.properties) || node.name || node.title || referenceId),
      hasPosition: node.properties?.[ORDER_POSITION_PROPERTY]?.[0] !== undefined,
    }];
  });
}

/**
 * Why a removal refuses a record filed directly in the collection — one
 * wording for the preview, the prepared request and the executing call.
 */
export const IS_ORIGINAL = 'Dieses Material liegt nicht als Verweis, sondern als Original direkt in der Sammlung. Es dort '
  + 'herauszunehmen würde das Material selbst löschen — das tut dieses Werkzeug nicht. Es wurde nichts geändert. '
  + '(Zum wirklichen Löschen: delete_content.)';

/**
 * Why a removal cannot name a reference — worded once, for both routes.
 *
 * The executing path and the prepared one reach this together, and they are
 * answers to the same question about the same collection. Two wordings would
 * read as two different findings.
 */
export function noReference(found: { status: 'absent' } | { status: 'unknown'; detail: string }, nodeId: string): string {
  return found.status === 'unknown'
    ? found.detail
    : `Das Material „${sanitizeText(nodeId)}“ ist nicht in dieser Sammlung enthalten — es wurde nichts geändert.`;
}

/**
 * What a removal of this material from this collection would refuse anyway,
 * found out before any confirmation key is issued — null when nothing is
 * known against it.
 *
 * Only the record filed directly is refused here: a listing that could not be
 * read refuses nothing, because the executing call looks again and reports
 * what it finds then.
 */
export async function removalRefusal(collection: string, nodeId: string): Promise<string | null> {
  const found = await findReference(collection, nodeId);
  return found.status === 'found' && found.direct ? IS_ORIGINAL : null;
}

/**
 * The removal request as data, for someone else to send.
 *
 * Unlike filing (see {@link addToCollectionRequest}) this cannot be built from
 * the arguments: the endpoint takes the REFERENCE id and the caller names the
 * material. The lookup therefore runs HERE, under our identity — which is the
 * whole argument for preparing rather than publishing a recipe. A page building
 * this request itself would send `DELETE …/references/{originalId}`, and that
 * call is measured to answer 200 while removing nothing (see
 * {@link findReference}).
 */
export async function removeFromCollectionRequest(
  collection: string,
  nodeId: string,
): Promise<PrepareOutcome> {
  const found = await findReference(collection, nodeId);
  if (found.status !== 'found') return { status: 'refused', detail: noReference(found, nodeId) };
  if (found.direct) return { status: 'refused', detail: IS_ORIGINAL };
  return {
    status: 'ready',
    request: {
      method: 'DELETE',
      path: toRepositoryPath(referencePath(collection, found.referenceId), REPOSITORY_URL),
    },
  };
}

/**
 * Take material out of a collection.
 *
 * This removes the REFERENCE. The material itself is untouched and stays in
 * every other collection it appears in.
 *
 * The reference is resolved first — see {@link findReference} for the measured
 * reason — and the read-back then asks whether that same reference is gone.
 */
export async function removeFromCollection(collection: string, nodeId: string): Promise<MutationOutcome> {
  const found = await findReference(collection, nodeId);
  if (found.status !== 'found') {
    return {
      status: found.status === 'unknown' ? 'unverified' : 'failed',
      detail: noReference(found, nodeId),
    };
  }
  if (found.direct) return { status: 'failed', detail: IS_ORIGINAL };

  return await removeReference(collection, found.referenceId);
}

/**
 * Delete ONE reference node from a collection and read back that it is gone.
 * The second half of a removal, for callers that looked the reference up
 * themselves.
 */
export async function removeReference(collection: string, referenceId: string): Promise<MutationOutcome> {
  const res = await repoFetch(
    referencePath(collection, referenceId),
    { method: 'DELETE', headers: { Accept: 'application/json' } },
  );
  if (!res.ok) return { status: 'failed', detail: await failureDetail(res), httpStatus: res.status };
  log.info('content removed from collection', { collection, referenceId });

  // Checked on the REFERENCE node, not through `/usage/v1` like the add above.
  // Measured against staging 2026-08-03: once a reference is deleted, the usage
  // endpoint answers `500` ("Node does not exist") for that material — it keeps
  // a row pointing at the reference it can no longer resolve. A material that
  // was never filed answers `200` with zero rows, and the endpoint recovers the
  // moment the material is filed again, so the failure is specific to the one
  // state this check exists to observe. Every successful removal would report
  // `unverified`. The reference's own 404 is the direct evidence anyway.
  const gone = await confirmDeleted(referenceId);
  if (gone.status === 'not_visible') {
    return { status: 'not_visible', detail: 'Das Material wird weiterhin als Teil der Sammlung geführt.' };
  }
  return gone;
}

/**
 * Delete a collection.
 *
 * The material it referenced survives — a collection owns references, not
 * content. Its sub-collections do not.
 */
export async function deleteCollection(collection: string): Promise<MutationOutcome> {
  const res = await repoFetch(collectionPath(collection), {
    method: 'DELETE',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return { status: 'failed', detail: await failureDetail(res), httpStatus: res.status };
  log.warn('collection deleted', { collection });
  return await confirmDeleted(collection);
}
