// -----------------------------------------------------------------------------
// The TR-181 parsers (src/sagemcom/model.js) on the real replies of
// test/fixtures/sagemcom/ (python-sagemcom-api, sagemcom_fast_exporter) and on
// the variants of the firmwares.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boxName } from '../src/devices.js';
import { unwrap } from '../src/sagemcom/jsonreq.js';
import {
  connectionOf,
  counter,
  normalizeMac,
  parseDeviceInfo,
  parseHosts,
  parseWan,
} from '../src/sagemcom/model.js';
import { fixture } from './helpers/fakeSagemcom.js';

const valueOf = (reply, index = 0) => {
  const callback = reply.reply.actions[index].callbacks[0];
  return unwrap(callback.xpath, callback.parameters.value);
};

test('Device/DeviceInfo of a F@st 5670 (real reply)', () => {
  const info = parseDeviceInfo(valueOf(fixture('reply-device-info')));
  assert.deepEqual(info, {
    mac: 'aa:bb:cc:dd:ee:ff',
    model: 'Fast5670',
    firmware: 'SGFc',
    serial: null,
    uptimeSeconds: 3455043,
  });
  assert.equal(boxName(info), 'Sagemcom F@st 5670');
  assert.equal(boxName({ model: 'FAST3896' }), 'Sagemcom F@st 3896');
  assert.equal(boxName({ model: 'Sagemcom F@st 5866' }), 'Sagemcom F@st 5866');
  assert.equal(boxName({ model: 'F5364' }), 'Sagemcom F5364');
  assert.equal(boxName({}), 'Sagemcom F@st');
});

test('Device/Hosts/Hosts (real reply): MAC, names, activity', () => {
  const hosts = parseHosts(valueOf(fixture('reply-hosts')));
  assert.deepEqual(hosts, [
    { mac: '11:22:33:aa:bb:cc', ip: null, name: 'MyPhone', active: false, connection: 'wired' },
    { mac: '12:34:56:78:90:ab', ip: null, name: 'MyPhone', active: false, connection: 'wired' },
  ]);
  assert.equal(parseHosts(undefined), null);
  // The same MAC twice: the active entry wins.
  assert.deepEqual(
    parseHosts([
      { PhysAddress: '00-00-5E-00-53-30', Active: false, HostName: 'old' },
      { PhysAddress: '00:00:5e:00:53:30', Active: true, IPAddress: '192.0.2.30' },
      { PhysAddress: 'garbage', Active: true },
    ]),
    [{ mac: '00:00:5e:00:53:30', ip: '192.0.2.30', name: 'old', active: true, connection: null }],
  );
});

test('Device/PPP/Interfaces (real reply): up when UP and CONNECTED', () => {
  const ppp = valueOf(fixture('reply-ppp-interfaces'));
  assert.deepEqual(parseWan(ppp, undefined), {
    kind: 'pppoe',
    alias: 'PPP_DATA',
    up: true,
    stats: null,
  });
  ppp[0].ConnectionStatus = 'CONNECTING';
  assert.equal(parseWan(ppp, undefined).up, false);
  ppp[0].Enable = false;
  assert.equal(parseWan(ppp, undefined), null, 'a disabled PPP is no WAN');
});

test('the counters of a PPPoE link come from the IP interface above it', () => {
  const tree = fixture('fast5670-pppoe').Device;
  assert.deepEqual(parseWan(tree.PPP.Interfaces, tree.IP.Interfaces).stats, {
    rxBytes: 300768716543,
    txBytes: 31177312452,
  });
});

test('a box on DHCP or cable: the IP_DATA interface, needing an address', () => {
  const ip = structuredClone(fixture('fast3896-cable').Device.IP.Interfaces);
  assert.deepEqual(parseWan(undefined, ip), {
    kind: 'ip',
    alias: 'IP_DATA',
    up: true,
    stats: null,
  });
  ip[1].IPv4Addresses[0].IPAddress = '';
  assert.equal(parseWan(undefined, ip).up, false);
  assert.equal(parseWan(undefined, [ip[0]]), null, 'the LAN is never the WAN');
});

test('small helpers', () => {
  assert.equal(normalizeMac('00-00-5E-00-53-01'), '00:00:5e:00:53:01');
  assert.equal(normalizeMac('00:00:00:00:00:00'), null);
  assert.equal(counter('300768716543'), 300768716543);
  assert.equal(counter(-1), null);
  assert.equal(counter('1.5'), null);
  assert.equal(connectionOf('WiFi'), 'wifi');
  assert.equal(connectionOf('802.11'), 'wifi');
  assert.equal(connectionOf('Ethernet'), 'wired');
  assert.equal(connectionOf(''), null);
});
