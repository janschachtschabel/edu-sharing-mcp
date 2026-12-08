import { test } from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_SERVER_NAME, resolveServerName } from '../../src/server/server-identity.js';
import { connectedClient } from '../fetchMock.js';

test('resolveServerName defaults when unset or blank', () => {
  assert.equal(resolveServerName(undefined), DEFAULT_SERVER_NAME);
  assert.equal(resolveServerName(''), DEFAULT_SERVER_NAME);
  assert.equal(resolveServerName('   '), DEFAULT_SERVER_NAME);
});

test('resolveServerName accepts a plain identifier and trims it', () => {
  assert.equal(resolveServerName('wlo-mcp'), 'wlo-mcp');
  assert.equal(resolveServerName('  my.server_1 '), 'my.server_1');
});

test('resolveServerName rejects names that are not safe to echo', () => {
  assert.equal(resolveServerName('two words'), DEFAULT_SERVER_NAME);
  assert.equal(resolveServerName('a\nb'), DEFAULT_SERVER_NAME);
  assert.equal(resolveServerName('x'.repeat(65)), DEFAULT_SERVER_NAME);
  assert.equal(resolveServerName('-leading'), DEFAULT_SERVER_NAME);
});

test('the handshake announces the neutral default name', async () => {
  const client = await connectedClient();
  try {
    assert.equal(client.getServerVersion()?.name, DEFAULT_SERVER_NAME);
  } finally { await client.close(); }
});
