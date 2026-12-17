/**
 * tools/curation/curation-shared.ts – the two-step conversation every mutation has.
 *
 * The design chose one shared write pipeline over self-contained tools for a
 * specific reason: otherwise each tool re-implements confirmation, read-back
 * and reporting, and they drift apart. `services/write/` owns the mechanics;
 * this module owns the part the user actually reads — the preview, the refusal,
 * and the honest report of what landed.
 *
 * Kept out of `tools/shared.ts` deliberately: that module is about search
 * (filters, query metadata, result rendering) and would gain a second, unrelated
 * reason to change.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

import { validateField, applyLicenceDefaults, WRITABLE_FIELDS, type RefusedValue } from '../../services/write/fields.js';
import { sanitizeText } from '../../text/text-sanitize.js';
import { log } from '../../server/logger.js';
import { codedErrorResult, toolError } from '../shared.js';
import { renderChangeSet, hasSomethingToConfirm, type ChangeSet } from '../../services/write/change-set.js';
import { mintToken, consumeToken, TOKEN_TTL_MS } from '../../services/write/confirm.js';
import { writeRefusal, mayPrepare } from '../../services/write/credential-gate.js';
import type { PreparedRequest } from '../../services/write/prepared-request.js';
import type { FieldWriteStatus } from '../../services/write/nodes.js';
import type { VerifyResult, MutationOutcome } from '../../services/write/verify.js';
import { registerMcpTool, type ToolDef, type ToolResult } from '../../apps/register.js';
import { OAUTH_SECURITY_SCHEMES } from '../../apps/tool-defaults.js';
import { UNWRITABLE_PARAMS } from './curation-fields.js';
import { isUpstreamTimeout, writeFailureFields, type ErrorCode } from '../../services/failure-code.js';

/**
 * The `WWW-Authenticate` value a curation tool answers with when the caller may
 * not write. Built once per server (it depends only on the public origin) and
 * handed to the registration functions — a module-level copy would be shared by
 * concurrent requests, and under `TRUST_PROXY` the origin is per-request.
 */
export type WriteAuthChallenge = string;

/**
 * Register a curation tool.
 *
 * Two things every one of them needs, in ONE place rather than once per tool:
 *
 *   1. the `oauth2` security declaration — a literal per tool is a chance per
 *      tool to write a scheme type the client does not know, and one such type
 *      refuses the WHOLE tool list (measured 2026-08-05);
 *   2. the call-time gate. The tools are listed even without an identity —
 *      that is what lets a client discover a login exists at all — so the
 *      refusal has to hold on its own, and it carries
 *      `_meta["mcp/www_authenticate"]` so the host knows to offer that login
 *      instead of just showing an error (OpenAI's own
 *      `authenticated_server_python`, read 2026-08-05).
 *
 * The gate runs BEFORE the handler, so no curation code path can be entered
 * without a write identity. Each handler additionally calls `requireWrite()`:
 * redundant here on purpose, because it is the guarantee that survives a tool
 * registered past this seam.
 */
export function registerCurationTool(
  server: McpServer,
  challenge: WriteAuthChallenge,
  def: Omit<ToolDef, 'securitySchemes'> & {
    /**
     * May this tool answer with a prepared request when the caller cannot write
     * (E2)? Per tool rather than per server: `ALLOW_PREPARED_WRITES` says
     * the operator wants the embedded route at all, this says the tool has one.
     * Without it a curation tool keeps refusing exactly as before.
     */
    preparable?: boolean;
  },
): void {
  const { preparable, ...toolDef } = def;
  registerMcpTool(server, {
    ...toolDef,
    securitySchemes: OAUTH_SECURITY_SCHEMES,
    handler: async (args, extra) => {
      const refusal = writeRefusal();
      if (refusal === null || (preparable && mayPrepare())) return def.handler(args, extra);
      return {
        ...codedErrorResult('auth_required', refusal, { outcomeOpen: false }),
        _meta: { 'mcp/www_authenticate': [challenge] },
      };
    },
  });
}

/** Tool parameter name → the repository property it writes. */
export type ParamMap = Readonly<Record<string, string>>;

export type CollectResult =
  | {
      ok: true;
      desired: Record<string, string[]>;
      /** Properties of `desired` that came through an ADDING parameter (`buildChangeSet`'s `added`). */
      added: string[];
      /** Accepted values worth a word of warning — shown with the preview. */
      notes: string[];
    }
  | {
      ok: false;
      reasons: string[];
      /** Per refused vocabulary value: the parameter, the value and the near entries. */
      candidates: FieldCandidates[];
    };

