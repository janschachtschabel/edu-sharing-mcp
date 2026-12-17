/**
 * tools/curation/curation-tree.ts – create_collection_tree.
 *
 * One approval for a whole tree. The preview names every node and what will
 * happen to it, and the key binds to exactly those lines (`ChangeSet.items`).
 * Execution is time-budgeted (`plan-runner.ts`); an unfinished plan hands back a
 * continuation key, and either key may be presented again by the same identity:
 * it continues or replays the result, never creates twice. The rules of the
 * plan, the walk and the step live in `services/write/collection-tree.ts`.
 */

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

import { buildChangeSet, displayValue } from '../../services/write/change-set.js';
import { requireWrite } from '../../services/write/credential-gate.js';
import { readFilingTarget } from '../../services/write/create-filing.js';
import {
  TREE_MAX_DEPTH, TREE_MAX_NODES, findExisting, flattenTree, treeStep, type OnExisting, type TreeInput, type TreeItem,
  type TreeMetadata,
} from '../../services/write/collection-tree.js';
import { WRITABLE_FIELDS } from '../../services/write/fields.js';
import type { ItemState, PlanReport, StoredPlan } from '../../services/write/plan-runner.js';
import { flattenText, sanitizeText } from '../../text/text-sanitize.js';
import type { ToolResult } from '../../apps/register.js';
import { errorText, previewReply, rejectionReply, registerCurationTool, type WriteAuthChallenge } from './curation-shared.js';
import { MAX_KEYWORDS, UNWRITABLE_PARAMS } from './curation-fields.js';
import { planItemLabel, planReply } from './curation-plan-reply.js';
import { canonicalArgs, runPlannedCall } from './curation-plan.js';
import { hideParams } from '../profile-params.js';
import { toolText } from '../tool-text.js';

const KIND = 'collection-tree';
const MAX_CHILDREN = 15;

const STATUS_LABEL: Record<string, string> = {
  created: 'angelegt', existing: 'war schon vorhanden', unverified: 'angelegt, aber nicht vollständig bestätigt',
  failed: 'nicht angelegt', pending: 'offen',
};
const CODE_LABEL: Record<string, string> = {
  parent_failed: 'Elternsammlung fehlt', exists: 'gibt es schon', timeout: 'Antwort kam nicht rechtzeitig',
  not_checked: 'Unterordner nicht lesbar', forbidden: 'keine Berechtigung',
  order_not_set: 'die Reihenfolge dieser Ebene ließ sich nicht setzen',
};
// `status — Hinweis`: the line form this tool answers in.
const label = (s: ItemState) => planItemLabel(s, STATUS_LABEL, CODE_LABEL, { noteAfterDash: true });

function answer(plan: StoredPlan<TreeItem>, report: PlanReport, parentId: string): ToolResult {
  return planReply(
    `Sammlungsbaum unter ${sanitizeText(parentId)}:`, report, plan.expiresAt,
    plan.items.map(i => ({ id: { path: i.key }, text: i.key, state: plan.state.get(i.key)! })), label,
  );
}

/**
 * One preview line — part of what the token binds to, so the description goes
 * in WHOLE (`flattenText`, never the capping `sanitizeText`): two descriptions
 * sharing their first 120 characters would otherwise share a key.
 */
function stepLine(item: TreeItem, existingId: string | undefined): string {
  if (existingId) {
    // An existing collection is taken as it is: nothing of this node is written there.
    const unset = [...(item.description ? ['Beschreibung'] : []), ...Object.keys(item.extra ?? {}).map(labelOf)];
    return `${item.key}: vorhanden (${existingId}), wird übernommen`
      + (unset.length ? ` — bleibt unverändert, dort NICHT gesetzt: ${unset.join(', ')}` : '');
  }
  return `${item.key}: anlegen${item.description ? ` — Beschreibung: „${flattenText(item.description)}“` : ''}${extraText(item)}`;
}

const labelOf = (property: string) => WRITABLE_FIELDS[property]?.label ?? property;

