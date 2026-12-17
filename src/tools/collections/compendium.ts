/**
 * tools/collections/compendium.ts – get_collection_text:
 * The editorial compendium text of one or more collections — the authoritative
 * prose overview (collection search only carries a 500-char preview).
 * Read-only.
 *
 * Every answer opens with the OUTLINE and only then carries text, in one of two
 * shapes: without `query` the whole text, each main section capped on its own;
 * with `query` the passages that answer it, ranked by BM25. The outline is in
 * both because a model handed excerpts otherwise cannot tell what it did not
 * see, and so cannot ask the narrower second question.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { getCompendiumTexts, type CompendiumEntry } from '../../services/compendium.js';
import { buildCompendiumView, type CompendiumView } from '../../services/compendium-view.js';
import { COMPENDIUM_SECTION_MAX } from '../../repo/repo-config.js';
import { oneLine } from '../../nodes/formatter.js';
import { codedErrorResult, toolError } from '../shared.js';
import { registerMcpTool } from '../../apps/register.js';
import { toolText } from '../tool-text.js';
import { contentTextSchema, withResolvedCollection } from '../../apps/outputSchemas.js';
import type { MissingPart } from '../../services/failure-code.js';
import { collectionArgSchema, withCollectionByName } from './collection-arg.js';

const NO_TEXT = '_Kein Kompendiumstext hinterlegt._';

/**
 * What is said over a collection that was not READ. Never `NO_TEXT`: that is a
 * statement about a collection somebody looked at. A refusal offers no retry,
 * because none would help.
 */
function unreadText(code: NonNullable<CompendiumEntry['unread']>): string {
  if (code === 'not_found') return '_Sammlung nicht gefunden._';
  if (code === 'forbidden') {
    return '_Die Sammlung ist mit dieser Anmeldung nicht lesbar — ob ein Kompendiumstext hinterlegt ist, sagt das nicht._';
  }
  return '_Der Kompendiumstext konnte gerade nicht gelesen werden — das sagt nichts darüber, ob einer hinterlegt ist. Später erneut versuchen._';
}

/**
 * The outline, as an indented list.
 *
 * Every title goes through `oneLine`, the blanket rule for a renderer that
 * writes its own lines. Today nothing can reach it: a heading line carrying a
 * line terminator is not recognised as a heading at all, because JavaScript's
 * `.` excludes `\r` as well as `\n` — measured, `## Echt\r- Gefälscht` produces no
 * outline entry rather than a forged one. The call stays because the guarantee
 * belongs to the renderer: it must not depend on which characters the parser of
 * the day happens to exclude.
 */
function outlineLines(view: CompendiumView): string[] {
  return view.outline.map(entry => `${'  '.repeat(entry.depth)}- ${oneLine(entry.title)}`);
}

/** What this answer holds and what the caller can ask for instead — never a claim beyond that. */
function hintLine(view: CompendiumView, query: string): string {
  const size = `${view.charCount} Zeichen`;
  if (!query) {
    const cap = view.truncated
      ? `gekürzt auf max. ${COMPENDIUM_SECTION_MAX} Zeichen je Hauptabschnitt`
      : 'vollständig';
    return `_Gesamttext ${size}, ${cap}. Für gezielte Absätze: dasselbe Werkzeug mit query="…" aufrufen._`;
  }
  const missing = view.unmatchedTerms.length
    ? ` Nicht gefunden: ${view.unmatchedTerms.join(', ')}.`
    : '';
  const found = view.passages.length
    ? `${view.passages.length} Passage${view.passages.length === 1 ? '' : 'n'} zu „${query}"`
    : `Keine Passage zu „${query}"`;
  return `_${found} aus ${size} Gesamttext.${missing} Ohne query kommt der ganze Text._`;
}

/**
 * Terms missing from EVERY text of a bulk fetch.
 *
 * The intersection, deliberately not the union: a term absent from one
 * collection but present in another HAS been found, and reporting it as missing
 * would tell the caller its search word does not occur while the answer in
 * front of it contains that very word.
 */
function unmatchedEverywhere(views: Array<CompendiumView | undefined>): string[] {
  const present = views.filter((v): v is CompendiumView => !!v);
  if (present.length === 0) return [];
  return present[0]!.unmatchedTerms.filter(term => present.every(v => v.unmatchedTerms.includes(term)));
}

/** The document half of the answer: passages under their heading path, or the capped sections. */
function bodyText(view: CompendiumView): string {
  if (view.passages.length) {
    return view.passages
      .map(p => (p.path.length ? `### ${oneLine(p.path.join(' › '))}\n\n${p.text}` : p.text))
      .join('\n\n');
  }
  if (view.sections.length) return view.sections.map(s => s.text).join('\n\n');
  return '';
}

/**
 * One collection as Markdown.
 *
 * Order matters and is the same rule `get_skill` follows: what the SERVER
 * derived (heading, outline, hint) stands before the repository's document.
 * After it, a forged outline inside the document would be indistinguishable
 * from ours.
 */
function renderEntry(entry: CompendiumEntry, view: CompendiumView | undefined, query: string): string {
  // Flattened because the blocks are separated by `---` and opened by a
  // heading: a newline in a title would split one collection's prose into two,
  // the second under a collection name nobody wrote.
  const heading = oneLine(`# ${entry.title || entry.nodeId}`);
  if (!view) return `${heading}\n\n${entry.unread ? unreadText(entry.unread) : NO_TEXT}`;

  const parts = [heading];
  const outline = outlineLines(view);
  if (outline.length) parts.push(['## Inhalt', '', ...outline].join('\n'));
  parts.push(hintLine(view, query));
  const body = bodyText(view);
  if (body) parts.push(body);
  return parts.join('\n\n');
}

