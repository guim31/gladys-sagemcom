// -----------------------------------------------------------------------------
// The hub against the fake box: discovery, states, presence, the scene events,
// the reboot and the failures of the box.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FakeSagemcom,
  PASSWORD,
  baseConfig,
  createAll,
  createWorld,
  ids,
  later,
  users,
} from './helpers/world.js';

const CAMILLE = '00:00:5e:00:53:20';
const NAS = '00:00:5e:00:53:21';
const IPAD = '00:00:5e:00:53:22';

async function world(t, options = {}) {
  const w = await createWorld(options);
  t.after(() => w.app.stop());
  return w;
}

const events = (w, key) => w.fake.sceneEvents.filter((event) => event.key === key);
const boxFeature = (w, key) => ids(w.gladys).box().feature(key);
const presenceOf = (w, mac) => w.fake.lastState(ids(w.gladys).client(mac).feature('presence'));

test('discovery: the box, then the network devices, named ones first', async (t) => {
  const w = await world(t);
  const [box, ...clients] = w.fake.discoveredDevices;
  assert.equal(box.name, 'Sagemcom F@st 5670');
  assert.equal(box.model, 'Fast5670');
  assert.equal(box.external_id, ids(w.gladys).box().device);
  assert.equal(box.should_poll, false);
  assert.deepEqual(
    clients.map((device) => device.name),
    ['Camille', 'NAS', 'ESP-1A2B3C', 'iPad', 'Device 00:00:5e:00:53:23'],
  );
  assert.deepEqual(clients[0].params, [
    { name: 'MAC_ADDRESS', value: CAMILLE },
    { name: 'IP_ADDRESS', value: '198.51.100.20' },
  ]);
  assert.deepEqual(w.fake.connectionStatus, { connected: true });
  assert.equal(w.fake.transports.at(-1).transport, 'local');
});

test('states: uptime, firmware, Internet, devices online, then rates', async (t) => {
  const w = await world(t);
  await createAll(w);
  assert.equal(w.fake.lastState(boxFeature(w, 'uptime')), 959);
  assert.equal(w.fake.lastState(boxFeature(w, 'firmware_version')), 'SGFc10000032');
  assert.equal(w.fake.lastState(boxFeature(w, 'internet')), 1);
  assert.equal(w.fake.lastState(boxFeature(w, 'connected_devices')), 4);
  assert.equal(w.fake.lastState(boxFeature(w, 'wan_download')), undefined, 'two readings needed');
  w.box.traffic(75_000_000, 7_500_000);
  await later(w, 1);
  assert.equal(w.fake.lastState(boxFeature(w, 'wan_download')), 10);
  assert.equal(w.fake.lastState(boxFeature(w, 'wan_upload')), 1);
  // A counter that goes back (a reboot) gives no rate, never a negative one.
  const data = w.box.tree.Device.IP.Interfaces[1];
  data.Stats.BytesReceived = '1000';
  await later(w, 1);
  assert.equal(w.fake.lastState(boxFeature(w, 'wan_download')), 10);
});

test('only changes are published, and a heartbeat', async (t) => {
  const w = await world(t);
  await createAll(w);
  const before = w.fake.states.length;
  await later(w, 1);
  await later(w, 1);
  const published = w.fake.states.slice(before).map((s) => s.device_feature_external_id);
  assert.ok(!published.includes(boxFeature(w, 'firmware_version')), 'firmware unchanged');
  await later(w, 6 * 60);
  assert.ok(
    w.fake.states
      .slice(before)
      .some((s) => s.device_feature_external_id === boxFeature(w, 'firmware_version')),
    'heartbeat after 6 h',
  );
});

test('presence: departure delay, arrival and departure events', async (t) => {
  const w = await world(t, { config: baseConfig({ away_delay: 5 }) });
  await createAll(w);
  assert.equal(presenceOf(w, CAMILLE), 1);
  assert.equal(presenceOf(w, IPAD), undefined, 'unknown until the delay is over');
  w.box.setActive(CAMILLE, false);
  await later(w, 2);
  assert.equal(presenceOf(w, CAMILLE), 1, 'still within the delay');
  await later(w, 4);
  assert.equal(presenceOf(w, CAMILLE), 0);
  assert.equal(presenceOf(w, IPAD), 0);
  assert.deepEqual(events(w, 'device_left'), [
    {
      key: 'device_left',
      data: {
        device: ids(w.gladys).client(CAMILLE).device,
        name: 'Camille',
        mac: CAMILLE,
        ip: '198.51.100.20',
      },
    },
  ]);
  w.box.setActive(CAMILLE, true);
  await later(w, 1);
  assert.equal(presenceOf(w, CAMILLE), 1);
  assert.equal(events(w, 'device_arrived').length, 1);
  assert.equal(events(w, 'device_arrived')[0].data.name, 'Camille');
});

