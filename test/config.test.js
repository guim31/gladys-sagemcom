// -----------------------------------------------------------------------------
// The normalization of the configuration (src/config.js).
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, parseAddress } from '../src/config.js';

test('the address: IP, port, URL copied from the browser, https', () => {
  assert.deepEqual(parseAddress('192.0.2.1'), { host: '192.0.2.1', port: null, secure: false });
  assert.deepEqual(parseAddress(' 192.0.2.1:8080 '), {
    host: '192.0.2.1',
    port: 8080,
    secure: false,
  });
  assert.deepEqual(parseAddress('http://192.0.2.1/2.0/gui/#/'), {
    host: '192.0.2.1',
    port: null,
    secure: false,
  });
  assert.deepEqual(parseAddress('https://192.0.2.1'), {
    host: '192.0.2.1',
    port: null,
    secure: true,
  });
  assert.equal(parseAddress('ftp://192.0.2.1'), null);
  assert.equal(parseAddress('http://admin:pw@192.0.2.1'), null, 'no credentials in the address');
  assert.equal(parseAddress(''), null);
});

test('defaults, bounds and fallbacks', () => {
  const config = normalizeConfig({});
  assert.equal(config.host, null);
  assert.equal(config.encryption, 'auto');
  assert.equal(config.pollIntervalMs, 30_000);
  assert.equal(config.awayDelayMs, 5 * 60_000);
  assert.equal(config.allowReboot, false);
  assert.equal(config.language, 'fr');
  const custom = normalizeConfig({
    host: 'nope://x',
    password: ' spaced ',
    encryption: 'md5',
    poll_interval: 120,
    away_delay: '2,6',
    allow_reboot: 'true',
    language: 'xx',
  });
  assert.equal(custom.invalidHost, true);
  assert.equal(custom.password, ' spaced ');
  assert.equal(custom.encryption, 'md5');
  assert.equal(custom.pollIntervalMs, 120_000);
  assert.equal(custom.awayDelayMs, 3 * 60_000);
  assert.equal(custom.allowReboot, true);
  assert.equal(custom.language, 'fr');
  assert.equal(normalizeConfig({ encryption: 'sha1', away_delay: 500 }).encryption, 'auto');
  assert.equal(normalizeConfig({ away_delay: 500 }).awayDelayMs, 60 * 60_000);
});
