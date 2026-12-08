// -----------------------------------------------------------------------------
// What the integration writes at the default level (info): the lifecycle
// only. A normal reading writes nothing, a failure that repeats is logged
// once, and its end once. Never the password, its hash, the auth key nor the
// nonces, even at debug. (Adapted from guim31/gladys-keenetic.)
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hash } from '../src/sagemcom/jsonreq.js';
import { PASSWORD, baseConfig, createAll, createWorld, later } from './helpers/world.js';

/** Capture the lines of the SDK logger at the given LOG_LEVEL. */
function captureLogs(t, level = 'info') {
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = level;
  t.after(() => {
    process.env.LOG_LEVEL = previous;
  });
  const lines = [];
  const record =
    (stream) =>
    (...args) =>
      lines.push({
        stream,
        text: args.map((arg) => (arg instanceof Error ? arg.stack : String(arg))).join(' '),
      });
  t.mock.method(console, 'log', record('out'));
  t.mock.method(console, 'error', record('err'));
  return { lines, clear: () => lines.splice(0), texts: () => lines.map((line) => line.text) };
}

async function world(t, options = {}) {
  const w = await createWorld(options);
  t.after(() => w.app.stop());
  return w;
}

test('a normal reading cycle writes nothing at info', async (t) => {
  const logs = captureLogs(t);
  const w = await world(t);
  assert.ok(
    logs.texts().some((text) => text.includes('connected (firmware SGFc10000032, sha512)')),
    'the start is logged',
  );
  await createAll(w);
  logs.clear();
  for (let i = 0; i < 5; i += 1) {
    w.box.traffic(1_000_000 * i, 100_000);
    w.box.setActive('00:00:5e:00:53:40', i % 2 === 0);
    if (i === 2) {
      w.box.expireSessions(); // a new login is not an event either
    }
    await later(w, 1);
  }
  assert.deepEqual(logs.texts(), []);
});

test('a box that stays down is logged once, and once when it is back', async (t) => {
  const logs = captureLogs(t);
  const w = await world(t);
  logs.clear();
  w.box.goOffline();
  for (let i = 0; i < 6; i += 1) {
    await later(w, 1);
  }
  assert.equal(logs.lines.length, 1, logs.texts().join('\n'));
  assert.equal(logs.lines[0].stream, 'err');
  logs.clear();
  w.box.goOnline();
  await later(w, 1);
  await later(w, 1);
  assert.equal(logs.lines.length, 1, logs.texts().join('\n'));
  assert.match(logs.lines[0].text, /connection restored/);
});

test('a refused password is logged once and never written', async (t) => {
  const logs = captureLogs(t);
  const w = await world(t, { config: baseConfig({ password: 'wrong-password-123' }) });
  for (let i = 0; i < 5; i += 1) {
    await later(w, 11);
  }
  const warnings = logs.lines.filter((line) => line.stream === 'err');
  assert.equal(warnings.length, 1, logs.texts().join('\n'));
  assert.ok(!logs.texts().join('\n').includes('wrong-password-123'));
});

test('Gladys refusing the states is logged once', async (t) => {
  const logs = captureLogs(t);
  const w = await world(t);
  await createAll(w);
  logs.clear();
  w.gladys.publishStates = async () => {
    throw new Error('HTTP 500');
  };
  for (let i = 0; i < 4; i += 1) {
    w.box.setUptime(4_000_000 + i * 3600);
    await later(w, 1);
  }
  assert.equal(logs.lines.length, 1, logs.texts().join('\n'));
  assert.match(logs.lines[0].text, /States refused/);
});

test('one line per transition of the Internet, one per reboot', async (t) => {
  const logs = captureLogs(t);
  const w = await world(t, { config: baseConfig({ allow_reboot: true }) });
  logs.clear();
  w.box.setWan(false);
  await later(w, 1);
  await later(w, 1);
  assert.equal(logs.lines.length, 1, logs.texts().join('\n'));
  assert.match(logs.texts()[0], /Internet is down/);
  logs.clear();
  await w.fake.sceneAction('reboot_box', {});
  assert.equal(logs.lines.length, 1, logs.texts().join('\n'));
  assert.match(logs.texts()[0], /reboot requested/);
});

test('LOG_LEVEL=debug: no password, hash, auth key nor nonce, ever', async (t) => {
  const logs = captureLogs(t, 'debug');
  const bodies = [];
  const w = await world(t, { config: baseConfig({ allow_reboot: true }) });
  const handle = w.box.handle.bind(w.box);
  w.box.handle = (url, options) => {
    bodies.push(new URLSearchParams(options.body).get('req'));
    return handle(url, options);
  };
  await createAll(w);
  w.box.goOffline();
  await later(w, 1);
  await later(w, 1);
  w.box.goOnline();
  w.box.expireSessions();
  await later(w, 1);
  await w.fake.action('test_connection', {});
  await w.fake.sceneAction('reboot_box', {});
  const text = logs.texts().join('\n');
  assert.match(text, /\[DEBUG\].*again/);
  for (const secret of [PASSWORD, hash('sha512', PASSWORD), hash('md5', PASSWORD)]) {
    assert.ok(!text.includes(secret), 'never the password nor its hash');
  }
  assert.ok(bodies.length > 3);
  for (const body of bodies) {
    const { request } = JSON.parse(body);
    assert.ok(!text.includes(request['auth-key']), 'never an auth key');
  }
  for (const session of w.box.sessions.values()) {
    assert.ok(!text.includes(session.nonce), 'never a server nonce');
  }
});