test('the name given in Gladys is the one of the events', async (t) => {
  const w = await world(t, { config: baseConfig({ away_delay: 0 }) });
  await createAll(w);
  const device = w.gladys.devices.find((d) => d.external_id === ids(w.gladys).client(NAS).device);
  await w.fake.deviceUpdated({ ...device, name: 'Synology' });
  w.box.setActive(NAS, false);
  await later(w, 1);
  assert.equal(events(w, 'device_left')[0].data.name, 'Synology');
});

test('an outage of the box sends nobody away, and marks the box unreachable', async (t) => {
  const w = await world(t, { config: baseConfig({ away_delay: 1 }) });
  await createAll(w);
  w.box.goOffline();
  await later(w, 10);
  await later(w, 10);
  assert.equal(presenceOf(w, CAMILLE), 1);
  assert.equal(events(w, 'device_left').length, 0);
  assert.equal(w.fake.transports.at(-1).transport, 'unreachable');
  assert.equal(w.fake.connectionStatus.connected, false);
  assert.match(w.fake.connectionStatus.message.fr, /ne répond pas/);
  w.box.goOnline();
  await later(w, 1);
  assert.deepEqual(w.fake.connectionStatus, { connected: true });
});

test('Internet down and back: states and events with the outage length', async (t) => {
  const w = await world(t);
  await createAll(w);
  w.box.setWan(false);
  await later(w, 1);
  assert.equal(w.fake.lastState(boxFeature(w, 'internet')), 0);
  assert.deepEqual(events(w, 'internet_down').at(-1).data, { link: 'PPP_DATA' });
  await later(w, 10);
  w.box.setWan(true);
  await later(w, 1);
  assert.equal(w.fake.lastState(boxFeature(w, 'internet')), 1);
  assert.deepEqual(events(w, 'internet_up').at(-1).data, { link: 'PPP_DATA', down_minutes: 11 });
  assert.equal(events(w, 'internet_down').length, 1);
});

test('no event on the first reading, even with Internet down', async (t) => {
  const box = new FakeSagemcom({ users: users() });
  box.setWan(false);
  const w = await world(t, { device: box });
  assert.equal(w.fake.sceneEvents.length, 0);
});

test('a refused password: one login, then a wait before the next', async (t) => {
  const w = await world(t, { config: baseConfig({ password: 'wrong', encryption: 'sha512' }) });
  assert.equal(w.box.logins.failed, 1);
  assert.match(w.fake.connectionStatus.message.en, /refused/);
  await later(w, 30);
  assert.equal(w.box.logins.failed, 1, 'no new try within an hour');
  await later(w, 31);
  assert.equal(w.box.logins.failed, 2);
});

test('the user changes the configuration: a new session at once', async (t) => {
  const w = await world(t, { config: baseConfig({ password: 'wrong', encryption: 'sha512' }) });
  await w.fake.configUpdated(baseConfig({ password: PASSWORD }));
  assert.deepEqual(w.fake.connectionStatus, { connected: true });
});

test('onDeviceCreated publishes the states again and refreshes the widgets', async (t) => {
  const w = await world(t);
  const [box] = w.fake.discoveredDevices;
  const refreshes = w.fake.widgetRefreshes.length;
  await w.fake.deviceCreated(box);
  assert.equal(w.fake.lastState(boxFeature(w, 'internet')), 1);
  assert.ok(w.fake.widgetRefreshes.length > refreshes);
});

test('reboot: refused unless allowed, in red with the reason', async (t) => {
  const w = await world(t);
  const ack = await w.fake.sceneAction('reboot_box', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Autoriser le redémarrage/);
  assert.equal(w.box.reboots, 0);
});

test('reboot: allowed, the box restarts and the next reading logs in again', async (t) => {
  const w = await world(t, { config: baseConfig({ allow_reboot: true }) });
  const ack = await w.fake.sceneAction('reboot_box', {});
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  assert.equal(w.box.reboots, 1);
  await later(w, 3);
  assert.deepEqual(w.fake.connectionStatus, { connected: true });
});

test('reboot: a box that hangs up while restarting is a success', async (t) => {
  const w = await world(t, { config: baseConfig({ allow_reboot: true }) });
  w.box.hangUpOnReboot = true;
  const ack = await w.fake.sceneAction('reboot_box', {});
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  assert.equal(w.box.reboots, 1);
});

test('reboot: a user without the right, or a box offline, is a failure', async (t) => {
  const box = new FakeSagemcom({ users: users(PASSWORD, { readonly: true }) });
  const w = await world(t, { device: box, config: baseConfig({ allow_reboot: true }) });
  let ack = await w.fake.sceneAction('reboot_box', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /droit/);
  box.goOffline();
  await later(w, 1);
  ack = await w.fake.sceneAction('reboot_box', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.en, /does not answer/);
});