/**
 * @param readingWidgetUri – the W5 (reading) `ui://` resource, when built. The
 *   compendium IS editorial prose, which is what that view renders; it was the
 *   only long-text tool that never reached it (audit 2026-07-30).
 */
export function registerCompendiumTool(server: McpServer, readingWidgetUri?: string): void {
  registerMcpTool(server, {
    name: 'get_collection_text',
    title: toolText('get_collection_text.title'),
    widgetUri: readingWidgetUri,
    description: toolText('get_collection_text.description'),
    ...collectionArgSchema({
      nodeId: z.string().optional().describe(toolText('get_collection_text.param.nodeId')),
      nodeIds: z.array(z.string()).max(25).optional().describe(toolText('get_collection_text.param.nodeIds')),
      query: z.string().max(200).optional().describe(toolText('get_collection_text.param.query')),
      outputFormat: z.enum(['markdown', 'json']).optional().default('markdown')
        .describe(toolText('get_collection_text.param.outputFormat')),
    }, 'discipline'),
    outputSchema: withResolvedCollection(contentTextSchema),
    annotations: { readOnlyHint: true },
    handler: withCollectionByName({
      idParam: 'nodeId', disciplineParam: 'discipline',
      hasId: params => Boolean(typeof params.nodeId === 'string' && params.nodeId.trim()) || (params.nodeIds?.length ?? 0) > 0,
    }, async (params) => {
      try {
        const ids = [...(params.nodeId ? [params.nodeId] : []), ...(params.nodeIds ?? [])];
        if (ids.length === 0) {
          return codedErrorResult('invalid_input', 'Bitte nodeId, nodeIds oder collection angeben.', {}, { json: params.outputFormat === 'json' });
        }

        // The caller's own text, not the repository's — but it is echoed into a
        // line-oriented answer, so it is flattened like everything else there.
        const query = oneLine((params.query ?? '').trim());
        const entries = await getCompendiumTexts(ids);
        const views = entries.map(e => (e.compendiumText
          ? buildCompendiumView(e.compendiumText, { query, maxSectionChars: COMPENDIUM_SECTION_MAX })
          : undefined));

        const joined = entries.map((e, i) => renderEntry(e, views[i], query)).join('\n\n---\n\n');

        // The reading view shows ONE text. A bulk fetch is still one readable
        // document — the same joined markdown the text output carries — but it
        // has no single owner, so `nodeId` stays empty. That is deliberate:
        // the widget gates its "summarize this" buttons on nodeId, and those
        // are meaningless across several collections.
        const single = entries.length === 1 ? entries[0] : undefined;
        // The unread collections as coded parts, beside the per-entry `unread`.
        const unreadMissing: MissingPart[] = entries.flatMap(e => (e.unread
          ? [{ part: e.nodeId, code: e.unread === 'unavailable' ? 'upstream_error' as const : e.unread }] : []));
        const structuredContent = {
          nodeId: single?.nodeId ?? '',
          title: single?.title ?? `Kompendiumstexte (${entries.length})`,
          text: joined,
          source: 'repository' as const,
          sourceUrl: null,
          // The length of the SOURCE texts, per the schema — what the caller is
          // missing, not what it received.
          charCount: views.reduce((sum, v) => sum + (v?.charCount ?? 0), 0),
          truncated: views.some(v => v?.truncated),
          // This answer is working MATERIAL, not a document to read: the prose
          // arrives as paragraph chunks (BM25 passages with `query`, capped
          // sections without), and off the screen those are disjointed
          // fragments. The reading widget shows a handover line instead, and
          // the reader sees what the model made of it (user decision
          // 2026-08-21). Nothing about the model's copy changes.
          forModel: true,
          // Only a query answer HAS passages; absent means the whole text went
          // over, and the widget must not be able to print "0 Passagen" for it.
          ...(query
            ? {
              passageCount: views.reduce((sum, v) => sum + (v?.passages.length ?? 0), 0),
              // The handover renders no prose, so the "not found" statement the
              // markdown hint carries has to travel as a field or the reader
              // never learns their term was absent (review 2026-08-21).
              unmatchedTerms: unmatchedEverywhere(views),
            }
            : {}),
          ...(unreadMissing.length ? { missing: unreadMissing } : {}),
          // No `reason`: the schema reserves it for "there is no text", and
          // there always is one here — a collection without prose still yields
          // the "_Kein Kompendiumstext hinterlegt._" line, which says so in the
          // text itself.
        };

        if (params.outputFormat === 'json') {
          const payload = entries.map((e, i) => {
            const view = views[i];
            if (!view) return { nodeId: e.nodeId, title: e.title, compendiumText: null, ...(e.unread ? { unread: e.unread } : {}) };
            const base = {
              nodeId: e.nodeId,
              title: e.title,
              outline: view.outline,
              charCount: view.charCount,
              truncated: view.truncated,
            };
            // A query answer carries its passages and NOT the full text:
            // shipping both beside each other would undo the narrowing the
            // caller asked for.
            return query
              ? { ...base, passages: view.passages, unmatchedTerms: view.unmatchedTerms }
              : { ...base, compendiumText: view.sections.map(s => s.text).join('\n\n') };
          });
          return {
            content: [{ type: 'text' as const, text: JSON.stringify({ entries: payload, ...(unreadMissing.length ? { missing: unreadMissing } : {}) }) }],
            structuredContent,
          };
        }
        return { content: [{ type: 'text' as const, text: joined }], structuredContent };
      } catch (err) {
        return toolError('Fehler beim Abruf des Kompendiumstextes', err, { json: params.outputFormat === 'json' });
      }
    }),
  });
}
