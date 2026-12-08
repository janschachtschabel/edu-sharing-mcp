/**
 * test-env.mjs – the repository every offline test talks to.
 *
 * The server has no built-in repository URL, so the suite names one. It is
 * loaded with `--import` by `scripts/run-tests.mjs` and therefore runs in every
 * per-file child process before `src/repo/repo-config.ts` resolves the URL.
 *
 * It OVERRIDES whatever the shell exports: a developer's real `REPOSITORY_URL`
 * must neither change what the assertions expect nor point a test at a live
 * host (netguard would refuse the fetch, but the expected strings would differ).
 * `.test` is a reserved top-level domain, so the host can never resolve.
 *
 * The profile comes from `TEST_PROFILE`, default `wlo`. `npm test` runs the
 * suite twice: once under the WLO profile, whose fixtures are WirLernenOnline
 * records, and once under the stock `edu-sharing-default` profile for every test
 * that does not depend on WLO data (`tests/profile-scope.ts`). Under the WLO
 * profile the preset also sets what a WirLernenOnline deployment carries (its
 * name, the other names people use for it, its editorial receiver); under any
 * other profile it removes them. Both override the shell for the same reason as
 * the URL. `WLO_DEPLOYMENT_ENV` lists them, so a test that needs the stock
 * surface can remove them again.
 *
 * A single-file run needs the same preset:
 *   node --import tsx --import ./tests/test-env.mjs --test tests/<path>.test.ts
 *   TEST_PROFILE=edu-sharing-default node --import tsx --import ./tests/test-env.mjs --test tests/<path>.test.ts
 */
export const TEST_REPOSITORY_URL = 'https://repository.example.test/edu-sharing';
process.env['REPOSITORY_URL'] = TEST_REPOSITORY_URL;
const TEST_PROFILE = (process.env['TEST_PROFILE'] ?? '').trim() || 'wlo';
process.env['PROFILE'] = TEST_PROFILE;

/** The deployment settings of a WirLernenOnline instance, beside `PROFILE`. */
export const WLO_DEPLOYMENT_ENV = {
  REPOSITORY_NAME: 'WirLernenOnline',
  REPOSITORY_ALIASES: 'WLO,openeduhub',
  REVIEW_RECEIVER: 'GROUP_ORG_WLO-Uploadmanager',
};
if (TEST_PROFILE === 'wlo') Object.assign(process.env, WLO_DEPLOYMENT_ENV);
else for (const key of Object.keys(WLO_DEPLOYMENT_ENV)) delete process.env[key];
