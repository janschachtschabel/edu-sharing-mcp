/**
 * server-identity.ts – the name this server announces.
 *
 * One name serves three audiences: the MCP handshake (`serverInfo.name`, which
 * clients show), the `/health` answer and the `name` field of every log line.
 * It is a leaf module — the logger needs it and may not import configuration
 * that logs in turn.
 *
 * The name is cosmetic for the protocol, so an unusable value falls back to the
 * default instead of failing startup.
 */

export const DEFAULT_SERVER_NAME = 'edu-sharing-mcp';

export const SERVER_VERSION = '2.0.0';

/** Printable, no whitespace, 1–64 characters: it is echoed into logs and JSON. */
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export function resolveServerName(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_SERVER_NAME;
  return NAME_PATTERN.test(trimmed) ? trimmed : DEFAULT_SERVER_NAME;
}

export const SERVER_NAME = resolveServerName(process.env['MCP_SERVER_NAME']);

/**
 * What people call the repository this server reads. Named in the server
 * instructions, the search status line and the login messages — places where a
 * person or a model reads it as the name of the service.
 *
 * It is a deployment setting, not part of the metadata profile: two instances
 * on the same metadata set are still different repositories. The default names
 * the software, which is true of every instance.
 */
export const DEFAULT_REPOSITORY_NAME = 'edu-sharing';

/**
 * Letters, digits, spaces and a few punctuation marks, 1–60 characters. The
 * value lands in the server instructions, where a line break would let a
 * configuration value start a paragraph of its own.
 */
const REPOSITORY_NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} .,'&()_-]{0,59}$/u;

function validRepositoryName(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed && REPOSITORY_NAME_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function resolveRepositoryName(raw: string | undefined): string {
  return validRepositoryName(raw) ?? DEFAULT_REPOSITORY_NAME;
}

/**
 * Other names people use for the same repository, comma separated. A request
 * that says "leg das bei WLO an" must reach this server even when it announces
 * itself as WirLernenOnline. Invalid entries and repeats of the name are dropped;
 * at most five are kept.
 */
export function resolveRepositoryAliases(raw: string | undefined, name: string): string[] {
  const seen = new Set([name.toLowerCase()]);
  const out: string[] = [];
  for (const part of (raw ?? '').split(',')) {
    const alias = validRepositoryName(part);
    if (!alias || seen.has(alias.toLowerCase())) continue;
    seen.add(alias.toLowerCase());
    out.push(alias);
    if (out.length === 5) break;
  }
  return out;
}

export const REPOSITORY_NAME = resolveRepositoryName(process.env['REPOSITORY_NAME']);

export const REPOSITORY_ALIASES = resolveRepositoryAliases(process.env['REPOSITORY_ALIASES'], REPOSITORY_NAME);