/** The metadata of one node as a person can check it: labels, not URIs — and all of it, because it is what is sent. */
function extraText(item: TreeItem): string {
  return Object.entries(item.extra ?? {})
    .map(([property, values]) => ` — ${labelOf(property)}: ${values.map(v => `„${flattenText(displayValue(property, v))}“`).join(', ')}`)
    .join('');
}

/** The per-node metadata parameters of this tool, in schema order. */
const METADATA_PARAMS = ['discipline', 'educationalContext', 'keywords'] as const;

/**
 * Depth 4 spelled out level by level: a recursive schema has no depth bound a
 * client can see. `strict` on every level makes a misspelt field an error
 * instead of being stripped in silence. A metadata parameter the profile cannot
 * write is left out of the schema and the levels stay open instead, so a value
 * sent for it anyway reaches the handler and is refused by name
 * (`hiddenGiven`); the depth is then bounded by `flattenTree`.
 */
export function treeSchemas(unwritable: ReadonlySet<string> = UNWRITABLE_PARAMS) {
  const labels = z.union([z.string().min(1).max(200), z.array(z.string().min(1).max(200)).max(20)]).optional();
  const { inputSchema: metadata, hiddenParams } = hideParams({
    discipline: labels.describe(toolText('create_collection_tree.param.discipline')),
    educationalContext: labels.describe(toolText('create_collection_tree.param.educationalContext')),
    keywords: z.array(z.string().min(1).max(200)).max(MAX_KEYWORDS).optional()
      .describe(toolText('create_collection_tree.param.keywords')),
  }, unwritable);
  const open = hiddenParams.length > 0;
  const finish = <T extends z.ZodRawShape>(shape: T) => (open ? z.object(shape).passthrough() : z.object(shape).strict());
  const node = { title: z.string().min(1).max(200), description: z.string().max(2000).optional(), ...metadata };
  const level4 = finish(node);
  const level3 = finish({ ...node, children: z.array(level4).max(MAX_CHILDREN).optional() });
  const level2 = finish({ ...node, children: z.array(level3).max(MAX_CHILDREN).optional() });
  const level1 = finish({ ...node, children: z.array(level2).max(MAX_CHILDREN).optional() });
  return { level1, shared: finish(metadata), names: METADATA_PARAMS.filter(p => !hiddenParams.includes(p)) };
}

/** Reasons for every metadata parameter given somewhere in the input that the profile cannot write. */
export function hiddenGiven(
  tree: TreeInput[], shared: Record<string, unknown>, unwritable: ReadonlySet<string> = UNWRITABLE_PARAMS,
): string[] {
  const given = new Set<string>();
  const visit = (node: Record<string, unknown>) => {
    for (const p of unwritable) if (node[p] !== undefined && node[p] !== null) given.add(p);
  };
  visit(shared);
  const walk = (nodes: TreeInput[]) => nodes.forEach(n => { visit(n as unknown as Record<string, unknown>); walk(n.children ?? []); });
  walk(tree);
  return [...given].map(p =>
    `„${p}“ kann auf diesem Repository nicht geschrieben werden: das Metadatenprofil gibt das Feld nicht zum Schreiben frei.`);
}