/** What a program reads to choose again without a vocabulary lookup. */
export interface FieldCandidates { field: string; value: string; suggestions: string[] }

/**
 * One entry per refused value that has something near it, under the tool's
 * PARAMETER name — the one place a validation refusal becomes candidates.
 */
export function candidatesOf(field: string, refused: RefusedValue[] | undefined): FieldCandidates[] {
  return (refused ?? []).filter(r => r.suggestions.length > 0).map(r => ({ field, ...r }));
}

/** `candidates` only when there are some: the key says "there is something to choose from". */
export function candidatesField(candidates: FieldCandidates[]): { candidates?: FieldCandidates[] } {
  return candidates.length ? { candidates } : {};
}

/**
 * A call that carries no key of any kind: it can only preview. The one fact
 * `timeoutOrError` may rest "nothing was changed" on — a call WITH a key may
 * have reached a write, whichever line the abort hit.
 */
export function isPreviewCall(params: Record<string, unknown>): boolean {
  return !params['confirmToken'] && !params['continuationToken'] && !params['batchToken'];
}

/**
 * Turn the tool's parameters into validated repository properties.
 *
 * Collects ALL rejections rather than stopping at the first: someone who
 * mistyped two fields should learn both in one reply, not discover the second
 * after fixing the first.
 *
 * `addMap` names the parameters that ADD to a field instead of replacing it.
 * They pass the SAME validation as their replacing sibling, and a call that
 * gives both for one field is refused: which of the two was meant is not ours
 * to guess, and the two write different lists.
 */
export function collectDesired(params: Record<string, unknown>, map: ParamMap, addMap: ParamMap = {}): CollectResult {
  const desired: Record<string, string[]> = {};
  const added: string[] = [];
  const reasons: string[] = [];
  const candidates: FieldCandidates[] = [];
  const notes: string[] = [];

  for (const param of UNWRITABLE_PARAMS) {
    if (params[param] === undefined || params[param] === null) continue;
    reasons.push(
      `„${param}“ kann auf diesem Repository nicht geschrieben werden: das Metadatenprofil gibt das Feld nicht zum Schreiben frei.`,
    );
  }

  const given = (param: string) => params[param] !== undefined && params[param] !== null;
  for (const [param, property] of [...Object.entries(map), ...Object.entries(addMap)]) {
    const raw = params[param];
    if (raw === undefined || raw === null) continue;
    if (param in addMap) {
      const sibling = Object.keys(map).find(p => map[p] === property && given(p));
      if (sibling) {
        reasons.push(`„${sibling}“ (ersetzt) und „${param}“ (fügt hinzu) wurden für dasselbe Feld angegeben — bitte nur eines von beiden.`);
        continue;
      }
      added.push(property);
    }
    const input = Array.isArray(raw) ? raw.map(String) : [String(raw)];
    const result = validateField(property, input);
    if (!result.ok) {
      reasons.push(result.reason);
      candidates.push(...candidatesOf(param, result.refused));
      continue;
    }
    desired[property] = result.values;
    if (result.note) notes.push(result.note);
  }

  if (reasons.length > 0) return { ok: false, reasons, candidates };
  return { ok: true, desired: applyLicenceDefaults(desired), added, notes };
}

function textResult(text: string): ToolResult {
  return { content: [{ type: 'text' as const, text }] };
}

/**
 * A write tool's error reply: a code, the German sentence, and `outcomeOpen` —
 * whether the work may have happened anyway. Every write-tool error carries
 * `outcomeOpen`, so a client never has to infer it from the missing field;
 * false unless the caller says otherwise, because most refusals here happen
 * before anything was sent.
 */
export function errorText(code: ErrorCode, text: string, extra: Record<string, unknown> = {}): ToolResult {
  return codedErrorResult(code, text, { outcomeOpen: false, ...extra });
}

/**
 * The reply for a write the repository answered with a failure. Code and
 * `outcomeOpen` come from the failure's status (`writeFailureFields`): a 4xx
 * other than 429 proves nothing was written, a 5xx or 429 does not.
 *
 * @param detail the failure as the write services phrase it (`HTTP <status>…`).
 */
export function writeFailedText(text: string, detail: string): ToolResult {
  const { code, ...fields } = writeFailureFields(new Error(detail));
  return codedErrorResult(code, text, fields);
}

/** A plain reply that reports something done. */
export function plainText(text: string): ToolResult {
  return textResult(text);
}

