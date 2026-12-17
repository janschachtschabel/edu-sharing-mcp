/**
 * tools/curation/curation-decide.ts – accepting or declining a stored proposal.
 *
 * Split from `curation-suggestions.ts` because the two have different reasons to
 * change: that file stores opinions, this one changes records. This is the only
 * tool in the suggestion group that touches a node, and the whole write pipeline
 * (change set, confirmation, read-back) lives on this side of the line.
 *
 * The order is the design decision. Accepting is two upstream operations and
 * either can fail alone:
 *
 *   apply the value → read it back → only THEN mark the proposal accepted
 *
 * A proposal marked ACCEPTED over a record that never received the value reads,
 * to the next curator, as work already done. The reverse failure — value
 * written, proposal still open — costs one repeated decision and states nothing
 * untrue. So a write that did not verify produces no ACCEPTED, ever.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { requireWrite } from '../../services/write/credential-gate.js';
import { buildChangeSet } from '../../services/write/change-set.js';
import { updateNodeMetadata, readWriteBaseline } from '../../services/write/nodes.js';
import { verifyWrite } from '../../services/write/verify.js';
import { validateField } from '../../services/write/fields.js';
import { activeTextProperty, isCollectionTextProperty, withVisibleText } from '../../services/write/collection-text.js';
import { listSuggestions, setSuggestionStatus } from '../../services/write/suggestions.js';
import { getNodeMetadata } from '../../repo/repo-node.js';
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
  plainText,
  prependText,
  recordTitle,
  fieldLabel,
  timeoutOrError,
} from './curation-shared.js';
import { confirmTokenSchema } from './curation-fields.js';
import { toolText } from '../tool-text.js';

export function registerCurationDecisionTool(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'decide_suggestion',
    title: toolText('decide_suggestion.title'),
    description:
      toolText('decide_suggestion.description'),
    inputSchema: {
      nodeId: z.string().describe(toolText('decide_suggestion.param.nodeId')),
      suggestionId: z.string().describe(toolText('decide_suggestion.param.suggestionId')),
      decision: z.enum(['accept', 'decline']).describe(toolText('decide_suggestion.param.decision')),
      confirmToken: confirmTokenSchema(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    handler: async (params: Record<string, unknown>) => {
      try {
        requireWrite();
        return await handleDecide(params);
      } catch (err) {
        return timeoutOrError('Über den Vorschlag konnte nicht entschieden werden', err,
          `Ob der Wert in „${sanitizeText(String(params['nodeId'] ?? ''))}“ geschrieben und der Vorschlag vermerkt wurde, ist offen`);
      }
    },
  });
}

async function handleDecide(params: Record<string, unknown>) {
  const nodeId = String(params['nodeId'] ?? '');
  const suggestionId = String(params['suggestionId'] ?? '');
  const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';

  const found = (await listSuggestions(nodeId)).find(s => s.id === suggestionId);
  if (!found) {
    return errorText('not_found',
      `Zu diesem Datensatz gibt es keinen Vorschlag mit der ID „${sanitizeText(suggestionId)}“. ` +
        'Die gültigen IDs liefert list_suggestions.',
    );
  }

  const node = await getNodeMetadata(nodeId);
  if (!node) return errorText('not_found', `Der Datensatz „${sanitizeText(nodeId)}“ wurde nicht gefunden oder ist nicht lesbar.`);
  const before = node.properties ?? {};
  const label = fieldLabel(found.propertyId);
  const title = recordTitle(before);
  // Everything about a stored proposal is foreign text, its id included. The
  // raw `found.id` still goes upstream; only what a person reads is flattened.
  const id = sanitizeText(found.id);

  if (params['decision'] === 'decline') {
    const cs = buildChangeSet(nodeId, 'content', before, {}, {
      action: `Lehnt den Vorschlag ${id} für „${label}“ ab. ` +
        `Am Datensatz „${title}“ (${nodeId}) ändert sich dadurch nichts.`,
    });
    if (!token) return previewReply(cs, 'Zum Ablehnen bitte bestätigen.');
    const refusal = confirmOrExplain(token, cs);
    if (refusal) return refusal;

    const failure = await setSuggestionStatus(nodeId, found.id, 'DECLINED');
    if (failure) return writeFailedText(`Die Ablehnung konnte nicht vermerkt werden: ${failure}`, failure);
    return plainText(`Vorschlag ${id} abgelehnt. Der Datensatz ist unverändert.`);
  }

  // A suggestion can come from anywhere, including another system, so its
  // property is not necessarily one we may write. Refused before the change set,
  // so nothing is half-done — and declining stays available, or the proposal
  // would be stuck on the list forever.
  //
  // The two ids of the collection text are one field: whichever a proposal
  // names, the value goes where the repository keeps the text today.
  let property = found.propertyId;
  if (isCollectionTextProperty(property)) {
    const active = await activeTextProperty();
    if (!active) {
      return errorText('rejected',
        'Dieses Repository führt keinen Sammlungstext, der sich hier schreiben ließe. ' +
          'Mit decision="decline" lässt sich der Vorschlag ablehnen.');
    }
    property = active;
  }
  const checked = validateField(property, found.value);
  if (!checked.ok) {
    return errorText('rejected',
      `${checked.reason} Der Vorschlag wurde deshalb NICHT übernommen. ` +
        'Mit decision="decline" lässt er sich ablehnen.',
    );
  }

  // Two nodes, deliberately. The VALUE belongs on the record, so it follows the
  // write target; the PROPOSAL is filed on the node it was found on
  // (`listSuggestions(nodeId)` above), so its status stays there. Marking it
  // accepted on a node that never carried it would lose the proposal.
  //
  // The comparison state follows the VALUE, not the proposal: diffing against an
  // overridden reference would find the wanted value already present, skip the
  // write, and mark the proposal accepted over a record that never received it.
  const baseline = await readWriteBaseline(node, nodeId);
  if (!baseline.ok) return errorText('upstream_error', baseline.reason);
  const { target } = baseline;
  let writeBefore = baseline.before;
  if (isCollectionTextProperty(found.propertyId)) {
    // The text a person sees today, which may sit in the other store.
    const visible = await withVisibleText(target.targetId, writeBefore, property);
    if (!visible.ok) {
      return errorText('upstream_error',
        `Der bisherige Sammlungstext ließ sich nicht lesen (${visible.unread}). Der Vorschlag bleibt offen — ` +
          'ohne den heutigen Stand wäre die Vorschau eine Aussage über einen Text, den niemand gesehen hat.');
    }
    writeBefore = visible.before;
  }
  // Title and id in one sentence have to belong to the SAME node. `title` above
  // is the requested node's, which is the right one for the decline path — here
  // the id is the target's, so the title has to come from the target too, or a
  // person confirms a sentence naming a title that record does not carry.
  const targetTitle = recordTitle(writeBefore);
  const cs = buildChangeSet(target.targetId, 'content', writeBefore, { [property]: checked.values }, {
    action: `Nimmt den Vorschlag ${id} für „${label}“ an: der Wert wird in „${targetTitle}“ (${target.targetId}) ` +
      'geschrieben und der Vorschlag anschließend als angenommen vermerkt.',
    ...(target.redirected ? { redirectedFrom: target.requestedId } : {}),
  });
  if (!token) return previewReply(cs, 'Zum Annehmen bitte bestätigen.');
  const refusal = confirmOrExplain(token, cs);
  if (refusal) return refusal;

  if (cs.changes.length === 0) {
    const failure = await setSuggestionStatus(nodeId, found.id, 'ACCEPTED');
    if (failure) {
      return writeFailedText(
        `Der Wert stand bereits im Datensatz, der Vorschlag konnte aber nicht als angenommen vermerkt werden: ${failure}`,
        failure,
      );
    }
    return plainText(`Der Wert stand bereits so im Datensatz. Vorschlag ${id} ist jetzt als angenommen vermerkt.`);
  }

  const { statuses } = await updateNodeMetadata(cs.nodeId, desiredFromChangeSet(cs), { commit: false });
  let verified;
  try {
    verified = await verifyWrite(cs);
  } catch (err) {
    // Unknown outcome. Marking the proposal accepted here would turn "we do not
    // know" into "it is done".
    return prependText(unverifiedReply(err), `Vorschlag ${id} bleibt offen.`);
  }

  const report = reportOutcome(cs, statuses, verified);
  if (!verified.allStored) {
    return prependText(
      report,
      `Vorschlag ${id} bleibt offen — er wurde NICHT als angenommen markiert, ` +
        'weil der Wert nicht im Datensatz angekommen ist.',
    );
  }

  const failure = await setSuggestionStatus(nodeId, found.id, 'ACCEPTED');
  if (failure) {
    return prependText(
      report,
      `Der Wert wurde übernommen, der Vorschlag konnte aber nicht als angenommen markiert werden ` +
        `(${failure}) — er steht weiterhin offen.`,
    );
  }
  return prependText(report, `Vorschlag ${id} angenommen.`);
}
