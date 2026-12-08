/**
 * _target.mjs — which repository and metadata set a maintenance script asks.
 *
 * Imported FIRST by every script that talks to a repository: ES modules
 * evaluate in import order, and `src/repo/repo-config.ts` reads `REPOSITORY_URL` and
 * `MDS_ID` once at load, so the overrides have to be in place before it runs.
 * This module therefore imports nothing from `src/`.
 *
 *   --url <repository url>   overrides REPOSITORY_URL for this run
 *   --mds <metadata set id>  overrides MDS_ID for this run
 *
 * Without arguments the scripts use the environment (`.env`), exactly like the
 * server does, and stop when no repository is named either way.
 */

function argValue(name) {
  const i = process.argv.indexOf(name);
  if (i === -1) return undefined;
  const value = process.argv[i + 1];
  if (!value || value.startsWith('--')) {
    console.error(`${name} needs a value`);
    process.exit(1);
  }
  return value;
}

const url = argValue('--url');
const mds = argValue('--mds');
if (url) process.env['REPOSITORY_URL'] = url;
if (mds) process.env['MDS_ID'] = mds;

// The server has no built-in repository, so neither do the scripts.
if (!(process.env['REPOSITORY_URL'] ?? '').trim()) {
  console.error('REPOSITORY_URL is not set: pass --url <repository url> or set it in .env');
  process.exit(1);
}
