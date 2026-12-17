/**
 * key-material.test.ts – AUTH_PRIVATE_KEY as it arrives from a `.env` editor,
 * and AUTH_PRIVATE_KEY=auto.
 *
 * Panel editors (Hostinger Docker Manager & co.) are single-line fields, so a
 * PEM lands flattened, escaped or encoded. Every such shape of the SAME key must
 * yield a key the crypto layer accepts; `auto` must generate exactly once and
 * never replace an existing file (that would void every issued block).
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { autoKeyPath, normalizePem, resolveKeyMaterial } from '../../src/auth/key-material.js';
import { resolveAccessSupport } from '../../src/auth/access-setup.js';

const PEM = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const BODY = PEM.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, '');
const der = (pem: string) => createPrivateKey(pem).export({ type: 'pkcs8', format: 'der' });

function dir(t: { after: (fn: () => void) => void }): string {
  const d = mkdtempSync(join(tmpdir(), 'key-material-'));
  t.after(() => rmSync(d, { recursive: true, force: true }));
  return d;
}

test('every shape a .env editor leaves of the same key yields that key', () => {
  const shapes: Record<string, string> = {
    'real line breaks': PEM,
    'quoted': `"${PEM}"`,
    'literal \\n': PEM.trim().replace(/\n/g, '\\n'),
    'spaces instead of line breaks': PEM.trim().replace(/\n/g, ' '),
    'CRLF': PEM.replace(/\n/g, '\r\n'),
    'whole PEM base64-encoded': Buffer.from(PEM).toString('base64'),
    'bare base64 body': BODY,
  };
  for (const [name, value] of Object.entries(shapes)) {
    assert.deepEqual(der(normalizePem(value)), der(PEM), name);
  }
});

test('an empty value stays empty and junk is passed on to be rejected loudly', () => {
  assert.equal(normalizePem(undefined), '');
  assert.equal(normalizePem('   '), '');
  assert.throws(() => createPrivateKey(normalizePem('not a key at all!')));
});

test('auto generates a key once, keeps it, and reuses it on the next start', async (t) => {
  const path = autoKeyPath(join(dir(t), 'access-registry.json'));
  const first = await resolveKeyMaterial('auto', path);
  assert.ok(existsSync(path), 'the generated key must be persisted');
  assert.doesNotThrow(() => createPrivateKey(first));
  const second = await resolveKeyMaterial('AUTO', path);
  assert.deepEqual(der(second), der(first), 'a restart must not change the key');
});

test('auto never replaces an existing key file', async (t) => {
  const path = autoKeyPath(join(dir(t), 'access-registry.json'));
  writeFileSync(path, PEM);
  assert.deepEqual(der(await resolveKeyMaterial('auto', path)), der(PEM));
  assert.equal(readFileSync(path, 'utf8'), PEM);
});

test('auto switches the access-block feature on end to end', async (t) => {
  const registryPath = join(dir(t), 'access-registry.json');
  const support = await resolveAccessSupport({ key: 'auto', registryPath });
  assert.ok(support, 'auto must enable the feature');
  assert.ok(support.keys.publicKeyPem.includes('BEGIN PUBLIC KEY'));
});

test('a flattened key switches the feature on too', async (t) => {
  const registryPath = join(dir(t), 'access-registry.json');
  const support = await resolveAccessSupport({ key: PEM.trim().replace(/\n/g, ' '), registryPath });
  assert.ok(support);
});
