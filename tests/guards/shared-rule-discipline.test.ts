/**
 * shared-rule-discipline.test.ts – a rule extracted into a shared module must
 * actually be the only copy.
 *
 * Sibling of `env-parsing-discipline.test.ts`, and it exists for the same reason
 * that one does: every audit round of this project has turned up the same shape
 * — a rule identified, named, solved in one place, and then not carried to the
 * other places it applies to. A unit test of the shared helper proves the helper
 * is right; it says nothing about whether anyone uses it. These scan the SOURCE,
 * which is the only thing that can.
 *
 * Both rules below were found with 6 and 1 violations respectively, in modules
 * written after the shared helper already existed.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const srcDir = fileURLToPath(new URL('../../src/', import.meta.url));

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
    else if (entry.endsWith('.ts')) out.push(full);
  }
  return out;
}

const rel = (file: string) => file.slice(srcDir.length).split('\\').join('/');

/** Every line of `src/**\/*.ts` matching `pattern`, outside `owners`. */
function offenders(pattern: RegExp, owners: string[]): string[] {
  const out: string[] = [];
  for (const file of sourceFiles(srcDir)) {
    const name = rel(file);
    if (owners.includes(name)) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (pattern.test(line)) out.push(`${name}:${i + 1}  ${line.trim()}`);
    });
  }
  return out;
}

/**
 * The truncation marker in its bracketed form. Prose uses the bare word
 * ("gekürzt auf X von Y Zeichen" in a tool's output, "gekürzten Auszug" in a
 * tool description), so matching the brackets separates the MARKER from talk
 * about truncation.
 */
const TRUNCATION_MARKER_LITERAL = /\[…?gekürzt\]/;

test('the truncation marker is written in exactly one module', () => {
  // `text/text-cap.ts` says in its own docstring that it was extracted "when a second
  // caller needed the identical rule — two copies of a truncation marker drift
  // silently". It was then used by 2 of 8 call sites. The other six each carried
  // `x.slice(0, CAP) + '\n[…gekürzt]'`, cutting mid-word where the shared rule
  // cuts at a word boundary, and `repo/repo-node-text.ts` had already drifted to
  // `'\n\n…[gekürzt]'` — the ellipsis on the other side of the bracket.
  assert.deepEqual(
    offenders(TRUNCATION_MARKER_LITERAL, ['text/text-cap.ts']),
    [],
    'use capText / TRUNCATION_MARKER from text-cap.ts — a second copy drifts, and the drift is ' +
      'only ever visible to whoever reads the output',
  );
});

/**
 * A hand-rolled "seen this URL already" filter. The rule which copy of a
 * repeated material survives lives in one module, because the two search paths
 * are independent (`search_content` calls enhancedSearch/ngsearch directly,
 * `searchAll` feeds `search_all`, `search` and REST) and a second copy would
 * only be noticed when the two disagreed about what a user sees.
 */