test('test the connection: a report in green, a failure in red', async (t) => {
  const w = await world(t);
  let ack = await w.fake.action('test_connection', {});
  assert.equal(ack.success, true);
  assert.match(ack.data.message.fr, /Connecté à Sagemcom F@st 5670/);
  w.box.goOffline();
  ack = await w.fake.action('test_connection', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /ne répond pas/);
});

test('no configuration yet: a clear status, no request', async (t) => {
  const w = await world(t, { config: {} });
  assert.equal(w.fake.connectionStatus.connected, false);
  assert.match(w.fake.connectionStatus.message.en, /Enter the address/);
  assert.equal(w.box.calls.length, 0);
});

test('another box at the same address: a new device, never the old id', async (t) => {
  const w = await world(t);
  w.box.tree.Device.DeviceInfo.MACAddress = '00:00:5E:00:53:0F';
  w.box.expireSessions();
  await w.fake.action('test_connection', {});
  assert.ok(
    w.fake.discoveredDevices.some(
      (d) => d.external_id === ids(w.gladys).box('00-00-5e-00-53-0f').device,
    ),
  );
});

test('the integration logs out of the box when it stops', async () => {
  const w = await createWorld();
  assert.equal(w.box.sessions.size, 1);
  await w.app.stop();
  assert.equal(w.box.sessions.size, 0);
});

test('reboot: a refused connection is a failure, never a reboot shown in green', async (t) => {
  const w = await world(t, { config: baseConfig({ allow_reboot: true }) });
  w.box.goOffline(); // the session is still open in the hub
  const ack = await w.fake.sceneAction('reboot_box', {});
  assert.equal(ack.success, false);
  assert.equal(w.box.reboots, 0);
});

test('reboot: a session the box forgot is opened again, the reboot sent once', async (t) => {
  const w = await world(t, { config: baseConfig({ allow_reboot: true }) });
  w.box.expireSessions();
  const ack = await w.fake.sceneAction('reboot_box', {});
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  assert.equal(w.box.reboots, 1);
});

test('after a restart of the box, a filling host table sends nobody away', async (t) => {
  const w = await world(t, { config: baseConfig({ allow_reboot: true, away_delay: 5 }) });
  await createAll(w);
  await w.fake.sceneAction('reboot_box', {});
  w.box.goOffline();
  await later(w, 3);
  await later(w, 3);
  w.box.goOnline();
  w.box.setUptime(60);
  const hosts = w.box.tree.Device.Hosts.Hosts;
  const active = hosts.map((host) => host.Active);
  for (const host of hosts) {
    host.Active = false;
  }
  await later(w, 1);
  hosts.forEach((host, index) => {
    host.Active = active[index];
  });
  await later(w, 1);
  assert.equal(events(w, 'device_left').length, 0);
  assert.equal(events(w, 'device_arrived').length, 0);
  assert.equal(presenceOf(w, CAMILLE), 1);
});

test('a request refused inside an open session logs in again at once', async (t) => {
  const w = await world(t);
  await createAll(w);
  for (const session of w.box.sessions.values()) {
    session.nonce = 'changed';
  }
  await later(w, 1);
  assert.deepEqual(w.fake.connectionStatus, { connected: true });
  assert.equal(w.hub.retryAfter, 0);
});

test('auto keeps the hash method it found: one failed login, not one per outage', async (t) => {
  const w = await world(t); // a SHA-512 box: MD5 is refused once
  assert.equal(w.box.logins.failed, 1);
  for (let i = 0; i < 4; i += 1) {
    w.box.goOffline();
    await later(w, 1);
    w.box.goOnline();
    await later(w, 1);
  }
  await w.fake.action('test_connection', {});
  assert.equal(w.box.logins.failed, 1);
});

test('adding a device does not swallow the departure of another', async (t) => {
  const w = await world(t, { config: baseConfig({ away_delay: 2 }) });
  await createAll(w, (device) => !device.external_id.endsWith('00:00:5e:00:53:21'));
  w.box.setActive(CAMILLE, false);
  await later(w, 1);
  w.clock.advance(5 * 60_000);
  const nas = w.fake.discoveredDevices.find((d) => d.external_id.endsWith(NAS));
  await w.fake.deviceCreated(nas);
  await w.hub.pollAll();
  assert.equal(events(w, 'device_left').length, 1);
  assert.equal(events(w, 'device_left')[0].data.mac, CAMILLE);
});

test('saving the same configuration after a refused password tries at once', async (t) => {
  const config = baseConfig({ password: 'wrong', encryption: 'sha512' });
  const w = await world(t, { config });
  assert.equal(w.box.logins.failed, 1);
  await w.fake.configUpdated(config);
  assert.equal(w.box.logins.failed, 2);
});
