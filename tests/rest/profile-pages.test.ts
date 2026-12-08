/**
 * profile-pages.test.ts – an instance's own pages come from its profile's page
 * directory, the neutral ones from `public/`, and the repository's name is
 * filled in when a page is served.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

import { assetFile, fillPlaceholders } from '../../src/rest/static.js';
import { loadSkillCatalogue } from '../../src/rest/skills.js';
import { loadProfile } from '../../src/profile/profile.js';

const HTML = 'text/html; charset=utf-8';

test('a page in the profile directory replaces the neutral one; a page in neither is no route', () => {
  const pages = mkdtempSync(join(tmpdir(), 'pages-'));
  writeFileSync(join(pages, 'launcher.html'), '<p>own</p>');
  const launcher = { relPath: 'launcher.html', contentType: HTML };
  assert.equal(assetFile(launcher, pages), join(pages, 'launcher.html'));
  assert.match(assetFile(launcher, null) ?? '', /public[\\/]launcher\.html$/);
  assert.equal(assetFile({ relPath: 'bookmarklet.md', contentType: 'text/markdown' }, null), null);
});

test('the repository name is filled in, escaped for HTML, and scripts are left alone', () => {
  assert.equal(fillPlaceholders('<title>{{REPOSITORY_NAME}}</title>', HTML, 'A & B'), '<title>A &amp; B</title>');
  assert.equal(fillPlaceholders('# {{REPOSITORY_NAME}}', 'text/markdown; charset=utf-8', 'A & B'), '# A & B');
  assert.equal(fillPlaceholders("x='{{REPOSITORY_NAME}}'", 'text/javascript; charset=utf-8', 'A'), "x='{{REPOSITORY_NAME}}'");
});

test('the REST skill catalogue is read from the page directory, and a file outside it is refused', () => {
  const pages = mkdtempSync(join(tmpdir(), 'pages-'));
  assert.equal(loadSkillCatalogue(pages), null, 'no index, no catalogue');
  assert.equal(loadSkillCatalogue(undefined), null);
  mkdirSync(join(pages, 'skills'));
  const index = (file: string) => writeFileSync(join(pages, 'skills', 'index.json'),
    JSON.stringify({ skills: [{ id: 's', name: 'S', description: 'd', file }] }));
  index('../secret.md');
  assert.equal(loadSkillCatalogue(pages), null);
  index('s.skill.md');
  assert.deepEqual(loadSkillCatalogue(pages)?.skills.map(s => s.file), ['s.skill.md']);
});

test('a profile that names a page directory which does not exist does not load', () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-pages-'));
  const path = join(dir, 'p.json');
  writeFileSync(path, JSON.stringify({ id: 'p', label: 'P', metadataSet: '-default-', dimensions: {}, pages: 'missing' }));
  assert.throws(() => loadProfile(path), /pages "missing" ist kein Verzeichnis/);
  mkdirSync(join(dir, 'missing'));
  assert.equal(loadProfile(path).pagesDir, join(dir, 'missing'));
});

test('the WLO profile brings its launcher, llms.txt, bookmarklet and skill catalogue', () => {
  const wlo = loadProfile('wlo');
  for (const relPath of ['launcher.html', 'llms.txt', 'bookmarklet.md']) {
    assert.equal(assetFile({ relPath, contentType: HTML }, wlo.pagesDir ?? null), join(wlo.pagesDir!, relPath));
  }
  assert.deepEqual(loadSkillCatalogue(wlo.pagesDir)?.skills.map(s => s.id), ['repo-search', 'wlo-topic-launcher']);
});

test('stock profile: neutral pages with the repository name, no bookmarklet, no REST skills', () => {
  const env = { ...process.env };
  delete env['PROFILE'];
  delete env['REPOSITORY_NAME'];
  const script = `
    const [{ handleStaticRequest, resolveStaticRoute }, { routeRestRequest }] = await Promise.all([
      import('./src/rest/static.ts'),
      import('./src/rest/routes.ts'),
    ]);
    const rec = {};
    await handleStaticRequest({ method: 'GET', url: '/' }, {
      writeHead(status) { rec.status = status; }, end(body) { rec.body = body; },
    });
    process.stdout.write(JSON.stringify({
      status: rec.status,
      named: rec.body.includes('<title>MCP-Server · edu-sharing</title>'),
      placeholderLeft: rec.body.includes('{{'),
      wlo: /WLO|WirLernenOnline|Boerdi/.test(rec.body),
      bookmarklet: resolveStaticRoute('GET', '/bookmarklet.md'),
      skills: await routeRestRequest('GET', '/api/skills'),
      skill: await routeRestRequest('GET', '/api/skills/repo-search'),
    }));
  `;
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script],
    { encoding: 'utf8', env, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout), {
    status: 200, named: true, placeholderLeft: false, wlo: false, bookmarklet: null, skills: null, skill: null,
  });
});
