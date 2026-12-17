/**
 * helm-chart.test.ts – The chart must keep the properties the service
 * depends on, in the shape the platform's deployment rules ask for (IT rules
 * of 2026-12-02: edu-sharing Common Lib, global-then-local values). Ported
 * from release/v1.8.0.
 *
 * The chart is YAML nobody runs in CI, written for a platform team that will
 * edit it. The things pinned here are the ones an edit breaks without anything
 * failing: a second replica (every approval, plan and rate budget lives in
 * process memory), a probe on `/ready` (takes the only pod out of service
 * because the REPOSITORY is down), a grace period shorter than the server's own
 * drain, a credential in `values.yaml`, and a setting the compose deployment
 * carries that the chart quietly cannot.
 *
 * Read as text on purpose: no `helm` binary and no YAML dependency. That proves
 * what the files SAY, not what a cluster does with them.
 *
 * Every check reads the files WITHOUT their comments (`values`, `tpl`): a
 * comment may name what the YAML must not do, and — the other direction — a
 * line that only survives inside a comment must not satisfy a check.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHUTDOWN_GRACE_MS } from '../../src/server/shutdown.js';

const root = new URL('../../', import.meta.url);
const read = (name: string) => readFileSync(fileURLToPath(new URL(name, root)), 'utf8');

const CHART = 'deploy/helm/edusharing-mcp/';
const chart = (name: string) => read(CHART + name);
const templateNames = readdirSync(fileURLToPath(new URL(`${CHART}templates/`, root)));
const templates = new Map(templateNames.map(n => [n, chart(`templates/${n}`)]));

/**
 * A YAML file without its comments: whole comment lines, and a trailing
 * ` # …` after a value. A `#` inside quotes or without a space before it is
 * content, not a comment.
 */
function withoutComments(text: string): string {
  return text.split(/\r?\n/)
    .filter(l => !/^\s*#/.test(l))
    .map((line) => {
      let quote = '';
      for (let i = 0; i < line.length; i++) {
        const c = line[i]!;
        if (quote) { if (c === quote) quote = ''; continue; }
        if (c === '"' || c === "'") quote = c;
        else if (c === '#' && /\s/.test(line[i - 1] ?? '')) return line.slice(0, i).trimEnd();
      }
      return line;
    })
    .join('\n');
}

/** values.yaml and one template, comment-free — what every check below reads. */
const values = withoutComments(chart('values.yaml'));
const tpl = (name: string): string => {
  const text = templates.get(name);
  assert.ok(text !== undefined, `templates/${name} is missing`);
  return withoutComments(text);
};

/** Names a variable must match to count as a credential, whatever list the chart keeps. */
const SECRET_LIKE = /PASSWORD|PRIVATE_KEY|API_KEY|TOKEN|SECRET|CLIENT_KEYS|SERVICE_USER/;

/** Words of a `define` block in _helpers.tpl. */
function helperList(name: string): string[] {
  const body = tpl('_helpers.tpl').match(new RegExp(`define "${name}" -\\}\\}\\s*([A-Z0-9_ ]+?)\\s*\\{\\{-? end`))?.[1];
  assert.ok(body, `_helpers.tpl must define ${name} as a list of variable names`);
  return body.trim().split(/\s+/);
}

/** Keys of the top-level `config:` map in values.yaml. */
function configKeys(): string[] {
  const lines = values.split('\n');
  const start = lines.findIndex(l => /^config:\s*$/.test(l));
  assert.notEqual(start, -1, 'values.yaml must have a config: map');
  const keys: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const key = line.match(/^ {2}([A-Z][A-Z0-9_]*):/)?.[1];
    if (key) keys.push(key);
  }
  return keys;
}