const INLINE_URL_DEDUPE = /\bseen\w*\.(has|add)\(\s*\w+\.url\b/;

test('collapsing repeated URLs happens only in result-dedupe.ts', () => {
  assert.deepEqual(
    offenders(INLINE_URL_DEDUPE, ['ranking/result-dedupe.ts']),
    [],
    'use dedupeByUrl from result-dedupe.ts — it also carries WHY the first hit wins rather than the newest',
  );
});

/**
 * `res.json()` outside the one module that guards it. `res.ok` says the server
 * answered, not that the body is JSON: a proxy maintenance page and a captive
 * portal both arrive as 200 with something `res.json()` throws on.
 */
const RAW_RESPONSE_JSON = /\bres(ponse)?\.json\(\)/;

test('an upstream response body is parsed only through readJson', () => {
  // `repo/read-json.ts` documents itself as the place "every client goes through",
  // and `CLAUDE.md` repeats the claim. `auth/identity.ts` did not: it parsed the
  // identity probe directly, so a non-JSON body surfaced as "identity check
  // failed: Unexpected token <" instead of the named "upstream response was not
  // valid JSON" with the status beside it.
  assert.deepEqual(
    offenders(RAW_RESPONSE_JSON, ['repo/read-json.ts']),
    [],
    'use readJson(res, context) — it decides what a non-JSON body means and logs which call it was',
  );
});

/**
 * A runtime write to disk. The server deliberately stores nothing, which is why
 * the container can run `read_only: true` with one writable volume for the
 * access registry alone.
 */
const WRITES_TO_DISK = /\b(writeFile|writeFileSync|appendFile|createWriteStream|mkdir|mkdirSync|rename|renameSync|unlink|rmdir)\s*\(/;

test('the access registry is the only module that writes to disk at runtime', () => {
  // The architecture's strongest property is that a breach finds nothing at
  // rest. `access-registry.ts` is the single, deliberate exception — it holds
  // access IDS, never a credential (pinned in access-registry.test.ts). A
  // second writer would quietly need a second writable mount, and the
  // `read_only` hardening would be relaxed to accommodate it rather than
  // questioned.
  //
  // Fork (edu-sharing-mcp): `auth/key-material.ts` is the second, equally
  // deliberate exception. Only with AUTH_PRIVATE_KEY=auto, it writes ONE file
  // (the generated key) into the SAME volume as the registry — no second
  // writable mount, and `read_only` stays as it is. See docs/FORK-CHANGES.md §4.
  assert.deepEqual(
    offenders(WRITES_TO_DISK, ['auth/access-registry.ts', 'auth/key-material.ts']),
    [],
    'the server stores nothing at rest — if a new module genuinely needs disk, change the design first',
  );
});

/** An import reaching up into the MCP tool layer from a module below it. */
const IMPORTS_TOOLS = /from '\.\.\/tools\//;

test('services and the REST layer do not import from the tool layer', () => {
  // Same shape as the two rules above, one level up: `mapPool` and
  // `buildFilterCriteria` sat in `tools/shared.ts` because the MCP tools were
  // the first callers, and four services plus the REST layer then imported them
  // from there. Neither has anything to do with MCP — one is a concurrency
  // primitive, the other vocabulary label→URI resolution — so both moved to leaf
  // modules (`server/concurrency.ts`, `vocabs/filter-criteria.ts`) that any layer may use.
  //
  // The direction is the point: `tools/` composes what is below it, so a
  // service that depends on it makes the lower layer untestable without the
  // upper one and invites a genuine cycle. `server.ts` importing from `tools/`
  // is correct — it is the composition root, above them both.
  const offending = sourceFiles(srcDir)
    .filter(f => rel(f).startsWith('services/') || rel(f).startsWith('rest/'))
    .flatMap(file => readFileSync(file, 'utf8').split('\n')
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => IMPORTS_TOOLS.test(line))
      .map(({ line, i }) => `${rel(file)}:${i + 1}  ${line.trim()}`));
  assert.deepEqual(
    offending,
    [],
    'move the shared thing to a leaf module instead — a lower layer must not depend on tools/',
  );
});

/**
 * A call to the authority check. `checkIdentity()` is the rule the sentence
 * "a 200 is not proof of a login" hangs on: at this API an absent credential
 * still answers 200, with the guest authority in the body.
 */
const AUTHORITY_CHECK = /\bcheckIdentity\(/;

test('the authority check has one caller per purpose, not a copy per endpoint', () => {
  // Three endpoints now perform the identical step — `/auth/issue`,
  // `/oauth/authorize` and `/auth/revoke-all` all have to prove the login inside
  // an access block before they act on it. Each was written by MOVING the check
  // rather than copying it, ending in `auth/access-verify.ts`, because a copy is
  // exactly where the authority reading gets replaced by `res.ok`.
  //
  // What that costs differs per endpoint, and the revocation side is the worse
  // one: our public key is published so browsers can encrypt, so anyone can
  // build a block naming any user, and a removal that trusted the name in it
  // would end a stranger's accesses on a guessed username.
  //
  // `tools/system/auth.ts` is the other legitimate caller: it reports the current
  // identity to the user and gates nothing.
  assert.deepEqual(
    offenders(AUTHORITY_CHECK, ['auth/identity.ts', 'auth/access-verify.ts', 'tools/system/auth.ts']),
    [],
    'go through verifyBlockLogin in auth/access-verify.ts — it is where the authority rule lives',
  );
});

/**
 * The other half of the same rule, and the one a file listing cannot show: both
 * modules that act on a block must actually GO through the shared check. An
 * `access-revoke.ts` that decoded a block itself would pass the test above —
 * it calls no `checkIdentity` — while removing accesses for an unproven name.
 */
test('acting on an access block always goes through the shared verification', () => {
  const offending = ['auth/access-issue.ts', 'auth/access-revoke.ts'].filter(
    name => !/\bverifyBlockLogin\(/.test(readFileSync(join(srcDir, name), 'utf8')),
  );
  assert.deepEqual(offending, [],
    'call verifyBlockLogin — decoding a block without proving its login is the whole hazard');
});

/** A direct registration call — the thing a curation tool must NOT do. */
const DIRECT_REGISTRATION = /registerMcpTool\s*\(/;

test('every curation tool is registered through the seam that gates it', () => {
  // `registerCurationTool` (tools/curation/curation-shared.ts) does two things no
  // curation tool may be without: it stamps the `oauth2` declaration, and it
  // refuses the call when the caller may not write, answering with the OAuth
  // challenge that makes the host offer a login.
  //
  // Since 2026-08-05 these tools are listed for EVERY caller, so that gate is
  // the only thing standing between an anonymous request and the write
  // pipeline. A tool registered past it would be visible, callable, and
  // ungated — the one failure this whole arrangement must not have.
  const offending = sourceFiles(srcDir)
    .map(rel)
    .filter(name => /^tools\/curation\/curation-/.test(name) && name !== 'tools/curation/curation-shared.ts')
    .filter(name => DIRECT_REGISTRATION.test(readFileSync(join(srcDir, name), 'utf8')));
  assert.deepEqual(offending, [],
    'use registerCurationTool from tools/curation/curation-shared.ts — it is where the write gate lives');
});

/** Building the catalogue field by hand instead of through `toRegistrySummary`. */
const INLINE_REGISTRY_SUMMARY = /\.skillRegistry\s*=\s*\{/;

test('the catalogue a node carries is built in exactly one place', () => {
  // Four writers produce this field, all in the cache: the live fallback, the
  // forced refresh, the background tick and the corpus seed. Three of them
  // carried their own copy of the same eight lines until 2026-08-11, which is
  // the shape this file exists for: the copies drift on the field that is set
  // least often. Here that is `truncated`, the disclosure that the catalogue is
  // SHORTER than the registry declares — and a missing disclosure is the one
  // kind of defect a reader cannot notice.
  assert.deepEqual(
    offenders(INLINE_REGISTRY_SUMMARY, []),
    [],
    'use toRegistrySummary from services/skill-registry.ts — its return type is FormattedNode\'s own '
      + 'field, so the shape is checked rather than re-declared',
  );
});

/**
 * A hand-written "these are only descriptions" sentence. Matches the distinctive
 * clause rather than the whole note, so a copy that shortened or re-punctuated it
 * is still caught.
 */
const INLINE_DESCRIPTIONS_ONLY = /die Anleitungen selbst stehen nicht darin/;

test('the "catalogue is not the instruction" note is written in exactly one module', () => {
  // Three surfaces hand out a skill catalogue — a collection's registry lines in
  // a search result, `get_skill_registry`, `search_skill` — and two of them
  // already carried their own closing pointer ("Lade die passende Anleitung mit
  // get_skill und der nodeId"), written twice and identical by luck rather than
  // by construction, while the third had none at all. That is the drift shape:
  // the copies agree until one is improved.
  assert.deepEqual(
    offenders(INLINE_DESCRIPTIONS_ONLY, ['nodes/formatter.ts']),
    [],
    'use DESCRIPTIONS_ONLY_NOTE from formatter.ts — it sits beside registrySummaryLines, which decides '
      + 'the tier the note is true for (a head line shows no skill nodeId, so it promises no load)',
  );
});

test('the skill-registry cache is started only by the transports', () => {
  // A background timer that fires on module load would hit the network in every
  // test — `tests/netguard.mjs` would (rightly) fail the run — and would start
  // fetching in any process that merely imports a service. The two entry points
  // are the only place a long-lived process is actually being set up.
  const found = offenders(/startSkillRegistryCache\s*\(/, ['services/skill-registry-cache.ts']);
  const files = [...new Set(found.map(f => f.split(':')[0]))].sort();
  assert.deepEqual(files, ['http.ts', 'stdio.ts'],
    `only the transports may start the cache — got ${JSON.stringify(files)}`);
});

test('a log line that names a person goes through log-privacy', () => {
  // By default the log carries no address, account name or search term in
  // the clear (`server/log-privacy.ts`). The rule is only as good as its last
  // call site, so the field names a person hides behind are pinned: inside a
  // log call they take their value from `logAddress` / `logAccount` / `logTerm`.
  // The list GROWS with each finding — `subject`, `title` and a path ending in
  // the term were found by review, not by the first version of this test.
  const WHO: Record<string, string> = {
    ip: 'logAddress', address: 'logAddress', remote: 'logAddress',
    label: 'logAccount', user: 'logAccount', username: 'logAccount', account: 'logAccount',
    // The boot line names the service account and the authority the
    // repository reported, the registration line a caller-chosen client name.
    configuredAs: 'logAccount', authority: 'logAccount', login: 'logAccount', owner: 'logAccount',
    clientName: 'logTerm', client_name: 'logTerm',
    query: 'logTerm', q: 'logTerm', term: 'logTerm', searchTerm: 'logTerm', subject: 'logTerm', title: 'logTerm',
  };
  /** Every `log.x(…)` call in a source text, cut at its BALANCED closing parenthesis — strings and all. */
  const calls = (text: string): string[] => {
    const out: string[] = [];
    for (const m of text.matchAll(/\blog\.(?:info|warn|error)\(/g)) {
      let depth = 1;
      let quote = '';
      let i = m.index + m[0].length;
      for (; i < text.length && depth > 0; i++) {
        const ch = text[i]!;
        if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = ''; continue; }
        if (ch === "'" || ch === '"' || ch === '`') quote = ch;
        else if (ch === '(') depth++;
        else if (ch === ')') depth--;
      }
      out.push(text.slice(m.index, i));
    }
    return out;
  };
  const check = (name: string, text: string): string[] => {
    const wrong: string[] = [];
    for (const body of calls(text)) {
      // The message is a literal: a template that embeds a value has no field name to pin.
      if (/^log\.\w+\(\s*`[^`]*\$\{/.test(body)) wrong.push(`${name}: Wert in der Meldung — ${body.slice(0, 70)}`);
      for (const [field, fn] of Object.entries(WHO)) {
        // Shorthand `{ ip }` / `{ query, … }`, or `ip: <anything but the function>`.
        if (new RegExp(`[{,]\\s*${field}\\s*[,}]`).test(body)) wrong.push(`${name}: ${field} (Kurzform)`);
        for (const v of body.matchAll(new RegExp(`[{,\\s]${field}:\\s*([^,}\\n]+)`, 'g'))) {
          if (!v[1]!.trim().startsWith(`${fn}(`)) wrong.push(`${name}: ${field} ← ${v[1]!.trim().slice(0, 40)}`);
        }
      }
    }
    return wrong;
  };
  // The scanner itself: each of these is a line that slipped past an earlier version.
  assert.ok(check('x', "log.warn('a; b', { ip: deps.ip });").length >= 1, 'a semicolon in the message');
  assert.ok(check('x', "log.warn('a', { subject: params.subject });").length >= 1);
  assert.ok(check('x', "log.warn('a', { title, lang });").length >= 1);
  assert.ok(check('x', 'log.warn(`blocked ${ip}`);').length >= 1);
  assert.ok(check('x', "log.info('verified', { configuredAs: cred.label, authority: id.authority });").length >= 2);
  assert.ok(check('x', "log.info('oauth client registered', { clientName: name, redirectUris: 1 });").length >= 1);
  assert.equal(check('x', "log.info('v', { configuredAs: logAccount(cred.label), clientName: logTerm(name) });").length, 0);
  assert.equal(check('x', "log.warn('a', { ip: logAddress(ip), query: logTerm(q), n: 1 });").length, 0);

  const wrong: string[] = [];
  for (const file of sourceFiles(srcDir)) {
    const name = rel(file);
    if (name === 'server/log-privacy.ts') continue;
    wrong.push(...check(name, readFileSync(file, 'utf8')));
  }
  assert.deepEqual(wrong, [], `Im Log steht eine Person im Klartext:\n${wrong.join('\n')}`);
});

test('every 429 is written by rest/rate-limited.ts', () => {
  // A hand-written 429 is how the fixed `Retry-After: 60` / `600` and the
  // body without `code` and `retryAfter` came about: each surface built its
  // own. One writer keeps header, body, code and the counter together.
  assert.deepEqual(
    offenders(/writeHead\(\s*429\b|send\(\s*res\s*,\s*429\b/, ['rest/rate-limited.ts']),
    [],
    'answer a refusal through refuseRateLimited / refuseTooManyLogins / sendRateLimited',
  );
});

test('the readiness probe is started only by the HTTP entry point', () => {
  // Same reason as the skill-registry cache: a timer started on import hits the
  // network in every test. Only the HTTP transport serves `/ready`, so stdio
  // has no reason to probe.
  const found = offenders(/startReadinessProbe\s*\(/, ['services/upstream-readiness.ts']);
  const files = [...new Set(found.map(f => f.split(':')[0]))].sort();
  assert.deepEqual(files, ['http.ts'],
    `only http.ts may start the readiness probe — got ${JSON.stringify(files)}`);
});

test('the HTTP entry point wires the ticket limiter, not just the password one', () => {
  // `ticketAbuseLimiter` is OPTIONAL on `HttpAppOptions`, and absence falls back
  // to `authAbuseLimiter` — deliberately the tighter budget, so forgetting it
  // over-refuses instead of running unbounded. That makes forgetting it SILENT:
  // `/auth/ticket` quietly drops from 200 distinct tickets per address to 10,
  // and the eleventh signed-in person behind a school's NAT is refused. Nothing
  // else notices, because `http.ts` starts listening on import and no test can
  // import it — the same structural blind spot that let raw `parseInt` survive
  // the addition of `resolvePositiveInt` (see env-parsing-discipline.test.ts).
  //
  // So the wiring is checked in the SOURCE, the only place it is visible.
  // Audited 2026-08-13: deleting the line left all 1853 tests green.
  const found = offenders(/ticketAbuseLimiter/, ['server/http-app.ts', 'rest/auth-pages.ts']);
  const files = [...new Set(found.map(f => f.split(':')[0]))].sort();
  assert.deepEqual(files, ['http.ts'],
    `http.ts must hand the ticket limiter to the handler — got ${JSON.stringify(files)}`);
});

test('a page variant is projected onto its fields in exactly one place', () => {
  // `variantName` is set nowhere but the projection and declared nowhere but the
  // type, and both live in the owner — so any other occurrence is a second copy.
  //
  // Two independent routes reach a variant (a collection's page_config_ref down
  // to the folder's children, and the page_variant index walked back up), and
  // each carried its own copy of the same seven property reads. They drifted on
  // the one field of the seven that needs a RULE rather than a read:
  // `variantTitle` ran through `displayTitleOrEmpty` on one route and raw on the
  // other, so the index route returned the technical `PAGE_VARIANT_<uuid>`
  // string that the field is documented to keep off a screen. It stayed
  // invisible because `pickThemePageTitle` checks again downstream — the
  // promise was broken one consumer short of a visible bug.
  //
  // What must NOT move into the projection: `topicPageUrl`, `collectionId`,
  // `collectionName`, `isDefault`. Those are facts about the page, and the two
  // routes genuinely learn them from different places.
  assert.deepEqual(
    offenders(/variantName:/, ['topic-page/topic-page-variant.ts']),
    [],
    'use variantFields from topic-page-variant.ts — a variant must not describe itself '
      + 'differently depending on which search mode found it',
  );
});

test('every path that renders collections attaches what the cache knows', () => {
  // The catalogue is free once the cache is warm, so there is no cost to weigh
  // and no reason for a path to opt out. What there IS reason to fear is drift:
  // a new collection-rendering tool that silently carries no catalogue, which
  // reads to a model as "this collection has no approved skills". The expected
  // files are named so that adding one has to be a deliberate edit here.
  //
  // `tools/collections/browse.ts` is still NOT on this list, and the reason has changed.
  // It used to be "browse renders no registry line at all"; since 2026-08-15 it
  // renders the head line, but through `cachedRegistriesFor` — cache only, no
  // live fallback — because a portal list covers thirty collections and a tree
  // fifty, and first contact would charge a children listing for each. That is
  // the crawl the cache exists to prevent. `ensureRegistries` is the right call
  // where the set is bounded by what a caller asked to see.
  const found = offenders(/ensureRegistries\s*\(/, ['services/skill-registry-cache.ts']);
  const files = [...new Set(found.map(f => f.split(':')[0]))].sort();
  assert.deepEqual(files,
    ['services/search.ts', 'tools/collections/collections.ts', 'tools/nodes/node-details.ts', 'tools/nodes/node-relations.ts'],
    `collection-rendering paths must attach the cache — got ${JSON.stringify(files)}`);
});

test('the collection a tool was CALLED ON is answered from one place', () => {
  // Four tools are about a collection that never appears in their own results,
  // and each renders its answer differently — a content block here, a record
  // line there. What must not differ is the rule: which id is asked
  // (`get_topic_page_content` must use the COLLECTION, not the variant), and
  // that every negative — no registry, unreadable, unknown id, cache off —
  // renders nothing rather than a claim. `subjectRegistryText` in
  // `tools/shared.ts` holds both; a second copy would state one of them wrong.
  //
  // `services/collection-overview.ts` is the one other caller, and it renders
  // no registry text: it hands the ENTRIES on as data, keeps "answered, none
  // there" (an empty list) apart from "not answered" (`missing: not_checked`),
  // and asks with the collection's own id after resolving a reference. Named
  // here so a third caller has to be a deliberate edit.
  const found = offenders(/ensureRegistryFor\s*\(/, ['services/skill-registry-cache.ts']);
  const files = [...new Set(found.map(f => f.split(':')[0]))].sort();
  assert.deepEqual(files, ['services/collection-overview.ts', 'tools/shared.ts'],
    `only tools/shared.ts (and the overview's data path) may ask for a single collection's registry — got ${JSON.stringify(files)}`);
});

test('a collection search asks BOTH backends, and only one module knows that', () => {
  // Measured 2026-08-11: the mds query cannot return the collection `9e7ae956`
  // ("Optik") for any search word, while the REST collection search returns it
  // every time — and the REST endpoint in turn reads no compendium text. So
  // "search collections" means asking two backends, and a call site that reaches
  // for one leg directly answers a narrower question than it looks like it does.
  //
  // Named files rather than a bare emptiness check, so that adding a fourth
  // caller has to be a deliberate edit here — the same reason the registry guard
  // above names its three.
  const raw = /searchCollectionsBy(Keyword|Name)\s*\(/;
  const found = offenders(raw, ['repo/repo-search.ts', 'services/collection-search.ts']);
  assert.deepEqual(
    found, [],
    'use searchCollections from services/collection-search.ts — one leg alone is a '
      + `different question: ${JSON.stringify(found)}`,
  );
});

/**
 * The modules that may write. `originalId` is read all over the READ paths for
 * perfectly good reasons (usage lookups, skill identity), so a repo-wide ban
 * would be wrong; the rule is about who decides where a write GOES.
 */
const writePathFile = (name: string): boolean =>
  name.startsWith('services/write/') || /^tools\/curation\/curation-[a-z-]+\.ts$/.test(name);

function writePathOffenders(pattern: RegExp, owners: string[]): string[] {
  const out: string[] = [];
  for (const file of sourceFiles(srcDir)) {
    const name = rel(file);
    if (!writePathFile(name) || owners.includes(name)) continue;
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (pattern.test(line)) out.push(`${name}:${i + 1}  ${line.trim()}`);
    });
  }
  return out;
}

test('the write path works out its target in one place', () => {
  // Measured 2026-08-16 (F1/F2): a metadata write aimed at a collection
  // reference is STORED on the reference, never reaches the original, and the
  // reference stops inheriting from then on. `verifyWrite` cannot catch it — it
  // re-reads the same node and finds what it just wrote.
  //
  // Which field answers "is this a reference" is the part that must not be
  // re-derived per caller: the DTO's `originalId` is absent on an original,
  // while the `ccm:original` PROPERTY points at the record itself (F6), so a
  // second implementation reaching for the property without a self-comparison
  // reports every record as a reference to itself.
  //
  // `collections.ts` is the other owner and resolves the OPPOSITE direction —
  // material id → the reference filed in a given collection — which is what
  // removing something from a collection needs.
  assert.deepEqual(
    writePathOffenders(/originalId|ccm:original/, [
      'services/write/nodes.ts',
      'services/write/collections.ts',
    ]),
    [],
    'use resolveWriteTarget from services/write/nodes.ts',
  );
});

test('a curation tool writes where the confirmed change set says', () => {
  // The token binds to the ChangeSet, so `cs.nodeId` IS the node the user
  // approved. Passing anything else — the raw parameter above all — writes to a
  // node that was never previewed, which is the redirection hole in reverse:
  // the preview says "the original will change" and the write goes to the
  // reference anyway.
  //
  // `services/write/` is deliberately out of scope: `nodes-lifecycle.ts` and
  // `collections.ts` write fields onto a record they have just CREATED, where
  // there is no change set and the id cannot be a reference.
  const calls = writePathOffenders(/\bupdateNodeMetadata\s*\(/, [
    'services/write/nodes.ts',
    'services/write/nodes-lifecycle.ts',
    'services/write/collections.ts',
  ]);
  const wrong = calls.filter(line => !/updateNodeMetadata\(\s*cs\.nodeId\b/.test(line));
  assert.deepEqual(wrong, [], 'pass cs.nodeId — the change set names the approved target');
  assert.ok(calls.length >= 3, `expected the curation write sites to be found, got ${calls.length}`);
});

test('a rendered nodeId line goes through nodeIdLine, never built by hand', () => {
  // `nodeIdLine` says "nodeId: X (Verknüpfung; Original: Y)" when the record is a
  // collection reference. A tool that renders line-oriented text by hand does not
  // get that for free, and two of them did not have it: `get_node_details` — the
  // tool a reference id from a collection listing is most likely handed to — and
  // the Fachportal listing. Both carried `originalId` in `structuredContent`
  // while the text they rendered said nothing, which is the split the field was
  // introduced to close.
  //
  // `skill-registry.ts` is the one legitimate hand-built line: a RegistryEntry
  // comes from a `:::` block in a document, not from a node read, so there is no
  // `originalId` to state and claiming one would need a fetch per entry.
  //
  // Scope, stated so nobody reads more into a green run: this matches the
  // template-literal form of the STANDALONE line, which is the form every such
  // line in this codebase uses. Built by concatenation it would slip through, and
  // the inline `(nodeId: X)` inside a list item is deliberately not matched —
  // those render entries that carry no `originalId` (parent collections, registry
  // entries, companion files).
  const found = offenders(/`nodeId: \$\{/, [
    'nodes/formatter.ts',
    'tools/skills/skill-registry.ts',
  ]);
  assert.deepEqual(found, [], `nodeId-Zeile von Hand gebaut statt über nodeIdLine:\n${found.join('\n')}`);
});

test('a redirected change set is diffed against the node it will WRITE', () => {
  // Resolving the target is only half the rule. The change set also carries a
  // BASELINE, and it has to come from the same node: while a reference still
  // inherits, its properties equal the original's and nothing looks wrong — they
  // diverge exactly once the reference has been written to directly (F2), which
  // is the state older versions of these tools produced.
  //
  // Diffing against the reference while writing to the original then costs three
  // ways at once: a field counts as unchanged because the REFERENCE already
  // shows the wanted value (the original never gets it, and the tool reports
  // success), the preview shows the reference's value as "before", and a merged
  // field — keywords — merges into the reference's list and writes that OVER the
  // original's, dropping whatever only the original had.
  //
  // `readWriteBaseline` returns the target and the baseline together, which is
  // why the guard is "used it" rather than "did the right thing with it":
  // `resolveWriteTarget` hands back a target with no baseline, and the only one
  // in reach at that point is the requested node's.
  //
  // Reach, so a green run is not read as more than it is: the second check
  // scans for `node.properties` up to the first `)`, which is the shape the
  // defect had. Wrapped in parentheses it would slip through, and nothing here
  // notices a baseline that is right while a SENTENCE beside it still names the
  // requested node — that one is covered per tool
  // (`tools-curation-suggestions.test.ts` pins the title/id pair).
  const wrong: string[] = [];
  for (const file of sourceFiles(srcDir)) {
    const name = rel(file);
    if (!/^tools\/curation\/curation-[a-z-]+\.ts$/.test(name)) continue;
    const text = readFileSync(file, 'utf8');
    if (!text.includes('buildChangeSet(target.targetId')) continue;
    if (!text.includes('readWriteBaseline')) {
      wrong.push(`${name}: baut auf target.targetId, holt die Baseline aber nicht über readWriteBaseline`);
    }
    if (/buildChangeSet\(target\.targetId[^)]*node\.properties/.test(text)) {
      wrong.push(`${name}: Baseline kommt vom ANGEFRAGTEN Knoten statt vom Ziel`);
    }
  }
  assert.deepEqual(wrong, [], `Baseline und Schreibziel müssen derselbe Knoten sein:\n${wrong.join('\n')}`);
});

test('every write that can carry ccm:wwwurl keeps the larger timeout', () => {
  // Measured 2026-08-17: setting `ccm:wwwurl` makes the repository render a
  // preview of the page while the write is in flight — 8.8 s warm, 46.5 s cold
  // for a real site. It is slow WHEREVER it happens: creating with the URL took
  // 8.8 s, creating without it 0.5 s and setting the URL afterwards 7.8 s. So the
  // budget follows the property, not the endpoint, and both writers need it —
  // `update_content` changing a source URL goes through the metadata path.
  //
  // A source-level guard because the behaviour cannot be tested at the seam:
  // `repoFetch` attaches its own signal when the caller supplies none, so by the
  // time a fetch mock sees the request both paths look identical.
  const sites: Array<[file: string, needle: RegExp]> = [
    ['services/write/nodes-lifecycle.ts', /signal:\s*AbortSignal\.timeout\(writeTimeoutMs\(body\)\)/],
    ['services/write/nodes.ts', /signal:\s*AbortSignal\.timeout\(writeTimeoutMs\(properties\)\)/],
  ];
  const missing = sites
    .filter(([file, needle]) => !needle.test(readFileSync(join(srcDir, file), 'utf8')))
    .map(([file]) => file);
  assert.deepEqual(missing, [],
    'ohne writeTimeoutMs läuft ein URL-Schreibvorgang wieder gegen das gewöhnliche Limit');
});
test('what a context NAME means, and what "narrowed" means, are each defined once', () => {
  // Six surfaces take a context name — `get_skill_registry` plus the five
  // collection tools — and every one of them can get the same two rules wrong:
  // how a name is normalised before it is compared (case, surrounding space,
  // repeated space, the reserved "all"), and what a narrowed answer carries
  // (the context's own skills PLUS the ones that apply always, and the document
  // slice that goes with them).
  //
  // The second rule is the one that rots quietly: a copy that forgets the
  // always-applicable skills answers with a SHORTER approval list and looks
  // entirely plausible doing it.
  const defined = (name: string) => new RegExp(`(export )?(async )?function ${name}\\b|const ${name}\\s*=`);

  assert.deepEqual(
    offenders(defined('resolveContext'), ['services/registry-contexts.ts']), [],
    'resolveContext is defined in services/registry-contexts.ts and nowhere else',
  );
  assert.deepEqual(
    offenders(defined('narrowRegistry'), ['services/skill-registry.ts']), [],
    'narrowRegistry is defined in services/skill-registry.ts and nowhere else',
  );
});

test('no source file names a WLO_-prefixed variable', () => {
  // Every environment variable is read under its unprefixed name; the WLO_
  // spellings were retired without an alias. A read of an old name would make a
  // deployment depend on a variable the documentation, `.env.example` and
  // `docker-compose.yml` no longer mention.
  const legacy = /\bWLO_[A-Z]/;
  const offenders = sourceFiles(srcDir).filter(f => legacy.test(readFileSync(f, 'utf8')));
  assert.deepEqual(offenders, [], 'read the unprefixed name; the WLO_ spelling is no longer supported');
});

test('the tool text catalog is read only through toolText', () => {
  // A direct import would bypass every registered layer, so that tool would
  // keep its base words while the others change.
  assert.deepEqual(
    offenders(/from '[./]*texts\/tool-texts\.js'/, ['tools/tool-text.ts']), [],
    'import toolText from tool-text.ts instead of the catalog',
  );
  assert.deepEqual(
    offenders(/from '[^']*\.texts\.js'/, ['texts/tool-texts.ts']), [],
    'a *.texts.ts module is merged by texts/tool-texts.ts and read through toolText only',
  );
});

/**
 * The properties the WLO profile assigns to subject dimensions, read from the
 * profile itself so the guard follows it: both the read and the write property.
 */
const DIMENSION_PROPERTIES: string[] = (() => {
  const profile = JSON.parse(readFileSync(new URL('../../profiles/wlo.json', import.meta.url), 'utf8')) as {
    dimensions: Record<string, { property: string; writeProperty?: string }>;
  };
  return Object.values(profile.dimensions).flatMap(d => [d.property, ...(d.writeProperty ? [d.writeProperty] : [])]);
})();

/**
 * Modules that turn dimensions into searches, projections and rendered fields.
 * They read every dimension property from the profile; a literal here is a
 * second, instance-specific copy that a stock edu-sharing would not have.
 */
const PROFILE_READERS = [
  'vocabs/filter-criteria.ts',
  'nodes/formatter.ts',
  'repo/repo-config.ts',
  'ranking/reranker.ts',
  'services/search.ts',
  'services/related.ts',
  'services/license-search.ts',
  'services/publishers.ts',
  'services/write/fields.ts',
  'services/write/change-set.ts',
  'tools/curation/curation-fields.ts',
  'tools/shared.ts',
  'tools/nodes/node-details.ts',
];

test('the read and write paths name no dimension property; they ask the profile', () => {
  // Quoted literals only: the measurement notes in comments name properties in
  // backticks, and those describe an instance rather than address one.
  const literal = new RegExp(`['"](${DIMENSION_PROPERTIES.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(_DISPLAYNAME)?['"]`);
  const found: string[] = [];
  for (const name of PROFILE_READERS) {
    readFileSync(join(srcDir, name), 'utf8').split('\n').forEach((line, i) => {
      const code = line.trim();
      if (code.startsWith('*') || code.startsWith('//') || code.startsWith('/*')) return;
      const hit = literal.exec(code);
      if (!hit) return;
      found.push(`${name}:${i + 1}  ${code}`);
    });
  }
  assert.ok(DIMENSION_PROPERTIES.includes('ccm:taxonid'), 'the guard must see the profile');
  assert.deepEqual(found, [], `Dimensionsfelder als Literal statt aus dem Profil:\n${found.join('\n')}`);
});

/**
 * Lines of `src/` that are code, not comment: the measurement notes in comments
 * name WLO fields and vocabularies to describe an instance, and that stays.
 * A trailing `// …` after code is kept as code — stricter, never looser.
 */
function codeLines(file: string): Array<{ line: number; code: string }> {
  const out: Array<{ line: number; code: string }> = [];
  let inBlock = false;
  readFileSync(file, 'utf8').split('\n').forEach((raw, i) => {
    const code = raw.trim();
    if (inBlock) {
      if (code.includes('*/')) inBlock = false;
      return;
    }
    if (code.startsWith('/*')) {
      if (!code.includes('*/')) inBlock = true;
      return;
    }
    if (code.startsWith('//') || code.startsWith('*') || !code) return;
    out.push({ line: i + 1, code });
  });
  return out;
}

test('no WirLernenOnline metadata field or vocabulary is addressed in code; the profile names them', () => {
  // `ccm:oeh_*` are the fields of WLO's metadata set, `w3id.org/openeduhub` the
  // namespace of its vocabularies. Both live in `profiles/wlo.json` and the data
  // files beside it; code that names one works on WLO alone.
  const wlo = /ccm:oeh_|w3id\.org\/openeduhub/;
  const found = sourceFiles(srcDir).flatMap(file =>
    codeLines(file).filter(l => wlo.test(l.code)).map(l => `${rel(file)}:${l.line}  ${l.code}`));
  assert.deepEqual(found, [], `WLO-Feld oder -Vokabular im Code statt im Profil:\n${found.join('\n')}`);
});

/**
 * An error answer built by hand. Every error goes through `codedErrorResult` /
 * `toolError` (`tools/shared.ts`), so it carries `structuredContent.error.code`
 * beside its text; a literal `isError: true` elsewhere is an error a program
 * cannot classify. `health_check` keeps its own JSON shape and carries `code`
 * inside it.
 */
const HAND_BUILT_ERROR = /^(?!\s*(\*|\/\/)).*\bisError:\s*true\b/;

test('every error answer is built by the coded helper', () => {
  assert.deepEqual(
    offenders(HAND_BUILT_ERROR, ['tools/shared.ts', 'tools/system/health.ts']),
    [],
    'use codedErrorResult / toolError (tools/shared.ts) or errorText (curation-shared.ts) — a bare isError has no code',
  );
});

/**
 * A failed repository call phrased by hand. `upstreamErrorMessage`
 * (`repo/upstream-error.ts`) writes the one format `failureStatus` reads back,
 * including the `Retry-After` a busy repository sent; a hand-built copy drops
 * the wait and every caller then reports the 10-second estimate.
 */
const HAND_BUILT_UPSTREAM_ERROR = /failed: \$\{\w+\.status\b/;

test('a failed repository call is phrased only by upstreamErrorMessage', () => {
  assert.deepEqual(
    offenders(HAND_BUILT_UPSTREAM_ERROR, ['repo/upstream-error.ts']),
    [],
    'use upstreamErrorMessage(label, res) — it carries the status AND the Retry-After',
  );
});


test('a login is read from a request only through ownAuthorization', () => {
  // A call through the b-api's generic proxy carries the b-api's delegation
  // token in `Authorization` (`Bearer bdt_…`). Read directly, it is an unusable
  // Bearer: a 401 on every call through the b-api, or — on a path that falls
  // back — the shared service account for a caller who brought no person.
  // `auth/bapi-delegation.ts` holds the rule. `/metrics` reads its own scraper
  // token, which is no person's login.
  assert.deepEqual(
    offenders(/headers\s*\[\s*['"]authorization['"]\s*\]|headers\.authorization\b/i, [
      'auth/bapi-delegation.ts',
      'rest/metrics-route.ts',
    ]),
    [],
  );
});

test('a planned tool reaches the plan store only through runPlannedCall', () => {
  // The ORDER of a planned call is the safety property (`tools/curation/curation-plan.ts`):
  // stored plan, prepare, preview, a second look for the plan, capacity and the tool's
  // own refusal BEFORE the key is redeemed, then redeem, start, run. A tool that calls
  // `findPlan`/`startPlan`/`runPlan`/`hasPlanCapacity` itself carries a second copy of
  // that order, and the copy is where the second look or the capacity check goes missing.
  const found = offenders(
    /\b(?:findPlan|startPlan|runPlan|hasPlanCapacity)\s*[<(]/,
    ['services/write/plan-runner.ts', 'tools/curation/curation-plan.ts'],
  );
  assert.deepEqual(found, [], 'plans are found, started and run in tools/curation/curation-plan.ts only');
  // Listing the live plans only READS them: the held full texts are counted across all of
  // them for the memory bound. Nothing else enumerates the store.
  assert.deepEqual(
    offenders(/\blivePlans\s*[<(]/, [
      'services/write/plan-runner.ts', 'tools/curation/curation-plan.ts', 'services/write/fulltext-plan.ts',
    ]),
    [], 'livePlans is read by plan-runner.ts, curation-plan.ts and the full-text memory bound only',
  );
  // A key is redeemed in one place for every single-call tool, and in the planned
  // course for plans — through `confirmOrExplain`, never `consumeToken` directly.
  assert.deepEqual(
    offenders(/\bconsumeToken\s*\(/, ['services/write/confirm.ts', 'tools/curation/curation-shared.ts']),
    [], 'consumeToken is called from curation-shared.ts (confirmOrExplain) only',
  );
});

test('runPlannedCall keeps its order: look again, capacity, own refusal, redeem, start', () => {
  const text = readFileSync(join(srcDir, 'tools/curation/curation-plan.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const at = (needle: string) => {
    const i = text.indexOf(needle);
    assert.ok(i >= 0, `runPlannedCall contains ${needle}`);
    return i;
  };
  const order = [
    'call.prepare(token)', 'findPlan<I>(kind, token, args)', 'hasPlanCapacity()',
    'call.beforeRedeem?.(draft)', 'confirmOrExplain(token, draft.cs)', 'startPlan(',
  ].map(at);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'the order is the safety property');
});

/**
 * A collection's text lives in up to two stores (the content endpoint and the
 * ordinary property), and `readCollectionText` is the one place that knows it.
 * `collectionTextOf` reads the ordinary property out of a bag alone: a reader
 * that calls it directly answers "no text" for every collection whose text
 * moved to the content store, and nothing fails. The formatter is the one other
 * caller, for the free `hasCompendium` signal of a search hit, which the
 * ordinary property carries and the content store cannot (it is not indexed).
 */
test('a collection text is read through readCollectionText, not through the ordinary property', () => {
  assert.deepEqual(
    offenders(/\bcollectionTextOf\b/, ['profile/profile.ts', 'services/compendium.ts', 'nodes/formatter.ts']),
    [],
    'use readCollectionText (services/compendium.ts) — a direct read misses the content store',
  );
});
