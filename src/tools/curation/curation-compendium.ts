/**
 * tools/curation/curation-compendium.ts – writing a collection's editorial prose.
 *
 * `ccm:oeh_collection_compendium_text` is not in the metadata set. Measured:
 * `PUT …/metadata` answers 200 for it and stores nothing. The property endpoint
 * is the only route that works, and `updateNodeMetadata` already routes it
 * there via the field allow-list — so this tool adds the conversation, not a
 * second write path.
 *
 * Removing the text is its own parameter rather than "pass an empty string":
 * an empty string is a value, `null` is the absence of one, and only the second
 * actually clears the property.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { requireWrite } from '../../services/write/credential-gate.js';
import { buildChangeSet } from '../../services/write/change-set.js';
import {
  updateNodeMetadata,
  deleteProperty,
  readWriteBaseline,
  type WriteTarget,
} from '../../services/write/nodes.js';
import { verifyWrite } from '../../services/write/verify.js';
import { validateField } from '../../services/write/fields.js';
import { getNodeMetadata, readNodeMetadata } from '../../repo/repo-node.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import {
  registerCurationTool,
  type WriteAuthChallenge,
  previewReply,
  confirmOrExplain,
  reportOutcome,
  unverifiedReply,
  desiredFromChangeSet,
  errorText,
  timeoutOrError,
} from './curation-shared.js';
import { toolText } from '../tool-text.js';
import { collectionTextWriteProperty } from '../../profile/profile.js';

/** The collection running-text property this instance lets be written, if any. */
const PROPERTY = collectionTextWriteProperty();

export function registerCurationCompendiumTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'update_collection_text',
    title: toolText('update_collection_text.title'),
    description:
      toolText('update_collection_text.description'),
    inputSchema: {
      nodeId: z.string().describe(toolText('update_collection_text.param.nodeId')),
      text: z.string().optional().describe(toolText('update_collection_text.param.text')),
      remove: z.boolean().optional().describe(toolText('update_collection_text.param.remove')),
      confirmToken: z.string().optional()
        .describe(toolText('update_collection_text.param.confirmToken')),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    handler: async (params: Record<string, unknown>) => {
      try {
        requireWrite();
        if (!PROPERTY) {
          return errorText('Dieses Repository führt keinen Sammlungstext, der sich hier schreiben ließe.');
        }

        const nodeId = String(params['nodeId'] ?? '');
        const remove = params['remove'] === true;
        const text = typeof params['text'] === 'string' ? params['text'] : undefined;
        if (!remove && text === undefined) {
          return errorText('Bitte entweder einen Text angeben oder mit remove=true den vorhandenen entfernen.');
        }

        const node = await getNodeMetadata(nodeId);
        if (!node) {
          return errorText(`Die Sammlung „${sanitizeText(nodeId)}“ wurde nicht gefunden oder ist nicht lesbar.`);
        }
        // A collection can itself be filed into another collection, so the id
        // reaching this tool can be a reference like any other. When it is not —
        // the ordinary case — this resolves to the id as given and reads nothing
        // extra, which is why it is applied rather than reasoned about.
        //
        // `before` must come from the node that will be WRITTEN: an overridden
        // reference shows its own text, and diffing against that would compare
        // one record while changing another.
        const baseline = await readWriteBaseline(node, nodeId);
        if (!baseline.ok) return errorText(baseline.reason);
        const { target, before } = baseline;
        const title = sanitizeText(before['cm:title']?.[0] ?? before['cclom:title']?.[0] ?? nodeId);

        if (remove) return await handleRemoval(target, title, before, params, PROPERTY);

        const validated = validateField(PROPERTY, text as string);
        if (!validated.ok) return errorText(validated.reason);

        const cs = buildChangeSet(target.targetId, 'compendium', before, { [PROPERTY]: validated.values }, {
          ...(target.redirected ? { redirectedFrom: target.requestedId } : {}),
        });
        const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
        if (!token) return previewReply(cs, 'Zum Übernehmen bitte bestätigen.');

        const refusal = confirmOrExplain(token, cs);
        if (refusal) return refusal;

        const { statuses } = await updateNodeMetadata(cs.nodeId, desiredFromChangeSet(cs), { commit: false });
        try {
          return reportOutcome(cs, statuses, await verifyWrite(cs));
        } catch (err) {
          return unverifiedReply(err);
        }
      } catch (err) {
        return timeoutOrError('Der Kompendialtext konnte nicht bearbeitet werden', err,
          `Ob der Text an „${sanitizeText(String(params['nodeId'] ?? ''))}“ gespeichert wurde, ist offen`);
      }
    },
  });
}

/**
 * Removal is a separate path because it cannot be expressed as a field change:
 * the change set carries values, and what clears the property is their absence.
 * The intent therefore travels as an `action`, which is also what the
 * confirmation token binds to.
 */
async function handleRemoval(
  target: WriteTarget,
  title: string,
  before: Record<string, string[]>,
  params: Record<string, unknown>,
  property: string,
) {
  if (!before[property]?.length) {
    return errorText(`Die Sammlung „${title}“ hat keinen Kompendialtext, der entfernt werden könnte.`);
  }

  // The id in the sentence is the one that will be changed, not the one that was
  // typed — the redirection line above it names both.
  const cs = buildChangeSet(target.targetId, 'compendium', before, {}, {
    action: `Entfernt den Kompendialtext von „${title}“ (${target.targetId}). `
      + 'Die Sammlung selbst bleibt mit allen Inhalten bestehen.',
    ...(target.redirected ? { redirectedFrom: target.requestedId } : {}),
  });

  const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
  if (!token) return previewReply(cs, 'Zum Entfernen bitte bestätigen.');

  const refusal = confirmOrExplain(token, cs);
  if (refusal) return refusal;

  const failure = await deleteProperty(cs.nodeId, property);
  if (failure) return errorText(`Der Kompendialtext konnte nicht entfernt werden: ${failure}`);

  // The status is read, not inferred from a null node: `getNodeMetadata` folds
  // every non-OK response into null, and "we could not look" would otherwise be
  // indistinguishable from "the property is gone" — and reported as success.
  const { node: after, status } = await readNodeMetadata(cs.nodeId);
  if (!after) {
    return errorText(
      `Das Entfernen wurde abgeschickt, ließ sich danach aber nicht überprüfen ` +
        `(HTTP ${status || 'keine verwertbare Antwort'}). Ob der Kompendialtext weg ist, ist damit offen — ` +
        'bitte die Sammlung direkt ansehen.',
    );
  }
  if (after.properties?.[property]?.length) {
    return errorText(
      'Das Entfernen wurde mit Erfolg beantwortet, der Text steht aber weiterhin im Datensatz. ' +
        'Er wurde also NICHT entfernt — bitte die Rechte an dieser Sammlung prüfen.',
    );
  }
  return { content: [{ type: 'text' as const, text: `Kompendialtext von „${title}“ entfernt.` }] };
}
