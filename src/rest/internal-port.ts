/**
 * internal-port.ts – the operator's three paths on a port of their own.
 *
 * `GET /health`, `GET /ready`, `GET /metrics` — and nothing else. With
 * `INTERNAL_PORT` set, a second listener serves them where the platform's
 * probes and the scraper reach it and the public proxy does not. It is an
 * ADDITION: the same paths stay on the public port — unless
 * `INTERNAL_PATHS_PUBLIC=0`, which leaves `/ready` and `/metrics` to this port
 * alone (`/health` stays public for a liveness probe).
 *
 * Deliberately not a mode of `createHttpRequestHandler`: that handler carries
 * CORS, budgets, the credential scope and the request counters, none of which
 * belong on a port only the cluster talks to — and a probe every few seconds
 * would otherwise be the loudest series in the request counter.
 *
 * `/metrics` needs no token here unless one is configured: who can reach this
 * port is decided by the network, which is the point of having it. With
 * `METRICS_TOKEN` set the token is asked for on both ports alike.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import { log } from '../server/logger.js';
import { parseRequestUrl } from '../server/request-url.js';
import { applyBaselineHeaders } from '../server/response-headers.js';
import { HEALTH_PATH, writeHealth } from './health.js';
import { METRICS_PATH, handleMetrics, writeMetrics } from './metrics-route.js';
import { handleReady, READY_PATH } from './ready.js';

/** Whether a second listener opens: only on a port of its own — on `PORT` itself the paths are there anyway. */
export function internalPortIsOpen(port: number, internalPort: number): boolean {
  return internalPort > 0 && internalPort !== port;
}

/**
 * `INTERNAL_BIND_ADDR`: the interface the internal port listens on. Unset means
 * every interface, because a probe from another container or the kubelet does
 * not arrive on loopback.
 */
export function resolveInternalBind(raw: string | undefined): string | undefined {
  return raw?.trim() || undefined;
}

function isLoopbackBind(addr: string | undefined): boolean {
  if (!addr) return false; // unset = all interfaces
  const host = addr.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

/**
 * The startup warning for an internal port whose `/metrics` anyone on the
 * network can read, or null. "The network decides who reaches this port" is
 * the design — and true only where somebody arranged it; with a published
 * container port it is the internet.
 */
export function internalPortExposure(opts: { bindAddr?: string; metricsToken?: string }): string | null {
  if (opts.metricsToken || isLoopbackBind(opts.bindAddr)) return null;
  return 'INTERNAL_PORT serves /metrics WITHOUT a token on '
    + (opts.bindAddr ? `the interface ${opts.bindAddr}` : 'every interface')
    + ' — whoever reaches that port reads the counters. Make sure only the cluster can '
    + '(no published port), or set METRICS_TOKEN, or bind it with INTERNAL_BIND_ADDR.';
}

export function createInternalHandler(opts: { metricsToken?: string } = {}) {
  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    applyBaselineHeaders(res);
    const path = parseRequestUrl(req.url)?.pathname;
    if (req.method === 'GET' && path === HEALTH_PATH) return writeHealth(res);
    if (req.method === 'GET' && path === READY_PATH) return handleReady(res);
    if (req.method === 'GET' && path === METRICS_PATH) {
      return opts.metricsToken ? handleMetrics(req, res, opts.metricsToken) : writeMetrics(res);
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not found' }));
  };
  // node:http does not await a listener: a throw in here would be an unhandled
  // rejection — over a probe.
  return (req: IncomingMessage, res: ServerResponse): void => {
    answer(req, res).catch((err: unknown) => {
      log.error('internal port handler failed', { error: err instanceof Error ? err.message : String(err) });
      if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal error' }));
    });
  };
}
