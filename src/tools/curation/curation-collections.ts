/**
 * tools/curation/curation-collections.ts – building and arranging collections.
 *
 * Four tools, none of them destructive: create, rename, add material, remove
 * material. Deleting a collection lives in `curation-delete.ts` with the other
 * irreversible act, so the "no way back" wording is written once.
 *
 * The distinction this file exists to keep sharp: **removing material from a
 * collection is not deleting it.** A collection holds references. Every reply
 * here says so, because the two requests differ by one path segment and a
 * conversation blurs exactly that kind of difference.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { requireWrite, requireWriteRoute } from '../../services/write/credential-gate.js';
import { buildChangeSet, type ChangeSet } from '../../services/write/change-set.js';
import {
  createCollection,
  renameCollection,
  addToCollection,
  addToCollectionRequest,
  removeFromCollection,
  removalRefusal,
  removeFromCollectionRequest,
} from '../../services/write/collections.js';
import type { MutationOutcome } from '../../services/write/verify.js';
import type { PrepareOutcome } from '../../services/write/prepared-request.js';
import { getNodeMetadata } from '../../repo/repo-node.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import {
  registerCurationTool,
  type WriteAuthChallenge,
  previewReply,
  confirmOrExplain,
  errorText,
  writeFailedText,
  reportMutation,
  preparedReply,
  prependText,
  collectDesired,
  rejectionReply,
  type ParamMap,
  timeoutOrError,
} from './curation-shared.js';
import { toolText } from '../tool-text.js';

const confirmTokenSchema = () => (z.string().optional()
  .describe(toolText('curation_collections.confirmToken')));

const WRITE_ANNOTATIONS = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };

/**
 * A collection's own title and description. Both are written by these tools, so
 * both belong in the change set: what the preview shows and what the
 * confirmation token binds is exactly this map's worth of values.
 */
const COLLECTION_FIELDS: ParamMap = {
  title: 'cm:title',
  description: 'cm:description',
};

/** Title of a node as shown to the user, whatever property carries it. */
function titleOf(properties: Record<string, string[]> | undefined, fallback: string): string {
  const raw = properties?.['cm:title']?.[0] ?? properties?.['cclom:title']?.[0] ?? properties?.['cm:name']?.[0];
  return raw ? sanitizeText(raw) : fallback;
}

/** Preview, or the outcome of redeeming the token. Null means "go ahead". */
function gate(params: Record<string, unknown>, cs: ChangeSet, whatHappensNext: string) {
  const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
  if (!token) return previewReply(cs, whatHappensNext);
  return confirmOrExplain(token, cs);
}

