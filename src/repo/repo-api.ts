/**
 * repo-api.ts – Barrel for the WLO / edu-sharing REST client.
 *
 * The client is split by responsibility so each file has one reason to change,
 * while this barrel preserves the public surface — callers keep importing from
 * `./repo-api.js`:
 *   - `repo-config.ts` — resolved env config, shared node/response types, the
 *     timeout-enforcing `repoFetch`, `HEADERS`, `DISPLAY_PROPS` + `propertyFilter`.
 *   - `repo-search.ts` — the search endpoints (`ngsearch`, and BOTH collection
 *     searches; callers go through `services/collection-search.ts`, which merges
 *     them — neither is a superset of the other).
 *   - `repo-node.ts`   — node endpoints (children/metadata/text/download/breadcrumb)
 *     and the node URL builders.
 */

export * from './repo-config.js';
export * from './repo-types.js';
export * from './repo-fetch.js';
export * from './repo-search.js';
export * from './repo-node.js';
export * from './repo-node-text.js';