/** Re-exported: the timeout rule lives in `services/failure-code.ts`, below the tools. */
export { isUpstreamTimeout };

/**
 * The reply for a mutation we stopped listening to.
 *
 * Every curation tool ends in a `catch`, and the obvious thing to write there is
 * "X konnte nicht … werden". For an ABORT that sentence is false: measured
 * 2026-08-02, a timed-out create had already produced the record. The abort hits
 * the response, not the work.
 *
 * So the catch has to ask which of the two happened. A refusal from the
 * repository really did nothing and may be reported plainly; an abort leaves the
 * outcome open, and the only honest reply says so and sends the reader to look.
 *
 * Used by every mutation rather than by one of them: the property is not
 * "creating is careful", it is "this server does not state outcomes it does not
 * know". A tool that skips it re-opens the hole for its own operation.
 *
 * @param context   what failed, as the plain-failure message's prefix.
 * @param whatIsOpen one German sentence naming the question the abort left open.
 * @param opts.preview the call carried no key at all (`isPreviewCall`) — nothing
 *   can have been written, so an abort there is reported as such.
 */
export function timeoutOrError(
  context: string, err: unknown, whatIsOpen: string, opts: { preview?: boolean } = {},
): ToolResult {
  if (!isUpstreamTimeout(err)) {
    const failed = toolError(context, err);
    // The code stays toolError's (an accident stays `internal_error`); what a
    // write adds is whether the work may have landed.
    const { outcomeOpen, retryAfter } = writeFailureFields(err);
    failed.structuredContent.error['outcomeOpen'] = outcomeOpen;
    if (retryAfter !== undefined) failed.structuredContent.error['retryAfter'] = retryAfter;
    return failed;
  }
  if (opts.preview) {
    // A call without any key is a preview and never writes, so here — and only
    // here — the outcome is NOT open: a program may simply repeat the call.
    // With a key the abort may have hit a write, even one that had not started
    // yet; saying "open" there is the safe side.
    log.warn('preview aborted before an answer arrived', { context });
    return errorText('timeout',
      'Die Antwort des Repositories kam nicht rechtzeitig — beim Vorbereiten der Vorschau, vor jeder Änderung. ' +
        'Es wurde nichts geändert. Bitte den Aufruf erneut ausführen.',
      { outcomeOpen: false },
    );
  }
  log.warn('mutation aborted before an answer arrived', { context });
  return errorText('timeout',
    `Die Antwort des Repositories kam nicht rechtzeitig. ${whatIsOpen} — der Abbruch trifft die Antwort, ` +
      'nicht die Arbeit. Der Vorgang kann also gewirkt haben. Bitte im Repository nachsehen, bevor er ' +
      'wiederholt wird.',
    { outcomeOpen: true },
  );
}

/**
 * A record's title for a preview or report, sanitized: it comes out of the
 * repository, written by someone else, and this text goes to the model.
 */
export function recordTitle(properties: Record<string, string[]> | undefined): string {
  const raw = properties?.['cclom:title']?.[0] ?? properties?.['cm:title']?.[0]
    ?? properties?.['cm:name']?.[0] ?? '';
  return raw ? sanitizeText(raw) : '(ohne Titel)';
}

/**
 * German label for a property. Falls back to the raw name for properties
 * outside our write surface — a suggestion may name one, and hiding which
 * property it was would make the refusal unactionable.
 *
 * That fallback is the reason for the sanitizing: a property name off our own
 * list is a fixed string, but one that came with a stored proposal is foreign
 * text, and the labels are rendered into line-oriented lists.
 */
export function fieldLabel(property: string): string {
  return WRITABLE_FIELDS[property]?.label ?? sanitizeText(property);
}

/**
 * Put a line in front of an existing reply without losing its error flag.
 * Used to report the new record's id above the per-field outcome.
 */
export function prependText(result: ToolResult, line: string): ToolResult {
  return { ...result, content: [{ type: 'text' as const, text: line }, ...result.content] };
}

export function rejectionReply(reasons: string[], extra: Record<string, unknown> = {}): ToolResult {
  return errorText('rejected',
    ['Die Angaben wurden nicht übernommen:', ...reasons.map(r => `- ${r}`)].join('\n'),
    { reasons, ...extra },
  );
}

/**
 * The reply for a call that carried no token: show exactly what would change
 * and hand back the key that authorises it. Nothing has been written.
 */
