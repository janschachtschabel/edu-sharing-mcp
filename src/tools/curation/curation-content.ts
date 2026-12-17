/**
 * tools/curation/curation-content.ts – changing an existing WLO record.
 *
 * The first tool in this server that does not only read. Its shape is the
 * pattern every later mutation follows:
 *
 *   call without confirmToken  → read the record, show the diff, hand out a key,
 *                                write NOTHING
 *   call with the matching key → write, read back, report per field what landed
 *
 * The refusal in anonymous mode is repeated here even though the tool is not
 * registered in that mode: a host may serve a tool list cached from a session
 * that had an identity, and the call would then arrive anyway.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { requireWrite, writeMode } from '../../services/write/credential-gate.js';
import { buildChangeSet } from '../../services/write/change-set.js';
import { updateNodeMetadata, readWriteBaseline } from '../../services/write/nodes.js';
import { checkReviewReceiver, createContentNode, resolveCreateParent, submitForReview } from '../../services/write/nodes-lifecycle.js';
import { REVIEW_RECEIVER } from '../../repo/repo-config.js';
import { resolveContentSource, resolveFileUpload, describeUpload } from '../../services/write/content-source.js';
import { contentStateOf, uploadContent, type UploadOutcome } from '../../services/write/content-upload.js';
import type { ToolResult } from '../../apps/register.js';
import { findByTitle } from '../../services/write/duplicates.js';
import { INBOX_ID } from '../../repo/repo-config.js';
import { verifyWrite } from '../../services/write/verify.js';
import { getNodeMetadata } from '../../repo/repo-node.js';
import { isCollectionNode } from '../../nodes/node-kind.js';
import { titleOn } from '../../services/write/collection-fields.js';
import { flattenText, sanitizeText } from '../../text/text-sanitize.js';
import {
  registerCurationTool,
  type WriteAuthChallenge,
  collectDesired,
  rejectionReply,
  previewReply,
  confirmOrExplain,
  reportOutcome,
  unverifiedReply,
  desiredFromChangeSet,
  errorText,
  writeFailedText,
  prependText,
  recordTitle,
  isUpstreamTimeout,
  timeoutOrError,
  candidatesField,
} from './curation-shared.js';
import { ADD_FIELDS, CONTENT_FIELDS, UNWRITABLE_PARAMS, unknownKeysReason, addSchema, fieldSchema, confirmTokenSchema } from './curation-fields.js';
import { dimensionLabel, hideParams } from '../profile-params.js';
import { writeProperty, type Dimension } from '../../profile/profile.js';
import { toolText } from '../tool-text.js';

const updateSchema = () => ({
  nodeId: z.string().describe(toolText('update_content.param.nodeId')),
  ...fieldSchema(),
  ...addSchema(),
  // The same file surface as the create tool. Optional here and independent of
  // the metadata fields: a call may change only metadata, only the file, or both.
  content: z.string().optional()
    .describe(toolText('update_content.param.content')),
  contentFormat: z.enum(['markdown', 'text']).optional()
    .describe(toolText('update_content.param.contentFormat')),
  fileBase64: z.string().optional()
    .describe(toolText('update_content.param.fileBase64')),
  confirmToken: confirmTokenSchema(),
  commit: z.boolean().optional().default(false)
    .describe(toolText('update_content.param.commit')),
  // Bounded like every other free text that reaches the repository: this one
  // lands in a permanent version-history entry, and an unbounded string out of a
  // conversation should not get there unchecked (mirrors MAX_LENGTH in fields.ts).
  versionComment: z.string().max(1000).optional()
    .describe(toolText('update_content.param.versionComment')),
});

const createSchema = () => ({
  ...fieldSchema(),
  title: z.string().describe(toolText('create_content.param.title')),
  // Exactly one source. Optional in the schema and checked in the handler,
  // because "exactly one of three" is a relationship between fields, and a
  // model reads one clear sentence better than three optional flags.
  url: z.string().optional()
    .describe(toolText('create_content.param.url')),
  content: z.string().optional()
    .describe(toolText('create_content.param.content')),
  contentFormat: z.enum(['markdown', 'text']).optional()
    .describe(toolText('create_content.param.contentFormat')),
  fileBase64: z.string().optional()
    .describe(toolText('create_content.param.fileBase64')),
  confirmToken: confirmTokenSchema(),
});

const submitSchema = () => ({
  nodeId: z.string().describe(toolText('submit_content.param.nodeId')),
  // Travels to the editorial queue under the submitter's name, so it is bounded
  // here and shown in the preview below — see the action string.
  comment: z.string().max(1000).optional().describe(toolText('submit_content.param.comment')),
  confirmToken: confirmTokenSchema(),
});

/**
 * What became of the file, as one sentence for both tools.
 *
 * Worded about the FILE, not about the surrounding act, because the same
 * sentence has to be true beside "Angelegt: <id>" and after a metadata change —
 * "Der Datensatz wurde angelegt" would be a lie on the update path.
 *
 * Every outcome except `stored` is stated plainly, including the one edu-sharing
 * makes easy to miss: a `200` for an upload the record does not show. Someone
 * told "created" who finds an empty record learns the hard way; someone told the
 * record has no content yet can fix it.
 */
