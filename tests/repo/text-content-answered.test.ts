/**
 * text-content-answered.test.ts – a `/textContent` read with HTTP 200 is an
 * ANSWER only when its body says something about the record: a text, or the
 * repository's own "there is none" (`{"text":null}`). A 200 carrying an HTML
 * login page or a foreign document is no answer, and "kein gespeicherter
 * Volltext" over it is a statement about the material the read does not
 * support.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readNodeTextContent, storedTextAnswered } from '../../src/repo/repo-node-text.js';
import { getContentText } from '../../src/services/content-text.js';
import { connectedClient, installFetchMock, makeNode, type MockResult } from '../fetchMock.js';

const LOGIN_PAGE = '<!DOCTYPE html><html><body><form action="/login">Anmelden</form></body></html>';

function mockText(textContent: MockResult) {
  return installFetchMock((url): MockResult => {
    if (url.includes('/textContent')) return textContent;
    if (url.includes('/metadata')) return { json: { node: makeNode('n1', 'Arbeitsblatt') } };
    return { json: {} };
  });
}

test('the repository saying "no text" is an answer', async () => {
  for (const body of [{ text: null }, { content: null }]) {
    const mock = mockText({ json: body });
    try {
      const read = await readNodeTextContent('n1');
      assert.equal(read.text, null);
      assert.equal(read.none, true, JSON.stringify(body));
      assert.equal(storedTextAnswered(read), true);
    } finally {
      mock.restore();
    }
  }
});

test('a text, even an empty string, is an answer', async () => {
  for (const content of ['Ein Text.', '']) {
    const mock = mockText({ json: { content } });
    try {
      const read = await readNodeTextContent('n1');
      assert.equal(read.text, content);
      assert.equal(storedTextAnswered(read), true);
    } finally {
      mock.restore();
    }
  }
});

test('a 200 with a body that names no text field is no answer', async () => {
  for (const result of [{ text: LOGIN_PAGE }, { json: { error: 'something else' } }, { json: { content: 42 } }] as MockResult[]) {
    const mock = mockText(result);
    try {
      const read = await readNodeTextContent('n1');
      assert.equal(read.status, 200);
      assert.equal(read.text, null);
      assert.equal(read.none, undefined);
      assert.equal(storedTextAnswered(read), false, JSON.stringify(result));
    } finally {
      mock.restore();
    }
  }
});

test('a failed status is never an answer', () => {
  assert.equal(storedTextAnswered({ text: null, status: 503 }), false);
  assert.equal(storedTextAnswered({ text: null, status: 0 }), false);
});

test('get_content_text: a login page under 200 reads as unreadable, not as "no text stored"', async () => {
  const mock = mockText({ text: LOGIN_PAGE });
  try {
    const r = await getContentText('n1', 8000);
    assert.equal(r.reason, 'text_unreadable');
  } finally {
    mock.restore();
  }
});

test('get_content_text: the repository\'s own "none" still reads as "no text stored"', async () => {
  const mock = mockText({ json: { text: null } });
  try {
    const r = await getContentText('n1', 8000);
    assert.equal(r.reason, 'no_text_no_url');
  } finally {
    mock.restore();
  }
});

test('get_node_details: a login page under 200 does not claim the text is absent', async () => {
  const mock = mockText({ text: LOGIN_PAGE });
  const client = await connectedClient();
  try {
    const md = await client.callTool({ name: 'get_node_details', arguments: { nodeId: 'n1', includeTextContent: true } });
    const text = (md.content as Array<{ text: string }>).map(b => b.text).join('\n');
    assert.doesNotMatch(text, /Kein gespeicherter Volltext verfügbar/);
    assert.match(text, /konnte nicht gelesen werden \(keine verwertbare Antwort\)/);

    const json = await client.callTool({
      name: 'get_node_details', arguments: { nodeId: 'n1', includeTextContent: true, outputFormat: 'json' },
    });
    const payload = JSON.parse((json.content as Array<{ text: string }>)[0]!.text) as Record<string, unknown>;
    assert.match(String(payload['textContentError']), /keine verwertbare Antwort/);
  } finally {
    await client.close();
    mock.restore();
  }
});

test('get_node_details: the repository\'s own "none" still says no text is stored', async () => {
  const mock = mockText({ json: { text: null } });
  const client = await connectedClient();
  try {
    const md = await client.callTool({ name: 'get_node_details', arguments: { nodeId: 'n1', includeTextContent: true } });
    const text = (md.content as Array<{ text: string }>).map(b => b.text).join('\n');
    assert.match(text, /Kein gespeicherter Volltext verfügbar/);
  } finally {
    await client.close();
    mock.restore();
  }
});