export function previewReply(cs: ChangeSet, whatHappensNext: string, notes: string[] = []): ToolResult {
  return previewWithKey(cs, whatHappensNext, notes).reply;
}

/**
 * The preview of `previewReply` together with the key it minted and when that
 * key expires (`null` when there was nothing to confirm, so nothing was minted).
 *
 * For a tool that builds `structuredContent` itself: a client may show that part
 * instead of the text, and without the key in it the plan could never be
 * confirmed. The key is the one the text prints — a second mint would be a key
 * the person never saw. The reply itself stays text-only, because a
 * `structuredContent` on it would hide its text in those same clients.
 */
export function previewWithKey(
  cs: ChangeSet, whatHappensNext: string, notes: string[] = [],
): { reply: ToolResult; key: { confirmToken: string; expiresAt: string } | null } {
  if (!hasSomethingToConfirm(cs)) {
    return { reply: textResult(renderChangeSet(cs)), key: null };
  }
  const now = Date.now();
  const token = mintToken(cs, now);
  const reply = textResult(
    [
      'Bitte prüfen — bisher wurde nichts geändert:',
      '',
      renderChangeSet(cs),
      // Notes belong BEFORE the confirmation line: they are part of what the
      // person is agreeing to, not a footnote after the decision.
      ...(notes.length > 0 ? ['', ...notes.map(n => `⚠ ${n}`)] : []),
      '',
      `${whatHappensNext} Dazu denselben Aufruf mit confirmToken: ${token} wiederholen.`,
      'Der Schlüssel gilt einmalig und zehn Minuten lang.',
    ].join('\n'),
  );
  return { reply, key: { confirmToken: token, expiresAt: new Date(now + TOKEN_TTL_MS).toISOString() } };
}

/**
 * The reply for a confirmed change this server will NOT perform: the request,
 * for the page to send with the visitor's own session (E2).
 *
 * Only ever produced after the token was redeemed. Handing the request out with
 * the preview would let a browser execute without ever confirming, and the
 * two-step approval — whose whole purpose is that an injected instruction
 * cannot ride an approval given for something else — would be decoration.
 *
 * The descriptor travels in `structuredContent` and deliberately NOT in the
 * text: the model has no use for a method and a path, and text is what ends up
 * quoted into a conversation. No `outputSchema` is declared for these tools —
 * the SDK validates structured content only when one exists
 * (`server/mcp.js: if (!tool.outputSchema) return`), and declaring one would
 * make every preview reply, which carries no structured content, invalid.
 */
export function preparedReply(request: PreparedRequest, doneMessage: string): ToolResult {
  return {
    content: [{
      type: 'text' as const,
      text: 'Die Änderung wurde hier nicht ausgeführt. Die fertige Anfrage steht im strukturierten Teil '
        + 'dieser Antwort; ausgeführt wird sie in der Seite, mit der dort bestehenden Anmeldung.',
    }],
    structuredContent: { preparedRequest: request, doneMessage },
  };
}

/**
 * Redeem a token. Returns null when the write may proceed, or the reply that
 * explains why it may not.
 */
export function confirmOrExplain(token: string, cs: ChangeSet): ToolResult | null {
  switch (consumeToken(token, cs)) {
    case 'ok':
      return null;
    case 'expired':
      return errorText('confirm_invalid',
        'Der Bestätigungsschlüssel ist abgelaufen (zehn Minuten). Bitte den Aufruf ohne confirmToken ' +
          'wiederholen, die Vorschau erneut prüfen und mit dem neuen Schlüssel bestätigen.',
        { reason: 'expired' },
      );
    case 'mismatch':
      return errorText('confirm_invalid',
        'Der Bestätigungsschlüssel gehört zu einer anderen Änderung als der jetzt angeforderten — ' +
          'entweder wurden die Werte dazwischen verändert oder der Datensatz hat sich geändert. ' +
          'Es wurde nichts geschrieben. Bitte den Aufruf ohne confirmToken wiederholen und die neue Vorschau prüfen.',
        { reason: 'mismatch' },
      );
    default:
      return errorText('confirm_invalid',
        'Der Bestätigungsschlüssel ist unbekannt oder wurde bereits benutzt — jeder Schlüssel gilt genau einmal. ' +
          'Es wurde nichts geschrieben. Bitte den Aufruf ohne confirmToken wiederholen.',
        { reason: 'unknown' },
      );
  }
}

const OUTCOME_NOTE: Record<string, string> = {
  dropped: 'vom Repository verworfen (die Anfrage wurde mit 200 beantwortet, der Wert steht aber nicht im Datensatz)',
  changed: 'abweichend gespeichert — das Repository hat einen eigenen Wert eingetragen',
};