export function registerCurationCollectionTools(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'create_collection',
    title: toolText('create_collection.title'),
    description:
      toolText('create_collection.description'),
    inputSchema: {
      title: z.string().describe(toolText('create_collection.param.title')),
      description: z.string().optional().describe(toolText('create_collection.param.description')),
      parentId: z.string().optional().describe(toolText('create_collection.param.parentId')),
      confirmToken: confirmTokenSchema(),
    },
    annotations: WRITE_ANNOTATIONS,
    handler: async (params: Record<string, unknown>) => {
      try {
        requireWrite();
        const title = String(params['title'] ?? '').trim();
        if (!title) return errorText('invalid_input', 'Eine Sammlung braucht einen Titel.', { field: 'title' });
        const collected = collectDesired(params, COLLECTION_FIELDS);
        if (!collected.ok) return rejectionReply(collected.reasons);
        const parentId = typeof params['parentId'] === 'string' && params['parentId'] ? params['parentId'] : null;

        // The collection does not exist yet, so the change set is anchored on
        // the intended title — that is what identifies it before it has an id.
        // The values go in as real changes so the preview names the description
        // and the token binds it; carrying it beside the change set would let an
        // approved create write text nobody was shown.
        const cs = buildChangeSet(`neu:${title}`, 'collection', {}, collected.desired, {
          action: parentId
            ? `Legt die Untersammlung „${sanitizeText(title)}“ unter ${parentId} an.`
            : `Legt die Sammlung „${sanitizeText(title)}“ auf oberster Ebene an.`,
        });
        const refusal = gate(params, cs, 'Zum Anlegen bitte bestätigen.');
        if (refusal) return refusal;

        const description = collected.desired['cm:description']?.[0];
        const result = await createCollection(parentId, { title, description });
        if (result.status === 'failed') return writeFailedText(`Die Sammlung konnte nicht angelegt werden: ${result.detail}`, result.detail);
        const created = `Sammlung „${sanitizeText(title)}“ angelegt: ${result.nodeId}`;
        const report = reportMutation(result.check, created, 'Die Sammlung wurde angelegt, aber nicht vollständig');
        // The collection exists whatever the read-back said, so its id leads the
        // reply — without it nobody can go and look at what did or did not land.
        return result.check.status === 'ok' ? report : prependText(report, created);
      } catch (err) {
        return timeoutOrError('Die Sammlung konnte nicht angelegt werden', err,
          `Ob die Sammlung „${sanitizeText(String(params['title'] ?? ''))}“ angelegt wurde, ist offen`);
      }
    },
  });

  registerCurationTool(server, challenge, {
    name: 'rename_collection',
    title: toolText('rename_collection.title'),
    description:
      toolText('rename_collection.description'),
    inputSchema: {
      nodeId: z.string().describe(toolText('rename_collection.param.nodeId')),
      title: z.string().describe(toolText('rename_collection.param.title')),
      description: z.string().optional().describe(toolText('rename_collection.param.description')),
      confirmToken: confirmTokenSchema(),
    },
    annotations: WRITE_ANNOTATIONS,
    handler: async (params: Record<string, unknown>) => {
      try {
        requireWrite();
        const nodeId = String(params['nodeId'] ?? '');
        const title = String(params['title'] ?? '').trim();
        if (!title) return errorText('invalid_input', 'Eine Sammlung braucht einen Titel.', { field: 'title' });
        const collected = collectDesired(params, COLLECTION_FIELDS);
        if (!collected.ok) return rejectionReply(collected.reasons);

        const node = await getNodeMetadata(nodeId);
        if (!node) return errorText('not_found', `Die Sammlung „${sanitizeText(nodeId)}“ wurde nicht gefunden oder ist nicht lesbar.`);
        const old = titleOf(node.properties, nodeId);

        // Both values are diffed against the record, so the preview shows the
        // description this call would overwrite and the token binds it. Passing
        // it beside the change set meant a curator approved a rename and got a
        // description they never read.
        const cs = buildChangeSet(nodeId, 'collection', node.properties ?? {}, collected.desired, {
          action: `Ändert die Sammlung „${old}“ (${nodeId}).`,
        });
        const refusal = gate(params, cs, 'Zum Übernehmen bitte bestätigen.');
        if (refusal) return refusal;

        const description = collected.desired['cm:description']?.[0];
        // "nicht vollständig geändert" rather than "nicht umbenannt": the title
        // and the description travel on different routes, so one can land while
        // the other does not.
        return reportMutation(
          await renameCollection(nodeId, { title, description }),
          `Sammlung heißt jetzt „${sanitizeText(title)}“.`,
          'Die Sammlung konnte nicht vollständig geändert werden',
        );
      } catch (err) {
        return timeoutOrError('Die Sammlung konnte nicht umbenannt werden', err,
          `Ob die Sammlung „${sanitizeText(String(params['nodeId'] ?? ''))}“ umbenannt wurde, ist offen`);
      }
    },
  });

  registerCurationTool(server, challenge, {
    name: 'add_to_collection',
    preparable: true,
    title: toolText('add_to_collection.title'),
    description:
      toolText('add_to_collection.description'),
    inputSchema: {
      collectionId: z.string().describe(toolText('add_to_collection.param.collectionId')),
      nodeId: z.string().describe(toolText('add_to_collection.param.nodeId')),
      confirmToken: confirmTokenSchema(),
    },
    annotations: WRITE_ANNOTATIONS,
    handler: (params) => referenceHandler(params, {
      verb: 'Aufnehmen',
      action: (material, collection, ids) =>
        `Nimmt „${material}“ in die Sammlung „${collection}“ auf (${ids}). ` +
        'Das Material selbst wird dabei nicht verändert.',
      apply: addToCollection,
      // Filing needs no lookup — both ids are the caller's, so the descriptor
      // is ready by construction.
      prepare: (collection, nodeId) => ({ status: 'ready', request: addToCollectionRequest(collection, nodeId) }),
      done: (material, collection) => `„${material}“ ist jetzt in „${collection}“.`,
      context: 'Das Material konnte nicht aufgenommen werden',
    }),
  });

  registerCurationTool(server, challenge, {
    name: 'remove_from_collection',
    preparable: true,
    title: toolText('remove_from_collection.title'),
    description:
      toolText('remove_from_collection.description'),
    inputSchema: {
      collectionId: z.string().describe(toolText('remove_from_collection.param.collectionId')),
      nodeId: z.string().describe(toolText('remove_from_collection.param.nodeId')),
      confirmToken: confirmTokenSchema(),
    },
    annotations: WRITE_ANNOTATIONS,
    handler: (params) => referenceHandler(params, {
      verb: 'Herausnehmen',
      action: (material, collection, ids) =>
        `Nimmt „${material}“ aus der Sammlung „${collection}“ heraus (${ids}). ` +
        'Das Material selbst bleibt bestehen und wird nicht gelöscht.',
      apply: removeFromCollection,
      prepare: removeFromCollectionRequest,
      refuseInPreview: removalRefusal,
      done: (material, collection) => `„${material}“ ist nicht mehr in „${collection}“. Das Material selbst besteht weiter.`,
      context: 'Das Material konnte nicht herausgenommen werden',
    }),
  });
}

