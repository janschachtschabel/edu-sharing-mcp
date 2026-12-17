/**
 * disabled-tools.ts – The operator's switch for removing tools from the server.
 *
 * `DISABLED_TOOLS` is a comma/space separated list of tool names. An entry
 * ending in `*` is a prefix pattern, so `delete_*` removes all four delete
 * tools (`delete_content`, `delete_collection`, `delete_collections`,
 * `delete_own_content`).
 * Unlike `DISABLE_UNSAFE_TOOLS` it applies to any tool, safe or not.
 *
 * Leaf module: no project imports, so the rule is testable without a server.
 */

export interface DisabledToolsRule {
  readonly names: ReadonlySet<string>;
  readonly prefixes: readonly string[];
}

/** The pure parse, exported so it can be tested independently of `process.env`. */
export function parseDisabledTools(raw: string | undefined): DisabledToolsRule {
  const entries = (raw ?? '').toLowerCase().split(/[\s,]+/).filter(Boolean);
  const names = new Set<string>();
  const prefixes: string[] = [];
  for (const e of entries) {
    if (e.endsWith('*')) {
      // A bare `*` would remove every tool and leave a server that lists nothing.
      const prefix = e.slice(0, -1);
      if (prefix) prefixes.push(prefix);
    } else {
      names.add(e);
    }
  }
  return { names, prefixes };
}

export function matchesDisabledTools(rule: DisabledToolsRule, name: string): boolean {
  const n = name.toLowerCase();
  return rule.names.has(n) || rule.prefixes.some(p => n.startsWith(p));
}

const rule = parseDisabledTools(process.env['DISABLED_TOOLS']);

/** True when the operator removed this tool via `DISABLED_TOOLS`. */
export function isToolDisabled(name: string): boolean {
  return matchesDisabledTools(rule, name);
}