export function registerCurationTreeTools(server: McpServer, challenge: WriteAuthChallenge): void {
  const { level1, shared, names } = treeSchemas();
  registerCurationTool(server, challenge, {
    name: 'create_collection_tree',
    title: toolText('create_collection_tree.title'),
    description: toolText('create_collection_tree.description', {
      nodeMetadata: names.join(', '), maxChildren: String(MAX_CHILDREN), maxDepth: String(TREE_MAX_DEPTH),
      maxNodes: String(TREE_MAX_NODES),
    }),
    inputSchema: {
      parentCollectionId: z.string().min(1).max(200).describe(toolText('create_collection_tree.param.parentCollectionId')),
      tree: z.array(level1).min(1).max(MAX_CHILDREN).describe(toolText('create_collection_tree.param.tree', {
        nodeMetadata: names.join(', '), maxDepth: String(TREE_MAX_DEPTH),
      })),
      shared: shared.optional().describe(toolText('create_collection_tree.param.shared')),
      onExisting: z.enum(['merge', 'fail']).optional().default('merge').describe(toolText('create_collection_tree.param.onExisting')),
      confirmToken: z.string().max(200).optional().describe(toolText('create_collection_tree.param.confirmToken')),
      continuationToken: z.string().max(200).optional().describe(toolText('create_collection_tree.param.continuationToken')),
    },
    // The same tree again finds every collection `existing` (merge) or is refused (fail): nothing is created.
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    handler: async (params) => {
      requireWrite();
      const parentId = String(params['parentCollectionId']).trim();
      const onExisting = (params['onExisting'] ?? 'merge') as OnExisting;
      const tree = params['tree'] as TreeInput[];
      const sharedMetadata = (params['shared'] ?? {}) as TreeMetadata;
      const hidden = hiddenGiven(tree, sharedMetadata as Record<string, unknown>);
      if (hidden.length) return rejectionReply(hidden);
      const flat = flattenTree(tree, sharedMetadata);
      if (!flat.ok) return rejectionReply(flat.reasons, flat.candidates.length ? { candidates: flat.candidates } : {});
      const items = flat.items;
      return runPlannedCall<TreeItem>({
        kind: KIND, params,
        // Everything the plan was built from — a key presented with other
        // arguments is not this plan.
        args: canonicalArgs([parentId, onExisting, items.map(i => [i.key, i.description ?? '', i.extra ?? {}])]),
        step: (plan) => treeStep(parentId, plan, onExisting),
        answer: (plan, report) => answer(plan, report, parentId),
        prepare: async () => {
          const target = await readFilingTarget(parentId);
          if (!target.ok) {
            // The id came from the caller and this text goes to the model: sanitized, like every echoed id.
            return { reply: target.reason === 'not_found'
              ? errorText('not_found', `Die Elternsammlung ${sanitizeText(parentId)} wurde nicht gefunden.`)
              : errorText('not_a_collection', `${sanitizeText(parentId)} ist keine Sammlung.`) };
          }
          if (target.target.readOnly) {
            return { reply: errorText('forbidden', `An der Elternsammlung „${sanitizeText(target.target.title)}“ darf diese Anmeldung nicht schreiben — `
              + 'darunter lässt sich nichts anlegen. Es wurde nichts geändert.') };
          }
          const walk = await findExisting(parentId, items);
          if (!walk.ok) {
            return { reply: errorText('upstream_error', `Die Unterordner von ${sanitizeText(walk.unreadable)} ließen sich nicht lesen. Ohne diesen Blick kann `
              + '„anlegen“ eine Dublette sein — es wurde nichts geändert. Bitte später erneut versuchen.') };
          }
          if (onExisting === 'fail' && walk.existing.size) {
            return { reply: rejectionReply([...walk.existing].map(([path, id]) =>
              `„${path}“ gibt es schon (${id}). Mit onExisting: merge wird sie übernommen.`)) };
          }
          const created = items.filter(i => !walk.existing.has(i.key)).length;
          const cs = buildChangeSet(parentId, 'collection', {}, {}, {
            action: `Legt unter „${sanitizeText(target.target.title)}“ (${parentId}) ${created} Sammlungen an; `
              + `${items.length - created} vorhandene werden übernommen. Neue Untersammlungen stehen danach in der hier genannten `
              + 'Reihenfolge hinter den schon vorhandenen ihrer Elternsammlung:',
            items: items.map(i => stepLine(i, walk.existing.get(i.key))),
          });
          const initial = new Map<string, ItemState>(
            [...walk.existing].map(([path, nodeId]) => [path, { status: 'existing', nodeId }]),
          );
          return { draft: { cs, items, initial, preview: () => previewReply(cs, 'Zum Anlegen bitte bestätigen.') } };
        },
        context: 'Fehler beim Anlegen des Sammlungsbaums',
        whatIsOpen: 'Ob schon Sammlungen angelegt wurden',
      });
    },
  });
}