function uploadNote(upload: UploadOutcome | undefined): string {
  if (!upload) return '';
  switch (upload.status) {
    case 'stored':
      return ` — Datei hochgeladen (${upload.size} Bytes).`;
    case 'dropped':
      if (upload.holds !== undefined) {
        return ` — ACHTUNG: Die Datei wurde NICHT ersetzt. Das Hochladen wurde mit Erfolg beantwortet, `
          + `der Datensatz trägt aber weiterhin die bisherige Datei (${upload.holds} Bytes). Bitte die Rechte `
          + 'prüfen und den Inhalt erneut hochladen.';
      }
      return ' — ACHTUNG: Der Datensatz trägt danach KEINEN Inhalt. Das Hochladen wurde mit Erfolg '
        + 'beantwortet, der Datensatz zeigt aber keine Datei. Bitte die Rechte prüfen und den Inhalt '
        + 'erneut hochladen.';
    case 'unverified':
      return ` — Das Hochladen wurde abgeschickt, ließ sich danach aber nicht überprüfen. Ob der Datensatz `
        + `den Inhalt trägt, ist offen. (${upload.detail})`;
    default:
      return ` — ACHTUNG: Das Hochladen der Datei ist fehlgeschlagen: ${upload.detail}`;
  }
}

/** The subject dimensions `update_content` names as editable — those the profile lets be written. */
function writableDimensionList(): string {
  const named: Dimension[] = ['license', 'discipline', 'educationalContext', 'learningResourceType'];
  return named.filter(name => writeProperty(name)).map(name => `, ${dimensionLabel(name)}`).join('');
}