/** Variable names the compose service puts into the container (as in deploy-env-passthrough.test.ts). */
function composeVars(): string[] {
  const body = read('docker-compose.yml');
  const start = body.indexOf('environment:');
  assert.notEqual(start, -1, 'docker-compose.yml must declare an environment block');
  const names: string[] = [];
  for (const line of body.slice(start).split(/\r?\n/).slice(1)) {
    if (line.trim() === '' || /^\s*#/.test(line)) continue;
    const name = line.match(/^\s{6,}([A-Z][A-Z0-9_]*):/)?.[1];
    if (!name) break;
    names.push(name);
  }
  return names;
}

test('the chart runs exactly one replica and never two pods at once', () => {
  const deployment = tpl('deployment.yaml');
  assert.match(deployment, /^ {2}replicas: 1$/m, 'replicas must be the literal 1, not a value somebody can raise');
  assert.match(deployment, /^ {2}strategy:\n {4}type: Recreate$/m, 'RollingUpdate keeps two pods alive at once');
  assert.doesNotMatch(values, /^\s*replica(s|Count)\s*:/m, 'no value may offer a replica count');
});

test('there is no autoscaler', () => {
  for (const name of templates.keys()) {
    assert.doesNotMatch(tpl(name), /HorizontalPodAutoscaler|autoscaling\//, `${name} must not define an autoscaler`);
  }
  assert.doesNotMatch(values, /^\s*autoscaling\s*:/m);
});

test('both probes ask /health, liveness on the management port and readiness on the API port', () => {
  const deployment = tpl('deployment.yaml');
  const probe = (kind: string) => deployment.match(new RegExp(`${kind}Probe:\\n\\s+httpGet:\\n\\s+path: (\\S+)\\n\\s+port: (\\S+)`));
  assert.deepEqual(probe('liveness')?.slice(1), ['/health', 'management']);
  // The management port keeps answering while the public listener drains — a
  // readiness probe there would keep traffic coming to a port that refuses it.
  assert.deepEqual(probe('readiness')?.slice(1), ['/health', 'api']);
  assert.equal(deployment.match(/Probe:/g)?.length, 2, 'a third probe needs its own decision about /ready');
});

test('nothing in templates/ probes or routes to /ready', () => {
  // /ready answers 503 while the REPOSITORY is unreachable: as a probe it takes
  // the only pod out of service for a fault that is not its own. Matched as a
  // `path:` — prose (NOTES, an alert's description) may name the endpoint.
  for (const name of templates.keys()) {
    assert.doesNotMatch(tpl(name), /path:\s*["']?\/ready\b/, `${name} must not use /ready as a path`);
  }
  const paths = [...tpl('deployment.yaml').matchAll(/^\s*path:\s*(\S+)/gm)].map(m => m[1]);
  assert.deepEqual(paths, ['/health', '/health']);
});

test('the pod gets longer to stop than the server takes to drain', () => {
  const seconds = Number(values.match(/^terminationGracePeriod:\s*(\d+)\s*$/m)?.[1]);
  assert.ok(Number.isFinite(seconds), 'values.yaml must set terminationGracePeriod');
  assert.ok(seconds * 1000 > SHUTDOWN_GRACE_MS,
    `${seconds}s must exceed SHUTDOWN_GRACE_MS (${SHUTDOWN_GRACE_MS} ms) or the kubelet kills a write the server is still waiting for`);
  const compose = Number(read('docker-compose.yml').match(/^\s*stop_grace_period:\s*(\d+)s/m)?.[1]);
  assert.ok(seconds >= compose, `not below the compose file's stop_grace_period (${compose}s)`);
  assert.match(tpl('deployment.yaml'), /terminationGracePeriodSeconds: \{\{ \.Values\.terminationGracePeriod \}\}/,
    'the deployment must actually use the value');
});

test('appVersion is the package version; the image follows the platform defaults', () => {
  const version = (JSON.parse(read('package.json')) as { version: string }).version;
  assert.equal(withoutComments(chart('Chart.yaml')).match(/^appVersion:\s*"?([^"\s]+)"?\s*$/m)?.[1], version);
  // One chart per version of the service: the release job packages the chart under the tag's number.
  assert.equal(withoutComments(chart('Chart.yaml')).match(/^version:\s*"?([^"\s]+)"?\s*$/m)?.[1], version);
  // IT rules §1: an empty tag falls back to appVersion, and every container
  // pulls Always (pull on every pod start).
  assert.match(values, /^image:\n(?: {2}.*\n)*? {2}tag: ""$/m);
  assert.match(values, /^image:\n(?: {2}.*\n)*? {2}name: edusharing-mcp$/m);
  assert.match(values, /^global:\n(?: {2}.*\n)*? {2}image:\n(?: {4}.*\n)*? {4}pullPolicy: Always$/m);
  const deployment = tpl('deployment.yaml');
  assert.match(deployment, /imagePullPolicy: \{\{ \.Values\.global\.image\.pullPolicy \}\}/);
  assert.match(deployment, /include "edusharing_common_lib\.images\.image" \. \}\}\{\{ \.Values\.image\.name \}\}:\{\{ \.Values\.image\.tag \| default \.Chart\.AppVersion \}\}/);
});

test('the chart depends on the edu-sharing Common Lib and uses its helpers', () => {
  const chartYaml = withoutComments(chart('Chart.yaml'));
  assert.match(chartYaml, /^dependencies:\n\s+- name: edu_sharing-community-common-lib\n\s+repository: https:\/\/artifacts\.edu-sharing\.com\/repository\/helm\/\n\s+version: 1\.x\.x$/m);
  assert.match(chart('Chart.lock'), /name: edu_sharing-community-common-lib/, 'Chart.lock pins the resolved version');
  // Names and selectors come from the lib, so every chart of the platform names alike.
  for (const name of ['deployment.yaml', 'service.yaml', 'configmap.yaml']) {
    assert.match(tpl(name), /include "edusharing_common_lib\.names\.name"/, `${name} names its object through the lib`);
  }
  assert.match(tpl('deployment.yaml'), /matchLabels: \{\{ include "edusharing_common_lib\.labels\.app"/);
  // The version label changes with every release; in a selector it would break `helm upgrade`.
  for (const name of templates.keys()) {
    for (const m of tpl(name).matchAll(/(?:matchLabels|selector):\s*\{\{-? include "([^"]+)"/g)) {
      assert.equal(m[1], 'edusharing_common_lib.labels.app', `${name}: selectors use labels.app only`);
    }
  }
});

test('REPOSITORY_URL is the only value the chart requires', () => {
  // IT rules §3 ask for a chart that installs without values. The server has no
  // default repository on purpose and refuses to start without one, so the
  // chart asks for exactly that one value — and nothing else.
  assert.match(values, /^ {2}REPOSITORY_URL: ""$/m, 'no default repository');
  const cm = tpl('configmap.yaml');
  assert.match(cm, /^ {2}REPOSITORY_URL: \{\{ required "[^"]+" \.Values\.config\.REPOSITORY_URL \| quote \}\}$/m);
  assert.equal(cm.match(/\{\{-? *required\b/g)?.length, 1, 'configmap.yaml requires REPOSITORY_URL and nothing else');
  for (const [name, text] of templates) {
    // Opt-ins only: a scrape token (its Secret).
    if (['configmap.yaml', '_helpers.tpl', 'NOTES.txt', 'servicemonitor.yaml'].includes(name)) continue;
    assert.doesNotMatch(withoutComments(text), /\brequired\b/, `${name}: nothing may be required on the defaults`);
  }
  assert.match(values, /^ingress:\n(?: {2}.*\n)*? {2}enabled: false$/m);
  assert.match(values, /^ingress:\n(?: {2}.*\n)*? {2}hosts: \[\]$/m);
  assert.match(values, /^global:\n(?: {2}.*\n)*? {4}networkPolicy:\n {6}enabled: false$/m);
  assert.match(values, /^global:\n(?: {2}.*\n)*? {2}metrics:\n(?: {4}.*\n)*? {6}enabled: false$/m);
});

test('every value in values.yaml carries a ## @param line with its path', () => {
  // IT rules §3. A map documented as a whole (`## @param resources …`) covers its leaves.
  const lines = chart('values.yaml').split(/\r?\n/);
  const path: string[] = [];
  const documented = new Set<string>();
  const missing: string[] = [];
  lines.forEach((line, i) => {
    const m = line.match(/^( *)([A-Za-z][A-Za-z0-9_-]*):(?:\s+(\S.*))?$/);
    if (!m) return;
    path.length = m[1]!.length / 2;
    path.push(m[2]!);
    const key = path.join('.');
    let j = i - 1;
    while (j >= 0 && /^\s*#/.test(lines[j]!)) {
      if (lines[j]!.trim().startsWith(`## @param ${key} `)) documented.add(key);
      j--;
    }
    if (m[3] === undefined || /^#/.test(m[3])) return; // a map: documented itself or through its leaves
    if (!path.some((_, n) => documented.has(path.slice(0, n + 1).join('.')))) missing.push(key);
  });
  assert.ok(documented.size > 60, 'the @param lines were not read');
  assert.deepEqual(missing, [], 'values without a "## @param <path> <description>" line above them (or above their map)');
});

test('no credential can be given in values.yaml or lands in the ConfigMap', () => {
  const secretKeys = helperList('edusharing-mcp.secretKeys');
  for (const file of ['values.yaml', 'templates/configmap.yaml']) {
    const body = withoutComments(chart(file));
    for (const line of body.split('\n')) {
      const m = line.match(/^\s*([A-Z][A-Z0-9_]*):\s*(.*)$/);
      if (!m) continue;
      assert.ok(!SECRET_LIKE.test(m[1]!), `${file}: ${m[1]} is a credential and must come from existingSecret`);
      assert.ok(!secretKeys.includes(m[1]!), `${file}: ${m[1]} is in the chart's own secret list`);
    }
  }
  assert.match(values, /^config:\n(?: {2}.*\n|\s*\n)*? {2}existingSecret: ""$/m);
  for (const name of templates.keys()) {
    assert.doesNotMatch(tpl(name), /^kind:\s*Secret\s*$/m, `${name}: the chart must not create a Secret`);
  }
  // The guard that makes `--set config.METRICS_TOKEN=…` fail instead of render.
  assert.match(tpl('configmap.yaml'), /has \$name \$secret[\s\S]*?fail/);
});

test('every credential-like variable of the compose file comes from the existing Secret', () => {
  const secretKeys = helperList('edusharing-mcp.secretKeys');
  const expected = composeVars().filter(n => SECRET_LIKE.test(n));
  assert.ok(expected.length >= 5, 'the compose file should name the five known credentials');
  assert.deepEqual([...secretKeys].sort(), [...expected].sort());
  assert.match(tpl('deployment.yaml'), /secretKeyRef:\n\s+name: \{\{ \$\.Values\.config\.existingSecret/);
});

test('every variable docker-compose.yml passes to the container can be set through the chart', () => {
  const settable = new Set([
    ...configKeys(),
    ...helperList('edusharing-mcp.secretKeys'),
    // Set by the chart itself in configmap.yaml — and really there, not only listed.
    ...helperList('edusharing-mcp.fixedKeys').filter(n => new RegExp(`^ {2}${n}: `, 'm').test(tpl('configmap.yaml'))),
  ]);
  // The escape hatch: a row in the README's "Deliberately not in the chart" table.
  const omittedSection = chart('README.md').split(/^## /m).find(s => s.startsWith('Deliberately not in the chart')) ?? '';
  assert.ok(omittedSection, 'the chart README must keep its "Deliberately not in the chart" section');
  const omitted = new Set([...omittedSection.matchAll(/`([A-Z][A-Z0-9_]*)`/g)].map(m => m[1]!));

  const compose = composeVars();
  assert.ok(compose.length > 40, 'the compose list was not read');
  assert.deepEqual(
    compose.filter(n => !settable.has(n) && !omitted.has(n)),
    [],
    'passed by docker-compose.yml but neither settable through the chart nor listed in its README as left out',
  );
  // The other direction: a config key the server does not know is a typo that sets nothing.
  assert.deepEqual(configKeys().filter(n => !compose.includes(n)), [], 'config keys docker-compose.yml does not know');
});

test('one ClusterIP service carries both ports, and the Ingress only the API port', () => {
  assert.match(tpl('configmap.yaml'), /^ {2}INTERNAL_PORT: \{\{ \.Values\.service\.port\.management/m);
  assert.match(tpl('configmap.yaml'), /^ {2}PORT: \{\{ \.Values\.service\.port\.api\.internal/m);
  const service = tpl('service.yaml');
  assert.doesNotMatch(service, /^---$/m, 'one service');
  assert.match(service, /^ {2}type: ClusterIP$/m, 'type: ClusterIP, literally (IT rules §4)');
  assert.match(service, /targetPort: api[\s\S]*targetPort: management/);
  const ingress = tpl('ingress.yaml');
  assert.doesNotMatch(ingress, /management/i, 'the Ingress must not reference the management port');
  assert.match(ingress, /^\{\{- if and \.Values\.ingress\.enabled \(not \.Values\.global\.cluster\.istio\.enabled\) \}\}/m);
});

test('the container is hardened like the compose service', () => {
  // Dockerfile: USER node (uid 1000). compose: read_only, no-new-privileges, cap_drop ALL, tmpfs /tmp, volume /data.
  assert.match(read('Dockerfile'), /^USER node$/m);
  for (const line of ['runAsNonRoot: true', 'runAsUser: 1000', 'allowPrivilegeEscalation: false', 'readOnlyRootFilesystem: true', 'drop: ["ALL"]']) {
    assert.ok(values.split('\n').some(l => l.trim() === line), `values.yaml must keep "${line}" as a setting, not in a comment`);
  }
  const deployment = tpl('deployment.yaml');
  assert.match(deployment, /mountPath: \/tmp/);
  assert.match(tpl('pvc.yaml'), /accessModes:\n\s+- ReadWriteOnce$/m, 'fixed in the template: part of the one-instance rule');
});

test('the registry file lies in the directory the claim is mounted at', () => {
  // The access registry is the one file on disk. A mount at another path than
  // the file's directory leaves it on the read-only root filesystem (the server
  // then cannot write it) — or, were that writable, in the container layer,
  // gone with every restart.
  const registryPath = tpl('configmap.yaml').match(/^ {2}AUTH_REGISTRY_PATH: "([^"]+)"$/m)?.[1];
  assert.ok(registryPath, 'configmap.yaml must set AUTH_REGISTRY_PATH to a literal path');
  const deployment = tpl('deployment.yaml');
  const mounts = new Map([...deployment.matchAll(/- name: (\S+)\n\s+mountPath: (\S+)/g)].map(m => [m[2]!, m[1]!]));
  const volume = mounts.get(posix.dirname(registryPath));
  assert.ok(volume, `no volume is mounted at ${posix.dirname(registryPath)} (mounts: ${[...mounts.keys()].join(', ')})`);
  // …and that volume is the one backed by the claim.
  assert.match(deployment, new RegExp(`- name: ${volume}\\n(?:\\s+\\{\\{.*\\n)*\\s+persistentVolumeClaim:`),
    `the volume "${volume}" must be the PersistentVolumeClaim`);
});

test('the NetworkPolicy comes from the Common Lib: off by default, API for clients, management for Prometheus', () => {
  const block = values.match(/^networkPolicy:\n((?: {2}.*\n)+)/m)?.[1];
  assert.ok(block, 'values.yaml must have a networkPolicy: map');
  assert.match(block, /^ {2}enabled: null$/m, 'null: the global switch decides');
  assert.match(block, /^ {2}clients: \[bildungs-api\]$/m, 'the b-api calls the service (IT open point 4)');
  const policy = tpl('networkpolicy.yaml');
  assert.match(policy, /include "edusharing_common_lib\.networkpolicy"/);
  assert.match(policy, /"ports" \(list "api"\) "from" \$api/);
  assert.match(policy, /"ports" \(list "management"\) "from" \(list "prometheus"\)/);
  assert.match(policy, /ingress\.enabled/, 'an Ingress is reached through the ingress controller');
});

test('ServiceMonitor and PrometheusRule render only where the cluster knows them and the global switch is on', () => {
  for (const [name, flag] of [['servicemonitor.yaml', 'servicemonitor'], ['prometheusrule.yaml', 'rules']] as const) {
    const t = tpl(name);
    assert.match(t, /^\{\{- if \.Capabilities\.APIVersions\.Has "monitoring\.coreos\.com\/v1" \}\}/m, `${name}: only where the CRDs exist`);
    assert.match(t, new RegExp(`\\{\\{- if \\.Values\\.global\\.metrics\\.${flag}\\.enabled \\}\\}`), `${name}: the global switch`);
  }
  // Each rule can be switched off on its own (config.metrics.rules.<rule>.enabled).
  const rules = tpl('prometheusrule.yaml');
  const alerts = [...rules.matchAll(/- alert: (\w+)/g)].length;
  const guards = [...rules.matchAll(/\{\{- with \$r\.(\w+) \}\}\{\{- if \.enabled \}\}/g)].map(m => m[1]!);
  assert.equal(guards.length, alerts, 'every alert hangs on its own enabled switch');
  for (const g of guards) assert.match(values, new RegExp(`^ {6}${g}:\\n {8}enabled: true$`, 'm'), `config.metrics.rules.${g} is in values.yaml`);
});

test('the ServiceMonitor scrapes a port the Service has, and the alerts select the job it creates', () => {
  // Two couplings that fail silently: a wrong port name scrapes nothing, a wrong
  // job label makes every alert select nothing — and all tests would stay green.
  const port = tpl('servicemonitor.yaml').match(/- port: (\S+)/)?.[1];
  assert.ok(port, 'servicemonitor.yaml must name its endpoint port');
  assert.match(tpl('service.yaml'), new RegExp(`- name: ${port}\\n`), `the Service has no port named ${port}`);
  // Prometheus Operator labels the job with the Service's name.
  const serviceName = tpl('service.yaml').match(/^ {2}name: (\{\{.*\}\})$/m)?.[1];
  assert.ok(serviceName, 'service.yaml must name the Service through an include');
  const selector = tpl('_helpers.tpl').match(/define "edusharing-mcp\.promSelector" -\}\}\n(.*)\n/)?.[1] ?? '';
  assert.ok(selector.includes(`job="${serviceName}"`), `promSelector must select job="${serviceName}", has: ${selector}`);
});

test('alert rules use only metrics the server exports', () => {
  // The server's own series are written as `${METRIC_PREFIX}<name>` (or `${P}`
  // for the same prefix); the process and Node series as literals.
  const prefix = read('src/server/metrics.ts').match(/export const METRIC_PREFIX = '([a-z_]+)'/)?.[1];
  assert.ok(prefix, 'METRIC_PREFIX was not read from src/server/metrics.ts');
  const exported = new Set<string>(['up']);
  const sources = ['src/server/metrics.ts', 'src/rest/metrics-route.ts', 'src/apps/tool-defaults.ts',
    'src/repo/repo-fetch.ts', 'src/server/http-app.ts', 'src/rest/rate-limited.ts'];
  for (const file of sources) {
    const body = read(file);
    for (const m of body.matchAll(/\$\{(?:METRIC_PREFIX|P)\}([a-z0-9_]+)/g)) exported.add(prefix + m[1]!);
    for (const m of body.matchAll(/'((?:process|nodejs)_[a-z0-9_]+)'/g)) exported.add(m[1]!);
  }
  const rules = tpl('prometheusrule.yaml');
  const used = [...rules.matchAll(/\b((?:edusharing_mcp|process|nodejs|kube|container)_[a-z0-9_]+?)(?:_bucket)?\s*\{/g)].map(m => m[1]!);
  assert.ok(used.length >= 8, 'the rules were not read');
  assert.deepEqual(used.filter(n => !exported.has(n)), [], 'an alert on a series nobody exports never fires');
});

/**
 * The label values an alert expression asks for: `label="a"`, `label=~"a|b"`,
 * `label!="a"`, `label!~"a|b"` on one metric, alternatives split.
 */
function matcherValues(rules: string, metric: string, label: string): string[] {
  // The Helm selector include carries braces of its own.
  const flat = rules.replace(/\{\{-? *\$sel *-?\}\}/g, 'SEL');
  const out: string[] = [];
  for (const sel of flat.matchAll(new RegExp(`\\b${metric}(?:_bucket)?\\s*\\{([^}]*)\\}`, 'g'))) {
    for (const m of sel[1]!.matchAll(new RegExp(`\\b${label}\\s*(?:=~|!~|!=|=)\\s*"([^"]*)"`, 'g'))) out.push(...m[1]!.split('|'));
  }
  return out;
}

test('alert rules name only label values the source emits', () => {
  // A matcher on a value nobody emits selects nothing: the alert never fires,
  // or — on the excluding side — excludes nothing.
  const rules = tpl('prometheusrule.yaml');

  // edusharing_mcp_tool_calls_total{outcome}: the literals of the one seam (src/apps/tool-defaults.ts).
  const defaults = read('src/apps/tool-defaults.ts');
  const seam = defaults.slice(defaults.indexOf("let outcome = '"), defaults.indexOf('tool_calls_total'));
  const toolOutcomes = new Set([...seam.matchAll(/'([a-z]+)'/g)].map(m => m[1]!));
  assert.deepEqual([...toolOutcomes].sort(), ['error', 'ok', 'thrown'], 'the tool outcomes were not read from tool-defaults.ts');

  // edusharing_mcp_upstream_requests_total{outcome}: the literals repo-fetch.ts counts, plus the status classes it builds.
  const repoFetch = read('src/repo/repo-fetch.ts');
  const upstreamOutcomes = new Set<string>();
  for (const m of repoFetch.matchAll(/\btimed\(([^,]*),/g)) for (const lit of m[1]!.matchAll(/'([a-z]+)'/g)) upstreamOutcomes.add(lit[1]!);
  assert.match(repoFetch, /timed\(`\$\{Math\.floor\(res\.status \/ 100\)\}xx`/, 'repo-fetch.ts no longer counts by status class');
  for (const cls of ['1xx', '2xx', '3xx', '4xx', '5xx']) upstreamOutcomes.add(cls);
  assert.ok(upstreamOutcomes.has('error'), '"error" was not read from repo-fetch.ts');

  // edusharing_mcp_http_*{route}: what routeClass returns (src/server/http-app.ts).
  const app = read('src/server/http-app.ts');
  const start = app.indexOf('export function routeClass(');
  assert.notEqual(start, -1, 'http-app.ts has no routeClass');
  const routes = new Set([...app.slice(start, app.indexOf('\n}', start)).matchAll(/return '([a-z]+)'/g)].map(m => m[1]!));
  assert.ok(routes.has('ready') && routes.has('mcp') && routes.size >= 6, 'the route classes were not read');

  const check = (metric: string, label: string, emitted: Set<string>, atLeast: number) => {
    const asked = matcherValues(rules, metric, label);
    assert.ok(asked.length >= atLeast, `${metric}{${label}}: only ${asked.length} matcher values were read`);
    assert.deepEqual(asked.filter(v => !emitted.has(v)), [], `${metric}{${label}=…} names a value the source never emits`);
  };
  check('edusharing_mcp_tool_calls_total', 'outcome', toolOutcomes, 3);
  check('edusharing_mcp_upstream_requests_total', 'outcome', upstreamOutcomes, 2);
  check('edusharing_mcp_http_requests_total', 'route', routes, 2);
  check('edusharing_mcp_http_request_duration_seconds', 'route', routes, 1);

  // The 5xx alert must not fire for the repository's state: /ready answers 503 by design.
  const serverErrors = rules.slice(rules.indexOf('alert: EduSharingMcpServerErrors'), rules.indexOf('alert: EduSharingMcpSlowRequests'));
  assert.match(serverErrors, /route!~"[^"]*\bready\b[^"]*"/, 'EduSharingMcpServerErrors must exclude route="ready"');
});

test('the memory alert is 85 % of the memory limit', () => {
  const limit = values.match(/^resources:\n(?: {2}.*\n)*? {2}limits:\n(?: {4}.*\n)*? {4}memory: (\d+)Mi$/m)?.[1];
  assert.ok(limit, 'values.yaml must set resources.limits.memory in Mi');
  const threshold = values.match(/^ {6}memoryNearLimit:\n(?: {8}.*\n)*? {8}threshold: "(\d+)"$/m)?.[1];
  assert.equal(Number(threshold), Math.floor(Number(limit) * 1024 * 1024 * 0.85));
});
