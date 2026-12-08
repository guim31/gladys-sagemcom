// -----------------------------------------------------------------------------
// The JSON-req protocol and the client, against the fake box (MD5 and SHA-512
// firmwares) and the real replies of test/fixtures/sagemcom/ (captures of
// python-sagemcom-api and sagemcom_fast_exporter): the hashes, the login, a
// wrong password, the lock, the session limit, an expired session, unknown
// paths, something that is not a Sagemcom.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { SagemcomClient, openClient } from '../src/sagemcom/client.js';
import { ERROR_KINDS, SagemcomError } from '../src/sagemcom/errors.js';
import { JsonReqSession, authKey, encodeXpath, unwrap } from '../src/sagemcom/jsonreq.js';
import { FakeSagemcom, createNetwork, fixture } from './helpers/fakeSagemcom.js';

const HOST = '192.0.2.1';
const options = (box, extra = {}) => ({
  host: HOST,
  username: 'admin',
  password: 'secret',
  encryption: 'auto',
  request: createNetwork({ [HOST]: box }).request,
  ...extra,
});

const kindOf = async (promise) => {
  try {
    await promise;
  } catch (err) {
    assert.ok(err instanceof SagemcomError, err.stack);
    return err.kind;
  }
  return null;
};

test('the auth key follows the firmware formula (MD5 and SHA-512)', () => {
  const md5 = (text) => createHash('md5').update(text).digest('hex');
  const credential = md5(`admin:4152204859:${md5('secret')}`);
  assert.equal(
    authKey({
      method: 'md5',
      username: 'admin',
      passwordHash: md5('secret'),
      serverNonce: '4152204859',
      requestId: 3,
      cnonce: 12345,
    }),
    md5(`${credential}:3:12345:JSON:/cgi/json-req`),
  );
  const sha = (text) => createHash('sha512').update(text).digest('hex');
  assert.equal(
    authKey({
      method: 'sha512',
      username: 'admin',
      passwordHash: sha('secret'),
      serverNonce: '',
      requestId: 0,
      cnonce: 7,
    }),
    sha(`${sha(`admin::${sha('secret')}`)}:0:7:JSON:/cgi/json-req`),
  );
});

test('xpaths are encoded as the web interface does', () => {
  assert.equal(
    encodeXpath("Device/WiFi/Radios/Radio[@uid='1']/Status"),
    "Device/WiFi/Radios/Radio[@uid='1']/Status",
  );
  assert.equal(encodeXpath('Device/X Y'), 'Device/X%20Y');
  assert.deepEqual(unwrap('Device/DeviceInfo', { DeviceInfo: { UpTime: 1 } }), { UpTime: 1 });
  assert.deepEqual(unwrap('Device/Hosts/Hosts', [1]), [1]);
});

for (const method of ['md5', 'sha512']) {
  test(`auto finds the ${method} firmware and keeps it`, async () => {
    const box = new FakeSagemcom({ method });
    const client = await openClient(options(box));
    assert.equal(client.method, method);
    assert.equal(box.logins.failed, method === 'md5' ? 0 : 1, 'one wrong try at most');
    const identity = await client.identity();
    assert.equal(identity.mac, '00:00:5e:00:53:01');
    const reading = await client.read();
    assert.equal(reading.hosts.length, 5);
    assert.equal(reading.wan.up, true);
    await client.close();
    assert.equal(box.sessions.size, 0, 'logged out');
  });
}

test('a chosen method is the only one tried', async () => {
  const box = new FakeSagemcom({ method: 'sha512' });
  assert.equal(await kindOf(openClient(options(box, { encryption: 'md5' }))), ERROR_KINDS.AUTH);
  assert.equal(box.logins.failed, 1);
});

test('a wrong password is AUTH, and the box locks after too many', async () => {
  const box = new FakeSagemcom({ lockAfter: 2 });
  assert.equal(await kindOf(openClient(options(box, { password: 'wrong' }))), ERROR_KINDS.AUTH);
  assert.equal(box.logins.failed, 2, 'MD5 then SHA-512');
  assert.equal(await kindOf(openClient(options(box))), ERROR_KINDS.LOCKED);
});

test('every session slot taken is SESSIONS', async () => {
  const box = new FakeSagemcom({ maxSessions: 1 });
  await openClient(options(box, { encryption: 'sha512' }));
  assert.equal(
    await kindOf(openClient(options(box, { encryption: 'sha512' }))),
    ERROR_KINDS.SESSIONS,
  );
});

test('an expired session is opened again, once, transparently', async () => {
  const box = new FakeSagemcom();
  const client = await openClient(options(box));
  box.expireSessions();
  const reading = await client.read();
  assert.equal(reading.wan.up, true);
  assert.equal(box.logins.ok, 2);
});

test('nothing at the address, or not a Sagemcom', async () => {
  const box = new FakeSagemcom();
  box.goOffline();
  assert.equal(await kindOf(openClient(options(box))), ERROR_KINDS.UNREACHABLE);
  box.goOnline();
  box.html = true;
  assert.equal(await kindOf(openClient(options(box))), ERROR_KINDS.NOT_SAGEMCOM);
  const notJson = async () => ({ status: 200, headers: {}, body: '<html></html>' });
  assert.equal(
    await kindOf(openClient(options(box, { request: notJson }))),
    ERROR_KINDS.NOT_SAGEMCOM,
  );
});

test('a read-only user cannot reboot: PERMISSION (real reply)', async () => {
  const box = new FakeSagemcom({ users: { admin: { password: 'secret', readonly: true } } });
  const client = await openClient(options(box));
  assert.equal(await kindOf(client.reboot()), ERROR_KINDS.PERMISSION);
  assert.equal(box.reboots, 0);
});

test('real replies: login, auth error, retry error, mixed unknown path', async () => {
  const replies = [];
  const request = async () => ({ status: 200, headers: {}, body: JSON.stringify(replies.shift()) });
  const session = new JsonReqSession({
    baseUrl: `http://${HOST}`,
    username: 'admin',
    password: 'secret',
    method: 'md5',
    request,
  });
  replies.push(fixture('fast5670-login-success'));
  await session.login();
  assert.equal(session.sessionId, 1836624696);
  assert.equal(session.serverNonce, '4152204859');

  replies.push(fixture('reply-mixed-errors'));
  assert.deepEqual(
    await session.getValues({
      mac: 'Device/DeviceInfo/MACAddress',
      model: 'Device/DeviceInfo/ModelNumber',
    }),
    { mac: 'AA:BB:CC:DD:EE:FF', model: undefined },
  );

  replies.push(fixture('login-auth-error'));
  assert.equal(await kindOf(session.login()), ERROR_KINDS.AUTH);
  replies.push(fixture('login-retry-error'));
  assert.equal(await kindOf(session.login()), ERROR_KINDS.LOCKED);
});

test('the client never sends the password, only hashes', async () => {
  const bodies = [];
  const box = new FakeSagemcom({ users: { admin: { password: 'pw-très-secret' } } });
  const network = createNetwork({ [HOST]: box });
  const client = new SagemcomClient(
    options(box, {
      password: 'pw-très-secret',
      request: (url, opts) => {
        bodies.push(opts.body);
        return network.request(url, opts);
      },
    }),
  );
  await client.open();
  await client.read();
  assert.ok(bodies.length >= 2);
  for (const body of bodies) {
    assert.ok(!decodeURIComponent(body).includes('pw-très-secret'));
  }
});
