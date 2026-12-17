/**
 * tools/collections/collection-arg.ts – the `collection` argument of the read
 * tools that work on ONE collection: its title instead of its nodeId.
 *
 * Schema fragments, the wrapper that resolves the name before the tool runs,
 * and the two things an answer then carries. The rule itself — exactly one
 * collection with the same title, never a guess — is
 * `services/collection-by-name.ts`.
 */

import { z } from 'zod';

import type { ToolResult } from '../../apps/register.js';
import { nodeIdLine, oneLine, quotedTitle } from '../../nodes/formatter.js';
import {
  resolveCollectionByName,
  type CollectionByName, type CollectionCandidate, type ResolvedCollection,
} from '../../services/collection-by-name.js';
import { formatUnresolvedHint } from '../../vocabs/filter-criteria.js';
import { filterableAmong, hideParams, profileParams, type ProfiledSchema } from '../profile-params.js';
import { codedErrorResult, toolError } from '../shared.js';
import { toolText } from '../tool-text.js';

/** The name of a tool's narrowing parameter: `collectionDiscipline` where `discipline` already filters the listed CONTENTS. */
export type CollectionDisciplineName = 'discipline' | 'collectionDiscipline';

/**
 * `shape` plus `collection` and the narrowing parameter, with every parameter
 * this instance cannot honour hidden (`profileParams`). The narrowing parameter
 * follows the subject dimension: where the profile cannot filter on subjects it
 * is hidden too — and, being hidden rather than dropped, a value sent anyway
 * still reaches the resolution, which names it as unsupported.
 */
export function collectionArgSchema(shape: z.ZodRawShape, disciplineName: CollectionDisciplineName): ProfiledSchema {
  const profiled = profileParams({
    ...shape,
    collection: z.string().max(200).optional().describe(toolText('collection_arg.param.collection')),
    [disciplineName]: z.string().max(200).optional().describe(disciplineName === 'discipline'
      ? toolText('collection_arg.param.discipline')
      : toolText('collection_arg.param.collectionDiscipline')),
  });
  if (disciplineName === 'discipline' || filterableAmong(['discipline']).length) return profiled;
  const hidden = hideParams(profiled.inputSchema, [disciplineName]);
  return { inputSchema: hidden.inputSchema, hiddenParams: [...profiled.hiddenParams, ...hidden.hiddenParams] };
}

type Note = Extract<CollectionByName, { ok: true }>;
type Miss = Extract<CollectionByName, { ok: false }>;

const disciplineHint = (r: CollectionByName, param: string): string => (r.unresolvedDiscipline
  ? formatUnresolvedHint([{ field: param, ...r.unresolvedDiscipline }]) : '');

/**
 * One collection on one line: everything the SERVER knows first — id, count,
 * subject note — then the path, and the title LAST, quoted. Title and path are
 * repository-supplied: ahead of the rest a title could spell out a path, a
 * count and an id of its own. Their quote marks are replaced so neither can
 * close the quotes it stands in; the DATA (`candidates`, `resolvedCollection`)
 * keeps the title as it is.
 */
const under = (path: string[] | undefined): string => (path?.length ? ` · unter ${path.map(p => quotedTitle(p, '„?“').slice(1, -1)).join(' › ')}` : '');
const titled = (c: { nodeId: string; title: string }): string => ` — ${quotedTitle(c.title, `„${c.nodeId}“`)}`;

function candidateLine(c: CollectionCandidate): string {
  const count = c.contentsCount === undefined ? '' : ` · ${c.contentsCount} Inhalte`;
  const subject = c.disciplineUnknown ? ' · Fach unbekannt' : '';
  return oneLine(`- ${nodeIdLine(c.nodeId)}${count}${subject}${under(c.path)}${titled(c)}`);
}

const ALSO_FOUND_NOTE = 'Auch gefunden, Fach unbekannt (nicht gewählt — die Sammlung oben trägt das genannte Fach):';

const LOOSE_MATCH_NOTE = 'Der Titel stimmt nur in abweichender Schreibweise überein (ä/ae, ß/ss oder Trenner) — bitte prüfen, ob diese Sammlung gemeint ist.';

/** A full search window: the index may hold a namesake nobody looked at. */
const WINDOW_FULL_NOTICE = 'Die Suche hat mehr Treffer, als geprüft wurden — ob es weitere Sammlungen mit diesem Titel gibt, ist offen. Bitte die nodeId angeben.';

/** The top-level listing did not answer — the one place a top-level collection of that title would have been seen. */
const PORTALS_UNREAD_NOTICE = 'Die Liste der Sammlungen der obersten Ebene ließ sich gerade nicht lesen — ob auch eine von ihnen diesen Titel trägt, ist offen.';

