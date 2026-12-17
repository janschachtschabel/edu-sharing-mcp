/**
 * live/delete-own.test.ts – delete_own_content against staging. Proves the
 * repository answers what the offline fake assumes: `-me-` names the account
 * and the home, a fresh upload's creator is that account and its primary
 * parent the home, filing it into a collection records a usage, and the
 * delete ends in 404.
 *
 * Test instances only (`requireLiveTarget`), own throwaway nodes, every one removed.
 * The configured account is used as a PERSONAL login here — "own" needs one.
 * The home-folder path (a record inside a plain folder of the home) is covered
 * offline only: there is no folder-creating write on this branch.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runWithCredential, type RepoCredential } from '../../src/auth/credential.js';
import { readNodeMetadata } from '../../src/repo/repo-node.js';
import { createContentNode, deleteContentNode } from '../../src/services/write/nodes-lifecycle.js';
import { addToCollection, createCollection, deleteCollection } from '../../src/services/write/collections.js';
import { deleteOwn, resolveOwnDeletions } from '../../src/services/write/delete-own.js';
import { requireLiveTarget, runStamp } from './guard.js';
import { markdownFile } from './fixtures.js';

function personal(): RepoCredential {
  const user = process.env['SERVICE_USER'] ?? '';
  const password = process.env['SERVICE_PASSWORD'] ?? '';
  return { header: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`, label: user, source: 'user' };
}

async function record(title: string): Promise<string> {
  const file = markdownFile(title, `# ${title}\n\nWegwerf-Datei des Live-Tests — darf gelöscht werden.\n`);
  const made = await createContentNode({ 'cclom:title': [title] }, { mode: 'user', file });
  if (made.status !== 'created') assert.fail(`Anlegen abgelehnt: ${JSON.stringify(made)}`);
  return made.nodeId;
}

test('an own record in the home is deleted; one filed into a collection stays in_use; the collection stays', async () => {
  requireLiveTarget();
  await runWithCredential(personal(), async () => {
    const created: string[] = [];
    let collectionId = '';
    try {
      const flat = await record(`MCP-Eigen flach ${runStamp}`);
      created.push(flat);
      const used = await record(`MCP-Eigen verwendet ${runStamp}`);
      created.push(used);
      const collection = await createCollection(null, { title: `MCP-Eigen Sammlung ${runStamp}` });
      if (collection.status !== 'created') assert.fail(`Sammlung abgelehnt: ${JSON.stringify(collection)}`);
      collectionId = collection.nodeId;
      assert.equal((await addToCollection(collectionId, used)).status, 'ok');

      const resolved = await resolveOwnDeletions([flat, used, collectionId]);
      assert.ok(resolved, 'who is asking and the home were readable');
      assert.deepEqual(
        Object.fromEntries(resolved.items.map(i => [i.nodeId, i.kept ?? 'ok'])),
        { [flat]: 'ok', [used]: 'in_use', [collectionId]: 'is_a_collection' },
      );

      const outcome = await deleteOwn(flat, resolved.own);
      assert.equal(outcome.status, 'deleted', JSON.stringify(outcome));
      assert.equal((await readNodeMetadata(flat, ['cm:name'])).status, 404, 'the record is gone');
      assert.equal((await readNodeMetadata(used, ['cm:name'])).status, 200, 'the used record survives');
    } finally {
      // Runs even when an assertion failed; deleting what is already gone is ignored.
      if (collectionId) await deleteCollection(collectionId);
      for (const id of created) await deleteContentNode(id);
    }
  });
});
