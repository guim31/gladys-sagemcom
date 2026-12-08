// -----------------------------------------------------------------------------
// Conformity with the Gladys core, on every device discovered from realistic
// fixtures (test/fixtures/sagemcom/): a F@st 5670 on PPPoE with WAN counters
// (SHA-512), a F@st 3896 on cable without counters (MD5), a firmware without
// the whole Device/DeviceInfo node, a firmware without host table, in every
// feature-name language, after the devices are added and read twice (rates
// included).
//
// The table (test/fixtures/gladys-feature-table.json) is extracted from the
// core code: a category/type couple missing there shows as "undefined" or
// without icon in Gladys, a poll frequency outside its list is a 400 on
// discovery, a feature without min/max is a 422 on "Add to Gladys".
// Do not loosen this test to make it pass: fix the integration.
// (Adapted from guim31/gladys-wled and guim31/gladys-keenetic.)
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { FakeSagemcom, baseConfig, createAll, createWorld, later, users } from './helpers/world.js';

const table = JSON.parse(
  await readFile(new URL('./fixtures/gladys-feature-table.json', import.meta.url), 'utf8'),
);

const ALL = [
  'uptime',
  'firmware_version',
  'internet',
  'wan_download',
  'wan_upload',
  'connected_devices',
];

const scenarios = [
  {
    label: 'F@st 5670, PPPoE, SHA-512',
    fixture: 'fast5670-pppoe',
    config: baseConfig(),
    features: ALL,
  },
  {
    label: 'F@st 3896, cable, MD5, French names',
    fixture: 'fast3896-cable',
    options: { method: 'md5' },
    config: baseConfig({ language: 'fr' }),
    features: ['uptime', 'firmware_version', 'internet', 'connected_devices'],
  },
  {
    label: 'German names, no Device/DeviceInfo node',
    fixture: 'fast5670-pppoe',
    prepare: (box) => {
      const lookup = box.lookup.bind(box);
      box.lookup = (xpath) => (xpath === 'Device/DeviceInfo' ? undefined : lookup(xpath));
    },
    config: baseConfig({ language: 'de' }),
    features: ALL,
  },
  {
    label: 'Spanish names, host table not readable',
    fixture: 'fast3896-cable',
    prepare: (box) => {
      delete box.tree.Device.Hosts;
    },
    config: baseConfig({ language: 'es', encryption: 'sha512' }),
    features: ['uptime', 'firmware_version', 'internet'],
  },
];

for (const scenario of scenarios) {
  test(`every discovered device follows the Gladys rules (${scenario.label})`, async () => {
    const box = new FakeSagemcom({
      fixture: scenario.fixture,
      users: users(),
      ...scenario.options,
    });
    scenario.prepare?.(box);
    const w = await createWorld({ device: box, config: scenario.config });
    try {
      await createAll(w);
      box.traffic(5_000_000, 500_000);
      await later(w, 1);
      const devices = w.fake.discoveredDevices;
      assert.ok(devices.length >= (scenario.features.includes('connected_devices') ? 3 : 1));
      const deviceIds = new Set();
      const allFeatureIds = new Set();

      for (const device of devices) {
        const where = device.name;
        assert.ok(!deviceIds.has(device.external_id), `${where}: duplicate device external_id`);
        deviceIds.add(device.external_id);
        assert.ok(device.name.length > 0 && device.name.length <= 60, `${where}: name`);

        // should_poll: true if and only if poll_frequency is provided, in ms.
        if (device.poll_frequency === undefined) {
          assert.notEqual(device.should_poll, true, `${where}: should_poll without poll_frequency`);
        } else {
          assert.equal(device.should_poll, true, `${where}: poll_frequency without should_poll`);
          assert.ok(
            table.poll_frequencies_ms.includes(device.poll_frequency),
            `${where}: poll_frequency ${device.poll_frequency} is not one of ${table.poll_frequencies_ms}`,
          );
        }

        assert.ok(device.features.length > 0, `${where}: no feature`);
        const names = new Set();
        for (const feature of device.features) {
          const at = `${where} / ${feature.name}`;
          const pair = table.pairs[`${feature.category}/${feature.type}`];
          assert.ok(
            pair,
            `${at}: ${feature.category}/${feature.type} is not a couple Gladys knows`,
          );
          assert.ok(
            pair.label_en && pair.label_fr && pair.icon,
            `${at}: couple without label or icon`,
          );

          assert.equal(typeof feature.min, 'number', `${at}: min must be a number`);
          assert.equal(typeof feature.max, 'number', `${at}: max must be a number`);
          assert.ok(
            Number.isFinite(feature.min) && Number.isFinite(feature.max),
            `${at}: finite min/max`,
          );
          assert.ok(feature.min <= feature.max, `${at}: min > max`);
          assert.equal(typeof feature.read_only, 'boolean', `${at}: read_only must be a boolean`);
          assert.equal(
            typeof feature.has_feedback,
            'boolean',
            `${at}: has_feedback must be a boolean`,
          );
          assert.equal(feature.read_only, true, `${at}: nothing is a controllable feature`);
          if (feature.unit !== undefined) {
            assert.ok(table.units.includes(feature.unit), `${at}: unknown unit ${feature.unit}`);
          }

          assert.ok(!allFeatureIds.has(feature.external_id), `${at}: duplicate external_id`);
          allFeatureIds.add(feature.external_id);
          assert.ok(!names.has(feature.name), `${at}: duplicate feature name on the device`);
          names.add(feature.name);
          assert.ok(feature.name.length <= 60, `${at}: name too long`);

          // The value read from the fixtures fits the declared bounds.
          const value = w.fake.lastState(feature.external_id);
          if (value === undefined) {
            continue;
          }
          if (feature.category === 'text') {
            assert.equal(typeof value, 'string', `${at}: a text feature receives { text }`);
            assert.ok(value.length > 0, `${at}: empty text`);
            continue;
          }
          assert.equal(typeof value, 'number', `${at}: ${value} is not a number`);
          assert.ok(value >= feature.min && value <= feature.max, `${at}: ${value} out of bounds`);
          if (feature.type === 'integer' || feature.type === 'binary') {
            assert.ok(Number.isInteger(value), `${at}: ${value} is not an integer`);
          }
        }
      }
      // Every box feature has received a value.
      const boxDevice = devices[0];
      assert.deepEqual(
        boxDevice.features.map((f) => f.external_id.split(':').pop()),
        scenario.features,
      );
      const missing = boxDevice.features.filter(
        (f) => w.fake.lastState(f.external_id) === undefined,
      );
      assert.deepEqual(
        missing.map((f) => f.name),
        [],
      );
    } finally {
      await w.app.stop();
    }
  });
}