/** A collection search that did not (fully) answer: with no candidate, an empty list is NOT a finding. */
function unreachableNotice(empty: boolean): string {
  return empty
    ? 'Die Suche nach Sammlungen hat nicht (vollständig) geantwortet — 0 Treffer sind hier KEIN Befund „keine Sammlungen“. Bitte später erneut versuchen.'
    : 'Die Suche nach Sammlungen war nur teilweise erreichbar — die Liste kann unvollständig sein.';
}

/** Which collection the name was taken for — the first thing the answer says. */
function resolvedLines(note: Note, param: string): string {
  const c = note.collection;
  return [
    oneLine(`Sammlung: ${c.nodeId}${under(c.path)}${titled(c)}`),
    // A loose match is a different word often enough that the reader must know.
    c.matched === 'loose' ? LOOSE_MATCH_NOTE : '',
    // Taken for its subject; the namesakes that carry none are not hidden.
    ...(c.alsoFound?.length ? [
      c.alsoFoundTotal ? `${ALSO_FOUND_NOTE.slice(0, -1)} — ${c.alsoFound.length} von ${c.alsoFoundTotal}:` : ALSO_FOUND_NOTE,
      ...c.alsoFound.map(candidateLine),
    ] : []),
    disciplineHint(note, param),
  ].filter(Boolean).join('\n');
}

function resolvedField(note: Note): ResolvedCollection & { unresolvedDiscipline?: Note['unresolvedDiscipline'] } {
  return { ...note.collection, ...(note.unresolvedDiscipline ? { unresolvedDiscipline: note.unresolvedDiscipline } : {}) };
}

