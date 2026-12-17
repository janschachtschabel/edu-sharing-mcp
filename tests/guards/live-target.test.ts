/**
 * tests/guards/live-target.test.ts – which repositories the live contract tests
 * may write to. The list is closed: a host that is not named, a named host on
 * another port, or a look-alike name is refused, because the guard is what keeps
 * a writing test away from production.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LIVE_HOSTS, isAllowedLiveTarget } from '../live/guard.js';

test('the staging repository and the local test backend are allowed', () => {
  assert.equal(isAllowedLiveTarget('https://repository.staging.openeduhub.net/edu-sharing'), true);
  assert.equal(isAllowedLiveTarget('http://repository.127.0.0.1.nip.io:8100/edu-sharing'), true);
});

test('any other host, port or look-alike name is refused', () => {
  for (const url of [
    'https://repository.openeduhub.net/edu-sharing',
    'https://redaktion.openeduhub.net/edu-sharing',
    'http://repository.127.0.0.1.nip.io:8080/edu-sharing',
    'http://repository.127.0.0.1.nip.io/edu-sharing',
    'https://repository.staging.openeduhub.net.example.org/edu-sharing',
    'https://evil.example/repository.staging.openeduhub.net',
  ]) {
    assert.equal(isAllowedLiveTarget(url), false, url);
  }
});

test('an unparsable URL is refused rather than thrown past the guard', () => {
  assert.equal(isAllowedLiveTarget('not a url'), false);
});

test('the list stays short and names no production host', () => {
  assert.ok(LIVE_HOSTS.length <= 4);
  for (const host of LIVE_HOSTS) assert.doesNotMatch(host, /^repository\.openeduhub\.net/);
});