/**
 * Report what actually landed, field by field.
 *
 * Deliberately never says "erfolgreich" over a result that was not read back as
 * stored: three separate edu-sharing mechanisms discard a write while answering
 * 200, and a confident success message is how they stay invisible.
 */
export function reportOutcome(
  cs: ChangeSet,
  statuses: FieldWriteStatus[],
  verified: VerifyResult,
): ToolResult {
  const failedWrite = new Map(statuses.filter(s => !s.ok).map(s => [s.property, s.detail ?? '']));
  const stored: string[] = [];
  const failed: string[] = [];
  const storedProps: string[] = [];
  const notStoredProps: string[] = [];

  for (const change of cs.changes) {
    const label = change.label;
    const rejected = failedWrite.get(change.property);
    if (rejected !== undefined) {
      failed.push(`- ${label}: vom Repository abgelehnt (${rejected})`);
      notStoredProps.push(change.property);
      continue;
    }
    // `verifyWrite` classifies every field of the change set, so an absent
    // outcome would mean the read-back and the plan disagreed — treat it like a
    // drop rather than quietly counting it as saved.
    const outcome = verified.outcomes[change.property] ?? 'dropped';
    if (outcome === 'stored') { stored.push(`- ${label}`); storedProps.push(change.property); }
    else { failed.push(`- ${label}: ${OUTCOME_NOTE[outcome]}`); notStoredProps.push(change.property); }
  }

  const lines: string[] = [];
  if (stored.length > 0) lines.push('Gespeichert:', ...stored);
  if (failed.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('NICHT gespeichert:', ...failed);
  }
  if (lines.length === 0) lines.push('Es gab nichts zu ändern.');

  if (failed.length === 0) return textResult(lines.join('\n'));
  // The read-back says field by field what landed, so the outcome is closed.
  // A repository refusal gives its own code; a field it took and did not keep
  // is the read-back disagreeing.
  const firstRejection = [...failedWrite.values()][0];
  const code = firstRejection !== undefined ? writeFailureFields(new Error(firstRejection)).code : 'write_unverified';
  return errorText(code, lines.join('\n'), { stored: storedProps, notStored: notStoredProps });
}

/**
 * Report a mutation that changes no property — create, rename, file a
 * reference, delete — after its read-back.
 *
 * `done` is said only over an `ok`. The counterpart of `reportOutcome` for the
 * mutations a field comparison cannot see, and for the same reason: a `200` from
 * edu-sharing is not evidence that anything changed.
 */
export function reportMutation(
  outcome: MutationOutcome,
  done: string,
  context: string,
): ToolResult {
  switch (outcome.status) {
    case 'ok':
      return plainText(done);
    case 'failed':
      return writeFailedText(`${context}: ${outcome.detail}`, outcome.detail);
    case 'not_visible':
      return errorText('write_unverified',
        `Die Anfrage wurde angenommen, im Datensatz ist die Änderung aber nicht zu sehen. ${outcome.detail} ` +
          'Bitte im Repository nachsehen, bevor der Vorgang wiederholt wird.',
        { outcomeOpen: true },
      );
    default:
      return errorText('write_unverified',
        'Die Anfrage wurde angenommen, ließ sich danach aber nicht überprüfen — ob sie gewirkt hat, ist damit ' +
          `offen. ${outcome.detail} Bitte den Datensatz direkt ansehen.`,
        { outcomeOpen: true },
      );
  }
}

/**
 * Reply for a write whose result could not be read back. Neither success nor
 * failure may be claimed — the only honest answer is that it is open.
 */
export function unverifiedReply(err: unknown): ToolResult {
  const detail = err instanceof Error ? err.message : String(err);
  return errorText('write_unverified',
    `Die Änderung wurde abgeschickt, konnte danach aber nicht überprüft werden. Ob sie gespeichert ` +
      `wurde, ist damit offen — bitte den Datensatz direkt ansehen. (${detail})`,
    { outcomeOpen: true },
  );
}

/**
 * The values to send upstream — taken from the change set, NOT from the raw
 * parameters. The difference matters for merged fields: the user asked to add
 * one keyword, the change set holds the union, and sending the raw parameter
 * would silently drop the existing ones.
 */
export function desiredFromChangeSet(cs: ChangeSet): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const change of cs.changes) out[change.property] = change.after ?? [];
  return out;
}