/** The refusal: the tool did NOT run, and here is what to choose from. */
function ambiguousResult(name: string, miss: Miss, param: string, json: boolean, subjectGiven: boolean): ToolResult {
  const asked = oneLine(name.trim());
  const head = miss.reason === 'several'
    // The narrowing parameter is offered only where it was not used already.
    ? `Mehrere Sammlungen tragen den Titel „${asked}“ — es wurde keine ausgewählt. Bitte eine per nodeId angeben${subjectGiven ? '' : ` oder mit \`${param}\` eingrenzen`}:`
    : miss.disciplineUnverified
      // Found, and not taken for another reason: it carries no subject at all.
      ? `Eine Sammlung mit dem Titel „${asked}“ wurde gefunden, trägt aber keine Fachangabe — ob sie zum genannten Fach gehört, ließ sich nicht prüfen, und sie wurde nicht übernommen. Bitte die nodeId angeben:`
    : miss.reason === 'unverified' && miss.portalsUnread && !miss.unreachable && !miss.windowFull
      // The searches answered in full; what is open is the top-level listing alone.
      ? `Eine Sammlung mit dem Titel „${asked}“ wurde gefunden, aber nicht übernommen — ob es eine weitere gleichnamige gibt, ließ sich nicht abschließend prüfen (siehe Hinweis unten). Bitte die nodeId angeben:`
    : miss.reason === 'unverified'
      // Found, and deliberately not taken: "the only one" is not a finding of a search that did not see everything.
      ? `Eine Sammlung mit dem Titel „${asked}“ wurde gefunden, aber nicht übernommen — die Suche war unvollständig, es kann weitere gleichnamige geben. Bitte die nodeId angeben:`
      : miss.candidates.length
      ? `Keine Sammlung trägt genau den Titel „${asked}“ — es wurde nicht geraten. Die nächsten Treffer der Sammlungssuche, bitte eine per nodeId angeben:`
      : `Keine Sammlung trägt genau den Titel „${asked}“, und die Sammlungssuche fand auch nichts Ähnliches.`;
  const notices = [
    // Not "no such collection" over an index that did not answer. Only for a
    // SEARCH that did not: an unread top-level listing has its own sentence.
    ...(miss.unreachable ? [unreachableNotice(miss.candidates.length === 0)] : []),
    ...(miss.portalsUnread ? [PORTALS_UNREAD_NOTICE] : []),
    ...(miss.windowFull ? [WINDOW_FULL_NOTICE] : []),
    disciplineHint(miss, param),
  ];
  const text = [head, ...miss.candidates.map(candidateLine), ...notices].filter(Boolean).join('\n');
  const result = codedErrorResult('ambiguous_collection', text, {
    // Which of the three cases the one code stands for — the value the sentence
    // above was chosen by, so a program need not read the wording.
    reason: miss.reason,
    candidates: miss.candidates,
    ...(miss.disciplineUnverified ? { disciplineUnverified: true } : {}),
    ...(miss.incomplete ? { incomplete: true } : {}),
    ...(miss.windowFull ? { windowFull: true } : {}),
    ...(miss.portalsUnread ? { portalsUnread: true } : {}),
    ...(miss.unresolvedDiscipline ? { unresolvedDiscipline: miss.unresolvedDiscipline } : {}),
  });
  // JSON mode keeps a parseable first block, like every other answer there —
  // and there `message` is the sentence WITHOUT the candidate lines: they are
  // in `candidates` and in the text block already.
  if (json) {
    result.structuredContent.error['message'] = [head, ...notices].filter(Boolean).join('\n');
    result.content.unshift({ type: 'text' as const, text: JSON.stringify(result.structuredContent) });
  }
  return result;
}

/** The tool's own answer, with the chosen collection said first and carried as `resolvedCollection`. */
function withResolved(result: ToolResult, note: Note, param: string, json: boolean): ToolResult {
  const lines = resolvedLines(note, param);
  const field = resolvedField(note);
  const [first, ...rest] = result.content;
  let content: ToolResult['content'];
  if (!json || !first) {
    content = first ? [{ ...first, text: `${lines}\n\n${first.text}` }, ...rest] : [{ type: 'text' as const, text: lines }];
  } else {
    // Block 0 IS the payload there: the field goes into it, the sentence after it.
    let payload: unknown;
    try { payload = JSON.parse(first.text); } catch { payload = undefined; }
    const merged = payload && typeof payload === 'object' && !Array.isArray(payload)
      ? [{ ...first, text: JSON.stringify({ resolvedCollection: field, ...payload }) }]
      : [first];
    content = [...merged, { type: 'text' as const, text: lines }, ...rest];
  }
  const structured = result.structuredContent;
  return {
    ...result,
    content,
    ...(structured && typeof structured === 'object'
      ? { structuredContent: { ...(structured as Record<string, unknown>), resolvedCollection: field } }
      : {}),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Params = any;

interface CollectionArgOptions {
  /** The parameter the resolved nodeId is written to. */
  idParam: string;
  /** An id was given — the name is then ignored and nothing is looked up. Default: `idParam` is set. */
  hasId?: (params: Params) => boolean;
  /** The name of this tool's narrowing parameter. */
  disciplineParam: CollectionDisciplineName;
  /** A fallback for the subject when the parameter is not set (browse: `subject`). */
  disciplineFallback?: (params: Params) => string | undefined;
  /** Neither an id nor a name came: refuse — for tools that cannot run without a collection. */
  requireCollection?: boolean;
}

/**
 * Wrap a handler so it may be called with `collection` instead of an id.
 *
 * With an id — or without a name — the handler runs exactly as written: no
 * lookup, no extra field. Only a name WITHOUT an id is resolved, and an
 * unresolved one ends the call here.
 */
export function withCollectionByName(
  opts: CollectionArgOptions,
  handler: (params: Params, extra: unknown) => Promise<ToolResult>,
): (params: Params, extra: unknown) => Promise<ToolResult> {
  // A blank id is no id: it must not reach the handler as a nodeId.
  const hasId = opts.hasId ?? ((p: Params) => Boolean(typeof p[opts.idParam] === 'string' ? p[opts.idParam].trim() : p[opts.idParam]));
  return async (params, extra) => {
    const name = typeof params.collection === 'string' ? params.collection.trim() : '';
    if (hasId(params) || !name) {
      if (opts.requireCollection && !hasId(params)) {
        return codedErrorResult('invalid_input', toolText('collection_arg.missing', { idParam: opts.idParam }),
          { field: opts.idParam }, { json: params.outputFormat === 'json' });
      }
      return handler(params, extra);
    }
    const json = params.outputFormat === 'json';
    let resolution: CollectionByName;
    const subject: unknown = params[opts.disciplineParam] ?? opts.disciplineFallback?.(params);
    try {
      resolution = await resolveCollectionByName(name, typeof subject === 'string' ? subject : undefined);
    } catch (err) {
      // The handler's own catch is not around this read; same shape, though.
      return toolError('Fehler beim Auflösen der Sammlung', err, { json });
    }
    if (!resolution.ok) {
      // "Given" means it narrowed: an unresolved subject narrowed nothing.
      const subjectGiven = typeof subject === 'string' && subject.trim() !== '' && !resolution.unresolvedDiscipline;
      return ambiguousResult(name, resolution, opts.disciplineParam, json, subjectGiven);
    }
    const result = await handler({ ...params, [opts.idParam]: resolution.collection.nodeId }, extra);
    return withResolved(result, resolution, opts.disciplineParam, json);
  };
}
