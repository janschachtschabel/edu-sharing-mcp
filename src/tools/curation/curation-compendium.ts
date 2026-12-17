/**
 * tools/curation/curation-compendium.ts – writing a collection's editorial prose.
 *
 * The text lives in up to two stores (`readCollectionText` in
 * `services/compendium.ts` is the reader that knows both): the repository's
 * CONTENT store (`PUT …/property/content`) where the instance has it, and the
 * ordinary property, which is not in the metadata set — `PUT …/metadata`
 * answers 200 for it and stores nothing, so the property endpoint is the only
 * route that works there. `updateNodeMetadata` routes each by the field
 * allow-list; this tool adds the conversation, not a second write path.
 *
 * A write goes to the store the reader prefers and leaves the other alone. A
 * removal clears BOTH: the content endpoint answers "no text" with an empty 200,
 * so clearing only the preferred store would let the older text reappear and
 * report success.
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
  setPropertyContent,
  type WriteTarget,
} from '../../services/write/nodes.js';
import { verifyWrite } from '../../services/write/verify.js';
import { validateField } from '../../services/write/fields.js';
import { getNodeMetadata, readNodeMetadata } from '../../repo/repo-node.js';
import { readPropertyContent } from '../../repo/repo-node-text.js';
import { activeTextProperty, withVisibleText } from '../../services/write/collection-text.js';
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
  writeFailedText,
  rejectionReply,
  timeoutOrError,
} from './curation-shared.js';
import { toolText } from '../tool-text.js';
import { collectionTextContentWriteProperty, collectionTextWriteProperty } from '../../profile/profile.js';

/** The ordinary collection running-text property this instance lets be written, if any. */
const LEGACY = collectionTextWriteProperty();
/** The content property this instance lets be written, if any (usable only where the repository has the endpoint). */
const CONTENT = collectionTextContentWriteProperty();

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

        const nodeId = String(params['nodeId'] ?? '');
        const remove = params['remove'] === true;
        const text = typeof params['text'] === 'string' ? params['text'] : undefined;
        if (!remove && text === undefined) {
          return errorText('invalid_input', 'Bitte entweder einen Text angeben oder mit remove=true den vorhandenen entfernen.');
        }

        const property = await activeTextProperty();
        if (!property) {
          return errorText('rejected', 'Dieses Repository führt keinen Sammlungstext, der sich hier schreiben ließe.');
        }

        const node = await getNodeMetadata(nodeId);
        if (!node) {
          return errorText('not_found', `Die Sammlung „${sanitizeText(nodeId)}“ wurde nicht gefunden oder ist nicht lesbar.`);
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
        if (!baseline.ok) return errorText('upstream_error', baseline.reason);
        const { target, before } = baseline;
        const title = sanitizeText(before['cm:title']?.[0] ?? before['cclom:title']?.[0] ?? nodeId);

        if (remove) return await handleRemoval(target, title, before, params, property);

        const validated = validateField(property, text as string);
        if (!validated.ok) return rejectionReply([validated.reason]);

        // The text a person sees today, whichever store holds it: the preview
        // shows it and the confirm key binds to it. Diffing against the store
        // the write goes to alone would call a legacy-only text "empty".
        const visible = await withVisibleText(target.targetId, before, property);
        if (!visible.ok) {
          return errorText('upstream_error',
            `Der bisherige Kompendialtext von „${title}“ ließ sich nicht lesen (${visible.unread}). ` +
              'Ohne ihn wäre die Vorschau eine Aussage über einen Stand, den niemand gesehen hat — es wurde nichts geändert.');
        }
        const shown = visible.before;

        const cs = buildChangeSet(target.targetId, 'compendium', shown, { [property]: validated.values }, {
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

/** How a store reads in a sentence a person confirms or acts on. */
const CONTENT_PLACE = `dem Textspeicher des Repositorys (${CONTENT})`;
const LEGACY_PLACE = `der Eigenschaft ${LEGACY}`;

/** The content store's text, or the status that kept it from being read (0: no answer). */
async function readContent(nodeId: string): Promise<{ text: string } | { status: number }> {
  try {
    const read = await readPropertyContent(nodeId, CONTENT!);
    return read.text === undefined ? { status: read.status } : { text: read.text };
  } catch {
    return { status: 0 };
  }
}

/**
 * Removal is a separate path because it cannot be expressed as a field change:
 * the change set carries values, and what clears the property is their absence.
 * The intent therefore travels as an `action`, which is also what the
 * confirmation token binds to — and it names every store the removal clears.
 *
 * Both stores are cleared where both hold a text (see the file header), and
 * both are read back: a partial result is reported as such, naming what remains.
 *
 * @param property the store a write would go to; the content store is in play
 *   only when it is that one (the repository has the endpoint).
 */
async function handleRemoval(
  target: WriteTarget,
  title: string,
  before: Record<string, string[]>,
  params: Record<string, unknown>,
  property: string,
) {
  // Which stores hold a text now. The content store is read directly (the
  // reader answers with the winning text only); the ordinary property comes from
  // the record that was read.
  let clearContent = false;
  if (property === CONTENT) {
    const read = await readContent(target.targetId);
    if ('status' in read) {
      return errorText('upstream_error',
        `Der Kompendialtext von „${title}“ ließ sich nicht lesen (HTTP ${read.status || 'keine Antwort'}). ` +
          'Ohne ihn lässt sich nicht sagen, was entfernt würde — es wurde nichts geändert.');
    }
    clearContent = read.text.trim().length > 0;
  }
  const clearLegacy = LEGACY !== undefined && (before[LEGACY]?.length ?? 0) > 0;
  if (!clearContent && !clearLegacy) {
    return errorText('nothing_to_do', `Die Sammlung „${title}“ hat keinen Kompendialtext, der entfernt werden könnte.`);
  }

  const places = [...(clearContent ? [CONTENT_PLACE] : []), ...(clearLegacy ? [LEGACY_PLACE] : [])];
  // The id in the sentence is the one that will be changed, not the one that was
  // typed — the redirection line above it names both.
  const cs = buildChangeSet(target.targetId, 'compendium', before, {}, {
    action: `Entfernt den Kompendialtext von „${title}“ (${target.targetId}) aus ${places.join(' und aus ')}. `
      + 'Die Sammlung selbst bleibt mit allen Inhalten bestehen.',
    ...(target.redirected ? { redirectedFrom: target.requestedId } : {}),
  });

  const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
  if (!token) return previewReply(cs, 'Zum Entfernen bitte bestätigen.');

  const refusal = confirmOrExplain(token, cs);
  if (refusal) return refusal;

  if (clearContent) {
    const failure = await setPropertyContent(cs.nodeId, CONTENT!, '');
    if (failure) {
      return writeFailedText(`Der Kompendialtext konnte nicht entfernt werden: ${failure.detail}`, failure.detail);
    }
  }
  if (clearLegacy) {
    const failure = await deleteProperty(cs.nodeId, LEGACY!);
    if (failure) {
      return errorText('write_unverified',
        (clearContent ? 'Der Textspeicher des Repositorys ist geleert, ' : '') +
          `die Eigenschaft ${LEGACY} ließ sich aber nicht entfernen (${failure}) — ` +
          'ihr älterer Text erscheint weiterhin als Kompendialtext. Bitte die Rechte an dieser Sammlung prüfen.',
      );
    }
  }

  // Read back every store that was cleared. The status is read, not inferred
  // from a null node: `getNodeMetadata` folds every non-OK response into null,
  // and "we could not look" would otherwise be indistinguishable from "the
  // property is gone" — and reported as success.
  const cleared: string[] = [];
  const remaining: string[] = [];
  if (clearContent) {
    const now = await readContent(cs.nodeId);
    if ('status' in now) return unverifiedRemoval(now.status);
    (now.text.trim().length > 0 ? remaining : cleared).push(CONTENT_PLACE);
  }
  if (clearLegacy) {
    const { node: after, status } = await readNodeMetadata(cs.nodeId);
    if (!after) return unverifiedRemoval(status);
    (after.properties?.[LEGACY!]?.length ? remaining : cleared).push(LEGACY_PLACE);
  }
  if (remaining.length > 0) {
    return errorText('write_unverified',
      `Das Entfernen wurde mit Erfolg beantwortet, ein Text steht aber weiterhin in ${remaining.join(' und in ')}. ` +
        (cleared.length > 0 ? `Aus ${cleared.join(' und aus ')} ist er entfernt. ` : '') +
        'Der Kompendialtext wurde also NICHT vollständig entfernt — bitte die Rechte an dieser Sammlung prüfen.',
    );
  }
  return { content: [{ type: 'text' as const, text: `Kompendialtext von „${title}“ entfernt.` }] };
}

/** The reply for a removal whose read-back could not run: open, never "removed". */
function unverifiedRemoval(status: number) {
  return errorText('write_unverified',
    `Das Entfernen wurde abgeschickt, ließ sich danach aber nicht überprüfen ` +
      `(HTTP ${status || 'keine verwertbare Antwort'}). Ob der Kompendialtext weg ist, ist damit offen — ` +
      'bitte die Sammlung direkt ansehen.',
    { outcomeOpen: true },
  );
}
