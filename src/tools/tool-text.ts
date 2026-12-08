/**
 * tool-text.ts - the words a tool advertises, looked up by key.
 *
 * Titles, descriptions and parameter descriptions live in a catalog
 * (`texts/tool-texts.ts`); the schemas, types and annotations stay in the tool
 * modules beside the code that relies on them. A tool module asks
 * `toolText('<tool>.<field>')` at REGISTRATION time, so whatever layers were
 * registered before the server was created are already in effect.
 *
 * Layers: the base catalog first, then every layer passed to
 * `registerTextLayer`, the last one winning per key. A deployment or extension
 * that only wants other words supplies a partial layer; a language pack would
 * be one more layer over the same keys. Two rules keep that possible:
 *   - a variable part is a `{placeholder}` filled by `toolText`, never a
 *     fragment concatenated in code, so a layer can move it within its sentence;
 *   - a layer may use only placeholders the base text has, so no layer can ask
 *     for a value the call site does not pass.
 *
 * Leaf module: imports nothing but the base catalog.
 */

import { TOOL_TEXTS } from '../texts/tool-texts.js';

export type ToolTextKey = keyof typeof TOOL_TEXTS;
export type TextLayer = Partial<Record<ToolTextKey, string>>;
export type TextParams = Readonly<Record<string, string | number>>;

const layers: TextLayer[] = [];

/**
 * Set by the first lookup. A layer registered after that would apply to some
 * tools and not to others - the ones registered earlier already carry the old
 * words - so it is refused instead of half-applied.
 */
let read = false;

const PLACEHOLDER = /\{(\w+)\}/g;

function placeholders(text: string): Set<string> {
  return new Set([...text.matchAll(PLACEHOLDER)].map(m => m[1]!));
}

/** Add a layer of texts over the base catalog. Must run before the first server is created. */
export function registerTextLayer(layer: Record<string, string>): void {
  if (read) {
    throw new Error('Tool texts were already read; register text layers before the MCP server is created.');
  }
  for (const [key, text] of Object.entries(layer)) {
    if (!Object.hasOwn(TOOL_TEXTS, key)) throw new Error(`Unknown tool text key "${key}".`);
    const allowed = placeholders(TOOL_TEXTS[key as ToolTextKey]);
    const extra = [...placeholders(text)].filter(p => !allowed.has(p));
    if (extra.length) throw new Error(`Tool text "${key}" uses placeholders the base text does not have: ${extra.join(', ')}.`);
  }
  layers.push(layer as TextLayer);
}

/** Test seam: drop every layer and allow registering again. */
export function resetTextLayers(): void {
  layers.length = 0;
  read = false;
}

/**
 * The text for `key`, with `{name}` replaced by `params.name`.
 *
 * Only placeholders named in `params` are replaced: descriptions quote JSON
 * shapes such as `{entries:[...]}`, which must pass through untouched.
 */
export function toolText(key: ToolTextKey, params?: TextParams): string {
  read = true;
  let text: string = TOOL_TEXTS[key];
  for (let i = layers.length - 1; i >= 0; i--) {
    const own = layers[i]![key];
    if (own !== undefined) { text = own; break; }
  }
  if (!params) return text;
  return text.replace(PLACEHOLDER, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole);
}
