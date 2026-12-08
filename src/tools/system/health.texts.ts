/**
 * tools/system/health.texts.ts - the words the tools of `health.ts` advertise.
 *
 * Part of the base tool text catalog: merged in `texts/tool-texts.ts` and read
 * only through `toolText` (`tool-text.ts`), so text layers can replace any of
 * it. Keys: `<tool>.title`, `<tool>.description`, `<tool>.param.<name>`.
 */

export const healthTexts = {
  'health_check.description':
    `Probe whether the repository API is reachable and responding.
Returns latency in ms and a status flag (the repository's own about endpoint answered). Also reports whether the configured root collection resolves, which does not affect the flag.
Useful for callers (e.g. chatbots) to quickly tell "the repository is down" from "your query produced no hits".`,
  'health_check.title':
    'Verbindungstest',
} as const satisfies Record<string, string>;