interface ReferenceSpec {
  /** Capitalised, as it appears in "Zum … bitte bestätigen." */
  verb: string;
  action: (material: string, collection: string, ids: string) => string;
  apply: (collection: string, nodeId: string) => Promise<MutationOutcome>;
  /** The same call as `apply`, described instead of sent (E2). Only tools
   *  registered `preparable` need one. Async because a removal has to resolve
   *  the reference id first, and that lookup can honestly come up empty. */
  prepare?: (collection: string, nodeId: string) => PrepareOutcome | Promise<PrepareOutcome>;
  done: (material: string, collection: string) => string;
  context: string;
  /**
   * What the confirmation would refuse anyway, found out BEFORE the preview, so
   * no key is issued for an act that cannot happen. Resolves to the refusal
   * text, or null to go on.
   */
  refuseInPreview?: (collection: string, nodeId: string) => Promise<string | null>;
}

/**
 * Adding and removing a reference are the same shape: read both ends so the
 * preview can name them, confirm, apply. Kept as one function so the two can
 * never drift into saying different things about what a reference is.
 */
async function referenceHandler(params: Record<string, unknown>, spec: ReferenceSpec) {
  try {
    const route = requireWriteRoute();
    const collectionId = String(params['collectionId'] ?? '');
    const nodeId = String(params['nodeId'] ?? '');

    const [collection, material] = await Promise.all([
      getNodeMetadata(collectionId),
      getNodeMetadata(nodeId),
    ]);
    if (!collection) return errorText('not_found', `Die Sammlung „${sanitizeText(collectionId)}“ wurde nicht gefunden oder ist nicht lesbar.`);
    if (!material) return errorText('not_found', `Das Material „${sanitizeText(nodeId)}“ wurde nicht gefunden oder ist nicht lesbar.`);

    const refused = await spec.refuseInPreview?.(collectionId, nodeId);
    if (refused) return errorText('rejected', refused);

    const collectionTitle = titleOf(collection.properties, collectionId);
    const materialTitle = titleOf(material.properties, nodeId);

    const cs = buildChangeSet(`${collectionId}/${nodeId}`, 'collection', {}, {}, {
      action: spec.action(materialTitle, collectionTitle, `${collectionId} / ${nodeId}`),
    });
    const refusal = gate(params, cs, `Zum ${spec.verb} bitte bestätigen.`);
    if (refusal) return refusal;

    if (route === 'prepare') {
      // Never fall through to the write: without a descriptor this call would
      // otherwise change data under the shared account, which is the one thing
      // the prepare route exists to avoid. Unreachable while only preparable
      // tools take this route — and cheap insurance if one is added past that.
      if (!spec.prepare) {
        return errorText('rejected', 'Dieser Vorgang lässt sich in dieser Betriebsart nicht vorbereiten. Es wurde nichts geändert.');
      }
      const prepared = await spec.prepare(collectionId, nodeId);
      // A refusal is a finding about the collection, not a failure of this
      // server — and it must not become a request anyway, since somebody else
      // would then send it with a real person's rights.
      if (prepared.status === 'refused') return errorText('rejected', prepared.detail);
      return preparedReply(prepared.request, spec.done(materialTitle, collectionTitle));
    }

    return reportMutation(
      await spec.apply(collectionId, nodeId),
      spec.done(materialTitle, collectionTitle),
      spec.context,
    );
  } catch (err) {
    return timeoutOrError(spec.context, err,
      `Ob die Änderung an der Sammlung „${sanitizeText(String(params['collectionId'] ?? ''))}“ gewirkt hat, ist offen`);
  }
}
