/**
 * curation-public.test.ts – "filed, but not visible yet": the sentence and the
 * data a filing preview carries for materials that are not public.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { notPublicNote, withNotPublic } from '../../../src/tools/curation/curation-public.js';
import type { ToolResult } from '../../../src/apps/register.js';

test('notPublicNote: one material, several materials', () => {
  assert.match(notPublicNote(1, 1), /Das Material ist noch nicht öffentlich/);
  assert.match(notPublicNote(2, 5), /^2 der 5 Materialien sind noch nicht öffentlich/);
  assert.match(notPublicNote(1, 1), /submit_content/);
  assert.match(notPublicNote(2, 5), /submit_contents/);
});

const preview = (): ToolResult => ({
  content: [{ type: 'text', text: 'Vorschau' }],
  structuredContent: { confirm: { token: 't', preview: { lines: ['a'] } } },
});

test('withNotPublic: adds the ids to the preview as data, and leaves everything else alone', () => {
  const out = withNotPublic(preview(), ['m1', 'm2']);
  const sc = out.structuredContent as { confirm: { token: string; preview: Record<string, unknown> } };
  assert.deepEqual(sc.confirm.preview['notPublic'], [{ nodeId: 'm1', public: false }, { nodeId: 'm2', public: false }]);
  assert.deepEqual(sc.confirm.preview['lines'], ['a']);
  assert.equal(sc.confirm.token, 't');
});

test('withNotPublic: nothing to say, or no preview to say it in, returns the reply unchanged', () => {
  const p = preview();
  assert.equal(withNotPublic(p, []), p);
  const noPreview: ToolResult = { content: [{ type: 'text', text: 'x' }], structuredContent: { confirm: null } };
  assert.equal(withNotPublic(noPreview, ['m1']), noPreview);
  const plain: ToolResult = { content: [{ type: 'text', text: 'x' }] };
  assert.equal(withNotPublic(plain, ['m1']), plain);
});
