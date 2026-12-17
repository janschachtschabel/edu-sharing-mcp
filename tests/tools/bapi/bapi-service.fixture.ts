/**
 * bapi-service.fixture.ts – run by tools-bapi-flows.test.ts in a child process
 * WITH `ALLOW_SERVICE_WRITES=1` (read once at module load). Not a test file.
 *
 * The write gate lets the service account through here; the flow tools must
 * still refuse it, because through the proxy it would read everybody's jobs.
 * Prints one JSON line.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { applyReadOnlyToolDefaults } from '../../../src/apps/tool-defaults.js';
import { setServiceCredentialForTest } from '../../../src/auth/credential.js';
import { registerBapiFlowTools } from '../../../src/tools/bapi/bapi-flows.js';
import { installFetchMock } from '../../fetchMock.js';

setServiceCredentialForTest({ header: 'Basic c2VydmljZTpwdw==', label: 'dienst', source: 'service' });
let calls = 0;
const mock = installFetchMock(() => { calls++; return { json: [] }; });
const server = new McpServer({ name: 'test', version: '0.0.0' });
applyReadOnlyToolDefaults(server);
registerBapiFlowTools(server, 'Bearer error="invalid_request"');
const [ct, st] = InMemoryTransport.createLinkedPair();
const c = new Client({ name: 'fixture', version: '0.0.0' });
await Promise.all([server.connect(st), c.connect(ct)]);
const out: Record<string, { code?: string; reason?: string; challenge: boolean }> = {};
for (const name of ['list_flows', 'flow_status', 'cancel_flow']) {
  const r = await c.callTool({ name, arguments: name === 'list_flows' ? {} : { jobId: 'job-1' } });
  const error = (r.structuredContent as { error?: { code?: string; reason?: string } } | undefined)?.error;
  out[name] = { code: error?.code, reason: error?.reason, challenge: Boolean((r as { _meta?: Record<string, unknown> })._meta?.['mcp/www_authenticate']) };
}
await c.close();
mock.restore();
console.log(JSON.stringify({ out, calls }));
