/**
 * services/repo-features.ts – which optional endpoints the configured
 * repository has.
 *
 * A repository version either offers an endpoint or it does not, and the
 * answer cannot be read from configuration, so it is asked once per process
 * with a request that writes nothing. Both probes below share one shape: the
 * endpoint answers 400 where it exists (the probe names something it refuses
 * on purpose) and 404 where the route is missing. Those two answers are final
 * and cached. Any other answer, a timeout or a lost connection says nothing
 * about the repository: it counts as "not available" for this call only and is
 * asked again next time.
 */

import { BASE_URL } from '../repo/repo-config.js';
import { repoFetch } from '../repo/repo-fetch.js';
import { log } from '../server/logger.js';

/** One availability question, answered by a read that writes nothing. */
interface Probe {
  /** Forget the cached answer. */
  reset: () => void;
  ask: () => Promise<boolean>;
}

function createProbe(name: string, url: () => string): Probe {
  let available: boolean | undefined;
  let probing: Promise<boolean> | undefined;
  return {
    reset() {
      available = undefined;
      probing = undefined;
    },
    ask() {
      if (available !== undefined) return Promise.resolve(available);
      probing ??= (async () => {
        try {
          const res = await repoFetch(url(), { headers: { Accept: 'application/json' } });
          if (res.status === 400) return (available = true);
          if (res.status === 404) return (available = false);
          log.warn('repository probe: unexpected answer', { endpoint: name, status: res.status });
          return false;
        } catch (err) {
          log.warn('repository probe: no answer', { endpoint: name, error: err instanceof Error ? err.message : String(err) });
          return false;
        } finally {
          probing = undefined;
        }
      })();
      return probing;
    },
  };
}

/** `-root-` is no collection to read a tree of: 400 where the endpoint exists, 404 where it does not. */
const treeProbe = createProbe('collection tree endpoint',
  () => `${BASE_URL}/collection/v1/collections/-home-/-root-/tree`);

/**
 * The node id of the content probe. It names no node: the property check
 * precedes the lookup, so no real node is needed and nothing is read.
 */
const NO_NODE = '00000000-0000-0000-0000-000000000000';

/**
 * The content endpoint accepts exactly one property name per instance, so a
 * different one (`cm:title`) is refused with 400 where the route exists and
 * the route answers 404 where it does not.
 */
const contentProbe = createProbe('property content endpoint',
  () => `${BASE_URL}/node/v1/nodes/-home-/${NO_NODE}/property/content?property=cm:title`);

/** Forget the tree-endpoint answer, so the next call asks the repository again. */
export function _resetTreeEndpointProbe(): void {
  treeProbe.reset();
}

/** Forget the content-endpoint answer, so the next call asks the repository again. */
export function _resetContentStoreProbe(): void {
  contentProbe.reset();
}

/** Does the configured repository have the collection tree endpoint (one request, one transaction)? */
export function treeEndpointAvailable(): Promise<boolean> {
  return treeProbe.ask();
}

/**
 * Does the configured repository keep content properties behind
 * `…/property/content`? Where it does, a collection's running text lives there.
 */
export function contentStoreAvailable(): Promise<boolean> {
  return contentProbe.ask();
}