export function registerCurationContentTools(server: McpServer, challenge: WriteAuthChallenge): void {
  registerCurationTool(server, challenge, {
    name: 'update_content',
    title: toolText('update_content.title'),
    description:
      toolText('update_content.description', { dimensions: writableDimensionList() }),
    ...hideParams(updateSchema(), UNWRITABLE_PARAMS),
    openInput: true,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    // Not `noauth`: this tool refuses a caller without an identity.
    handler: async (params: Record<string, unknown>) => {
      try {
        requireWrite();

        const nodeId = String(params['nodeId'] ?? '');
        const unknown = unknownKeysReason(params, Object.keys(updateSchema()));
        if (unknown) return errorText('invalid_input', unknown);
        const collected = collectDesired(params, CONTENT_FIELDS, ADD_FIELDS);
        if (!collected.ok) return rejectionReply(collected.reasons, candidatesField(collected.candidates));
        const carriesFile = typeof params['content'] === 'string' || typeof params['fileBase64'] === 'string';
        // A file alone IS a change. Without this the tool would refuse "just
        // replace the content", which is the main reason the file path exists
        // on an existing record at all.
        if (Object.keys(collected.desired).length === 0 && !carriesFile) {
          return errorText('invalid_input', 'Es wurde kein zu änderndes Feld angegeben.');
        }

        const node = await getNodeMetadata(nodeId);
        if (!node) {
          // The id is echoed back sanitized: it came from the caller, and this
          // text goes to the model.
          return errorText('not_found', `Der Datensatz „${sanitizeText(nodeId)}“ wurde nicht gefunden oder ist nicht lesbar.`);
        }

        // A collection listing hands out REFERENCE ids, so this is the ordinary
        // case. Resolved BEFORE anything is derived from the record, because
        // from here on every read of "what is stored" has to mean the node that
        // will be written — the reference's own view diverges once it has been
        // written to directly (F2).
        const baseline = await readWriteBaseline(node, nodeId);
        if (!baseline.ok) return errorText('upstream_error', baseline.reason);
        const { target, before, node: targetNode } = baseline;

        const commit = params['commit'] === true;
        const versionComment = typeof params['versionComment'] === 'string' ? params['versionComment'] : undefined;

        // The file name is derived from a title, and on an update the caller may
        // not be changing one — so the record's STORED title is what names it.
        const resolved = resolveFileUpload(
          collected.desired['cclom:title']?.[0] ?? recordTitle(before) ?? nodeId,
          {
            content: typeof params['content'] === 'string' ? params['content'] : undefined,
            contentFormat: typeof params['contentFormat'] === 'string' ? params['contentFormat'] : undefined,
            fileBase64: typeof params['fileBase64'] === 'string' ? params['fileBase64'] : undefined,
          },
        );
        if (!resolved.ok) return errorText('invalid_input', resolved.reason);
        const file = resolved.file;

        // Both extras belong in the change set, and for the same reason: the
        // token is bound to it, so anything the call will additionally DO must
        // be visible in the preview. A commit adds a permanent version entry; a
        // file replaces what the record currently carries.
        const extras = [
          file
            ? `Ersetzt den Inhalt des Datensatzes — die bisherige Fassung bleibt in der `
              + `Versionshistorie. ${describeUpload(file)}`
            : '',
          commit
            // Flattened at the composition site like every other foreign part of
            // an action, so the sentence it becomes is safe on its own terms
            // rather than relying on the renderer.
            ? `Legt beim Übernehmen eine neue Version an${
              versionComment ? ` mit dem Kommentar „${flattenText(versionComment)}“` : ''}.`
            : '',
        ].filter(Boolean);

        // The token binds to the change set, so the target is fixed before it is
        // built: deciding later would move the write to a record the preview
        // never named.
        const cs = buildChangeSet(target.targetId, 'content', before, collected.desired, {
          added: collected.added,
          // Names the record that is written by the title of its own kind.
          subject: { collection: isCollectionNode(targetNode), title: titleOn(targetNode, before) },
          ...(extras.length ? { action: extras.join(' ') } : {}),
          ...(target.redirected ? { redirectedFrom: target.requestedId } : {}),
        });

        const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
        if (!token) {
          return previewReply(cs, 'Zum Übernehmen bitte bestätigen.', collected.notes);
        }

        const refusal = confirmOrExplain(token, cs);
        if (refusal) return refusal;

        const { statuses } = await updateNodeMetadata(cs.nodeId, desiredFromChangeSet(cs), {
          commit,
          versionComment,
        });

        // After the metadata, so a record whose content replacement fails still
        // carries the fields that were meant to describe it. The two are
        // separate repository operations and either can fail alone, so both are
        // reported rather than merged into one verdict.
        //
        // Aimed at the same node for the same reason, though the repository
        // would reach the original either way: bytes are not copied per
        // reference (measured, F4). Sending it somewhere else than the metadata
        // would make one call obey the confirmed preview and the other not.
        const upload = file ? await uploadContent(cs.nodeId, file, contentStateOf(targetNode)) : undefined;
        const note = uploadNote(upload).replace(/^ — /, '');
        // An upload that did not land is a failure of THIS call, whatever the
        // metadata did — a warning line above an otherwise successful answer
        // reads as success to every client that checks `isError`.
        const uploadFailed = upload !== undefined && upload.status !== 'stored';
        // A file-only call has no fields to report on: "Es gab nichts zu
        // ändern" under a replaced file contradicts the line above it.
        if (upload && cs.changes.length === 0) {
          return uploadFailed ? uploadError(upload, note) : { content: [{ type: 'text' as const, text: note }] };
        }

        let report;
        try {
          report = reportOutcome(cs, statuses, await verifyWrite(cs));
        } catch (err) {
          report = unverifiedReply(err);
        }
        if (!note) return report;
        const combined = prependText(report, note);
        if (!uploadFailed) return combined;
        // The upload decides the code: it is the part that did not land, and
        // the metadata outcome stays readable in the text below it.
        return { ...uploadError(upload, note), content: combined.content };
      } catch (err) {
        return timeoutOrError('Der Datensatz konnte nicht bearbeitet werden', err,
          `Ob die Änderung an „${sanitizeText(String(params['nodeId'] ?? ''))}“ gespeichert wurde, ist offen`);
      }
    },
  });

  registerCurationTool(server, challenge, {
    name: 'create_content',
    title: toolText('create_content.title'),
    description:
      toolText('create_content.description'),
    ...hideParams(createSchema(), UNWRITABLE_PARAMS),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    handler: async (params: Record<string, unknown>) => {
      try {
        requireWrite();

        const collected = collectDesired(params, CONTENT_FIELDS);
        if (!collected.ok) return rejectionReply(collected.reasons, candidatesField(collected.candidates));
        const title = collected.desired['cclom:title']?.[0];
        if (!title) return errorText('invalid_input', 'Zum Anlegen wird mindestens ein Titel benötigt.', { field: 'title' });

        const resolved = resolveContentSource({
          title,
          url: collected.desired['ccm:wwwurl']?.[0],
          content: typeof params['content'] === 'string' ? params['content'] : undefined,
          contentFormat: typeof params['contentFormat'] === 'string' ? params['contentFormat'] : undefined,
          fileBase64: typeof params['fileBase64'] === 'string' ? params['fileBase64'] : undefined,
        });
        if (!resolved.ok) return errorText('invalid_input', resolved.reason);
        const source = resolved.source;
        const file = source.kind === 'file' ? source.file : undefined;

        // A record that does not exist yet has no id, so the change set is
        // anchored on what identifies the intended record — the URL when there
        // is one, otherwise the title.
        //
        // The upload description goes in the ACTION, which means it is in the
        // preview AND in the token's fingerprint. That is the rule the whole
        // two-step exists for: bytes are payload, and an approval for "create a
        // record" must not additionally authorise a file nobody saw.
        const cs = buildChangeSet(source.kind === 'url' ? source.url : title, 'content', {}, collected.desired, {
          action: file
            ? `Legt einen neuen Datensatz an. ${describeUpload(file)}`
            : 'Legt einen neuen Datensatz an:',
        });

        const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
        if (!token) {
          // Only for the file path: a URL duplicate BLOCKS at execution and
          // needs no warning, while a same-title record is weaker evidence and
          // is the person's call — so it belongs in the preview, as a note
          // beside the change set rather than inside the fingerprint.
          const notes = [...collected.notes];
          if (file) {
            const twin = await findByTitle(title, resolveCreateParent(writeMode(), INBOX_ID));
            if (twin) {
              notes.push(
                `An diesem Ablageort gibt es bereits „${sanitizeText(twin.title)}" (${twin.nodeId}). ` +
                  'Möglicherweise eine Dublette — beim Bestätigen wird trotzdem ein zweiter Datensatz angelegt.',
              );
            }
          }
          return previewReply(cs, 'Zum Anlegen bitte bestätigen.', notes);
        }

        const refusal = confirmOrExplain(token, cs);
        if (refusal) return refusal;

        const result = await createContentNode(collected.desired, {
          mode: writeMode(),
          ...(file ? { file } : {}),
        });
        if (result.status === 'duplicate') {
          return errorText('rejected',
            `Es gibt bereits einen Datensatz für diese URL: „${sanitizeText(result.existing.title)}“ ` +
              `(${result.existing.nodeId}). Es wurde nichts angelegt — bitte diesen bearbeiten statt einen zweiten anzulegen.`,
            { reason: 'duplicate', existingNodeId: result.existing.nodeId },
          );
        }
        if (result.status === 'failed') {
          return writeFailedText(`Der Datensatz konnte nicht angelegt werden: ${result.detail}`, result.detail);
        }

        // The metadata step ran against the new node, so the read-back has to
        // compare against THAT id, not the URL the change set was anchored on.
        const stored = buildChangeSet(result.nodeId, 'content', {}, collected.desired);
        // The upload has its own read-back, so it gets its own line — and an
        // upload that did not land is stated as such next to the id, never
        // folded into a general success.
        const head = `Angelegt: ${result.nodeId}${uploadNote(result.upload)}`;
        try {
          const verified = await verifyWrite(stored);
          return prependText(reportOutcome(stored, result.statuses, verified), head);
        } catch (err) {
          return prependText(unverifiedReply(err), head);
        }
      } catch (err) {
        // Nothing upstream happens before the token is redeemed, so any abort
        // here interrupted a write that may well have completed.
        if (isUpstreamTimeout(err)) {
          return errorText('timeout',
            'Die Antwort des Repositories kam nicht rechtzeitig. Ob der Datensatz angelegt wurde, ist damit ' +
              'unklar — der Abbruch trifft die Antwort, nicht die Arbeit. Bitte den Aufruf erneut ausführen: ' +
              'Gibt es den Datensatz zu dieser URL bereits, wird er mit seiner ID genannt, statt einen zweiten anzulegen.',
            { outcomeOpen: true },
          );
        }
        return timeoutOrError('Der Datensatz konnte nicht angelegt werden', err, 'Ob der Datensatz angelegt wurde, ist offen');
      }
    },
  });

  registerCurationTool(server, challenge, {
    name: 'submit_content',
    title: toolText('submit_content.title'),
    description:
      toolText('submit_content.description'),
    inputSchema: submitSchema(),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
    handler: async (params: Record<string, unknown>) => {
      try {
        requireWrite();

        const nodeId = String(params['nodeId'] ?? '');
        const comment = typeof params['comment'] === 'string' ? params['comment'] : '';

        // Who receives the record is the repository's workflow configuration.
        // Without one, or with one the repository does not know, the workflow
        // call still answers 200 and the record lands in nobody's queue — so
        // both are refused before a preview offers the step.
        const receiverState = await checkReviewReceiver();
        if (receiverState === 'unset') {
          return errorText('rejected',
            'Für dieses Repository ist keine redaktionelle Prüfung eingerichtet: der Betreiber hat keinen ' +
              'Empfänger hinterlegt (REVIEW_RECEIVER). Der Datensatz wurde nicht eingereicht.',
          );
        }
        if (receiverState === 'missing') {
          return errorText('rejected',
            `Der eingerichtete Empfänger „${sanitizeText(REVIEW_RECEIVER)}“ existiert in diesem Repository nicht. ` +
              'Eine Einreichung würde dort niemand sehen, deshalb wurde nichts eingereicht.',
          );
        }

        const node = await getNodeMetadata(nodeId);
        if (!node) return errorText('not_found', `Der Datensatz „${sanitizeText(nodeId)}“ wurde nicht gefunden oder ist nicht lesbar.`);

        // The note and the receiver are IN the action, which means they are in
        // the preview and in the token's fingerprint. Without that, an approval for "submit this
        // record" would carry whatever note arrived with the confirming call —
        // unseen, and attributed to the person who approved something else.
        // Flattened rather than capped: it is exactly the text they must read.
        const cs = buildChangeSet(nodeId, 'content', node.properties ?? {}, {}, {
          action: `Reicht „${recordTitle(node.properties)}“ (${nodeId}) zur redaktionellen Prüfung ein (Empfänger: ${REVIEW_RECEIVER}).`
            + (comment ? ` Notiz an die Redaktion: „${flattenText(comment)}“` : ''),
        });

        const token = typeof params['confirmToken'] === 'string' ? params['confirmToken'] : '';
        if (!token) {
          return previewReply(
            cs,
            'Danach liegt der Datensatz bei der Redaktion und kann nicht mehr unbemerkt zurückgezogen werden.',
          );
        }

        const refusal = confirmOrExplain(token, cs);
        if (refusal) return refusal;

        const outcome = await submitForReview(nodeId, comment);
        switch (outcome.status) {
          case 'submitted':
            return { content: [{ type: 'text' as const, text:
              `Zur redaktionellen Prüfung eingereicht — der Datensatz trägt jetzt den Status ` +
              `${outcome.workflowStatus} und liegt bei ${sanitizeText(outcome.receiver)}.` }] };
          case 'dropped':
            // The measured failure this read-back exists for: the call succeeds
            // and the record shows no submission. "Eingereicht" would leave a
            // draft in nobody's queue while the user believes an editor has it.
            return errorText('write_unverified',
              'Das Einreichen wurde mit Erfolg beantwortet, der Datensatz zeigt danach aber keinen ' +
                'Workflow-Status. Er wurde also NICHT eingereicht — bitte die Rechte an diesem Datensatz prüfen.',
            );
          case 'unverified':
            return errorText('write_unverified',
              `Das Einreichen wurde abgeschickt, konnte danach aber nicht überprüft werden. Ob der Datensatz ` +
                `in der Redaktions-Warteschlange liegt, ist damit offen. (${outcome.detail})`,
              { outcomeOpen: true },
            );
          default:
            return writeFailedText(`Das Einreichen ist fehlgeschlagen: ${outcome.detail}`, outcome.detail);
        }
      } catch (err) {
        return timeoutOrError('Der Datensatz konnte nicht eingereicht werden', err,
          `Ob „${sanitizeText(String(params['nodeId'] ?? ''))}“ in der Redaktions-Warteschlange liegt, ist offen`);
      }
    },
  });
}

/**
 * The error answer for a content upload that did not land: refused by the
 * repository (code and `outcomeOpen` from its status), accepted and not visible
 * in the record (`write_unverified`, closed), or not settled by the read-back
 * (`write_unverified`, open).
 */
function uploadError(upload: Exclude<UploadOutcome, { status: 'stored' }>, note: string): ToolResult {
  if (upload.status === 'failed') return writeFailedText(note, upload.detail);
  return errorText('write_unverified', note, { outcomeOpen: upload.status === 'unverified' });
}
