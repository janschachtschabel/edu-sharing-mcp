/**
 * metrics.test.ts – counters and histograms in the Prometheus text format, and
 * what is counted where: HTTP requests by route class, tool calls by tool and
 * outcome, tool errors by code, repository calls by how they ended. Label
 * values come from this server's code, never from the caller.
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  count, observe, renderMetrics, resetMetricsForTest, toolErrorCode, METRIC_PREFIX,
} from '../../src/server/metrics.js';
import { ERROR_CODES } from '../../src/services/failure-code.js';
import { repoFetch } from '../../src/repo/repo-fetch.js';
import { REPOSITORY_URL } from '../../src/repo/repo-config.js';
import { connectedClient, installFetchMock } from '../fetchMock.js';

beforeEach(() => resetMetricsForTest());

const P = METRIC_PREFIX;

test('the prefix is neutral: no instance name in a metric', () => {
  assert.equal(P, 'edusharing_mcp_');
});

test('the metrics text: counters with labels, escaped, with HELP and TYPE', () => {
  count(`${P}http_requests_total`, { route: 'mcp', status: '200' });
  count(`${P}http_requests_total`, { route: 'mcp', status: '200' });
  count(`${P}http_requests_total`, { route: 'api', status: '429' });
  count(`${P}tool_calls_total`, { tool: 'we"ird\\na\nme', outcome: 'ok' });
  const text = renderMetrics();
  assert.match(text, new RegExp(`^# HELP ${P}http_requests_total .+$`, 'm'));
  assert.match(text, new RegExp(`^# TYPE ${P}http_requests_total counter$`, 'm'));
  assert.match(text, new RegExp(`^${P}http_requests_total\\{route="mcp",status="200"\\} 2$`, 'm'));
  assert.match(text, new RegExp(`^${P}http_requests_total\\{route="api",status="429"\\} 1$`, 'm'));
  assert.ok(text.includes('tool="we\\"ird\\\\na\\nme"'), text);
  assert.ok(text.endsWith('\n'));
});

test('a duration is a HISTOGRAM: cumulative buckets, +Inf equal to the count', () => {
  observe(`${P}tool_duration_seconds`, { tool: 'search_all' }, 0.25);
  observe(`${P}tool_duration_seconds`, { tool: 'search_all' }, 0.5);
  observe(`${P}tool_duration_seconds`, { tool: 'search_all' }, 45);
  observe(`${P}http_request_duration_seconds`, { route: 'mcp' }, 700);
  const text = renderMetrics();
  assert.match(text, new RegExp(`^# TYPE ${P}tool_duration_seconds histogram$`, 'm'));
  const bucket = (le: string) =>
    Number(new RegExp(`^${P}tool_duration_seconds_bucket\\{tool="search_all",le="${le}"\\} (\\d+)$`, 'm').exec(text)?.[1]);
  // A value ON a boundary belongs to that bucket (`le` = less or equal).
  assert.equal(bucket('0.1'), 0);
  assert.equal(bucket('0.25'), 1);
  assert.equal(bucket('0.5'), 2);
  assert.equal(bucket('30'), 2);
  assert.equal(bucket('60'), 3);
  assert.equal(bucket('\\+Inf'), 3);
  assert.match(text, new RegExp(`^${P}tool_duration_seconds_sum\\{tool="search_all"\\} 45\\.75$`, 'm'));
  assert.match(text, new RegExp(`^${P}tool_duration_seconds_count\\{tool="search_all"\\} 3$`, 'm'));
  assert.match(text, new RegExp(`^${P}http_request_duration_seconds_bucket\\{route="mcp",le="60"\\} 0$`, 'm'));
  assert.match(text, new RegExp(`^${P}http_request_duration_seconds_bucket\\{route="mcp",le="\\+Inf"\\} 1$`, 'm'));
});

test('an undeclared metric throws rather than appearing without HELP and TYPE', () => {
  assert.throws(() => count(`${P}made_up_total`));
  assert.throws(() => observe(`${P}http_requests_total`, {}, 1), 'a counter is not a histogram');
});

test('the error-code label: a contract code, "other" for anything else, "uncoded" for none', () => {
  assert.equal(toolErrorCode({ content: [] }), null, 'a success counts nothing');
  for (const code of ERROR_CODES) {
    assert.equal(toolErrorCode({ isError: true, structuredContent: { error: { code } } }), code);
  }
  assert.equal(toolErrorCode({ isError: true, structuredContent: { error: { code: 'made-up\n' } } }), 'other');
  assert.equal(toolErrorCode({ isError: true, content: [] }), 'uncoded');
});

test('tool calls are counted by tool and outcome, errors also by code', async () => {
  const mock = installFetchMock(() => ({ status: 503, json: {} }));
  const client = await connectedClient();
  try {
    await client.callTool({ name: 'lookup_vocabulary', arguments: { vocabulary: 'license' } });
    await client.callTool({ name: 'search_content', arguments: { query: 'Optik' } });
  } finally { await client.close(); mock.restore(); }
  const text = renderMetrics();
  assert.match(text, new RegExp(`^${P}tool_calls_total\\{tool="lookup_vocabulary",outcome="ok"\\} 1$`, 'm'), text);
  assert.match(text, new RegExp(`^${P}tool_calls_total\\{tool="search_content",outcome="error"\\} 1$`, 'm'));
  assert.match(text, new RegExp(`^${P}tool_errors_total\\{tool="search_content",code="upstream_busy"\\} 1$`, 'm'));
  assert.match(text, new RegExp(`^${P}tool_duration_seconds_count\\{tool="lookup_vocabulary"\\} 1$`, 'm'));
});

test('repository calls are counted by how they ended — other hosts not at all', async () => {
  let n = 0;
  const mock = installFetchMock(() => {
    n++;
    if (n === 1) return { json: {} };
    if (n === 2) return { status: 503, json: {} };
    throw new TypeError('fetch failed');
  });
  try {
    await repoFetch(`${REPOSITORY_URL}/rest/a`);
    await repoFetch(`${REPOSITORY_URL}/rest/b`);
    await assert.rejects(repoFetch(`${REPOSITORY_URL}/rest/c`));
    await repoFetch('https://de.wikipedia.org/x').catch(() => undefined);
  } finally { mock.restore(); }
  const text = renderMetrics();
  assert.match(text, new RegExp(`^${P}upstream_requests_total\\{outcome="2xx"\\} 1$`, 'm'), text);
  assert.match(text, new RegExp(`^${P}upstream_requests_total\\{outcome="5xx"\\} 1$`, 'm'));
  assert.match(text, new RegExp(`^${P}upstream_requests_total\\{outcome="error"\\} 1$`, 'm'), 'only the repository is counted');
  assert.match(text, new RegExp(`^${P}upstream_duration_seconds_count\\{outcome="2xx"\\} 1$`, 'm'));
});
