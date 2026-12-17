/**
 * auth/key-material.ts – turn what an operator typed into AUTH_PRIVATE_KEY
 * into a PEM the crypto layer can read, or generate one on request.
 *
 * Two problems this solves, both seen on panel-based hosts (Hostinger Docker
 * Manager, Portainer, …) whose `.env` editors are single-line text fields:
 *
 *   1. A multi-line PEM does not survive the round trip. It arrives as one line
 *      with spaces where the line breaks were, with literal `\n`, base64-encoded,
 *      or as the bare base64 body without the BEGIN/END lines. All of these
 *      carry the same key, so all of them are accepted and rebuilt into a PEM.
 *   2. Generating a key needs a shell and openssl. `AUTH_PRIVATE_KEY=auto`
 *      makes the server do it: the key is generated once, written next to the
 *      access registry (the one writable volume) and read back on every start.
 *
 * What is NOT done: guessing. A value that is none of the shapes above is
 * handed on unchanged, so `createPrivateKey` rejects it and the boot log says
 * the key is unusable — the existing, loud way of being misconfigured.
 */

import { generateKeyPairSync } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { log } from '../server/logger.js';

/** The value that asks the server to generate and keep its own key. */
export const AUTO_KEY = 'auto';

/** Where `auto` keeps the key: beside the registry, in the same volume. */
export function autoKeyPath(registryPath: string): string {
  return join(dirname(registryPath), 'auth-private-key.pem');
}

const PEM_BLOCK = /-----BEGIN ([A-Z0-9 ]+)-----(.*?)-----END \1-----/s;

/** Rebuild a PEM from a label and a base64 body in any whitespace layout. */
function rewrap(label: string, body: string): string {
  const b64 = body.replace(/\s+/g, '');
  const lines = b64.match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

/**
 * Normalise a key value as it may arrive from a `.env` editor. Pure: no I/O,
 * no logging. Returns '' for an empty value.
 */
export function normalizePem(raw: string | undefined): string {
  let value = (raw ?? '').trim();
  if (!value) return '';

  // Surrounding quotes that a panel stored verbatim instead of parsing them.
  if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
    value = value.slice(1, -1).trim();
  }
  // Literal backslash escapes instead of real line breaks.
  value = value.replace(/\\r\\n|\\n|\\r/g, '\n');

  const pem = value.match(PEM_BLOCK);
  if (pem) return rewrap(pem[1]!, pem[2]!);

  // No BEGIN line: either the whole PEM base64-encoded, or the bare body.
  const compact = value.replace(/\s+/g, '');
  if (/^[A-Za-z0-9+/]+=*$/.test(compact)) {
    const decoded = Buffer.from(compact, 'base64').toString('utf8');
    const inner = decoded.match(PEM_BLOCK);
    if (inner) return rewrap(inner[1]!, inner[2]!);
    // A DER key in base64 is the PEM body itself (PKCS#8 = "PRIVATE KEY").
    return rewrap('PRIVATE KEY', compact);
  }
  return value;
}

/** Generate a fresh RSA-2048 key as PKCS#8 PEM — the format openssl genpkey writes. */
export function generatePrivateKeyPem(): string {
  return generateKeyPairSync('rsa', { modulusLength: 2048 })
    .privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}

/**
 * Read the `auto` key, creating it on first use. Returns '' when it can be
 * neither read nor written — the feature then stays off, with the reason logged.
 *
 * An existing file is never replaced, even when it is unreadable as a key:
 * overwriting it would silently invalidate every access block issued under it.
 * The parse step after this reports a broken file loudly instead.
 */
async function loadOrCreateAutoKey(path: string): Promise<string> {
  try {
    return await readFile(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      log.error('auth key file cannot be read', { path, error: (err as Error).message });
      return '';
    }
  }
  const pem = generatePrivateKeyPem();
  try {
    // `wx`: fail instead of overwriting if another process created it meanwhile.
    await writeFile(path, pem, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    log.info('generated a new auth key (AUTH_PRIVATE_KEY=auto) — back up this file together with the registry', { path });
    return pem;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'EEXIST') return readFile(path, 'utf8');
    log.error('auth key could not be generated — the directory is not writable', {
      path,
      error: (err as Error).message,
    });
    return '';
  }
}

/**
 * Resolve AUTH_PRIVATE_KEY into PEM text: '' (off), a normalised PEM, or — for
 * `auto` — the generated and persisted one.
 */
export async function resolveKeyMaterial(raw: string | undefined, autoPath: string): Promise<string> {
  const value = (raw ?? '').trim();
  if (value.toLowerCase() === AUTO_KEY) return normalizePem(await loadOrCreateAutoKey(autoPath));
  return normalizePem(value);
}
