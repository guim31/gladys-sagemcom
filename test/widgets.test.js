// -----------------------------------------------------------------------------
// The dashboard widgets (src/widgets.js): every content passes the SDK
// validator (vocabulary and budget of the core) in every language and state,
// the button exists only when the reboot is allowed and not hidden, and its
// action does what it says.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { shortDuration } from '../src/widgets.js';
import { FakeSagemcom, baseConfig, createAll, createWorld, later, users } from './helpers/world.js';

const LANGS = ['en', 'fr', 'de', 'es'];

async function world(t, options = {}) {
  const w = await createWorld(options);
  t.after(() => w.app.stop());
  return w;
}

async function content(w, key, { settings = {}, language = 'en' } = {}) {
  const ack = await w.fake.widgetGet(key, { settings, language, units: 'metric' });
  assert.equal(ack.success, true, ack.error);
  const result = ack.data.content;
  assert.deepEqual(validateWidgetContent(result), [], `${key} (${language}) is valid`);
  return result;
}

const types = (result) => result.components.map((component) => component.type);

test('box: rates, devices, Internet, uptime, firmware; no button by default', async (t) => {
  const w = await world(t);
  w.box.traffic(75_000_000, 7_500_000);
  await later(w, 1);
  for (const language of LANGS) {
    const result = await content(w, 'box', { language });
    assert.deepEqual(types(result), ['value', 'value', 'value', 'status']);
    assert.equal(result.ttl_seconds, 30);
  }
  const result = await content(w, 'box');
  assert.deepEqual(
    result.components.slice(0, 3).map((c) => c.value),
    ['10.0', '1.0', 4],
  );
  assert.deepEqual(
    result.components[3].items.map((item) => [item.label, item.value]),
    [
      ['Internet', 'Available'],
      ['Uptime', '39 d 23 h'],
      ['Firmware', 'SGFc10000032'],
    ],
  );
});

test('box: the rates can be hidden; none on a box without counters', async (t) => {
  const w = await world(t);
  assert.deepEqual(types(await content(w, 'box', { settings: { show_rates: false } })), [
    'value',
    'status',
  ]);
  const cable = await world(t, {
    device: new FakeSagemcom({ fixture: 'fast3896-cable', users: users() }),
  });
  assert.deepEqual(types(await content(cable, 'box')), ['value', 'status']);
});

test('box: the Reboot button when allowed, hidden by its setting, confirmed', async (t) => {
  const w = await world(t, { config: baseConfig({ allow_reboot: true }) });
  const result = await content(w, 'box', { language: 'fr' });
  const button = result.components.at(-1);
  assert.equal(button.type, 'button');
  assert.equal(button.label, 'Redémarrer');
  assert.deepEqual(button.action, { key: 'reboot', confirm: true });
  assert.ok(
    !types(await content(w, 'box', { settings: { show_reboot: false } })).includes('button'),
  );
  const ack = await w.fake.widgetAction('box', 'reboot', {});
  assert.equal(ack.success, true, JSON.stringify(ack.error));
  assert.match(ack.data.message.fr, /redémarre/);
  assert.equal(w.box.reboots, 1);
});

test('box: the reboot refused in red when not allowed', async (t) => {
  const w = await world(t);
  const ack = await w.fake.widgetAction('box', 'reboot', {});
  assert.equal(ack.success, false);
  assert.match(ack.error.es, /Permitir el reinicio/);
});

test('box: unreachable, waiting, not configured', async (t) => {
  const w = await world(t);
  w.box.goOffline();
  await later(w, 1);
  for (const language of LANGS) {
    const result = await content(w, 'box', { language });
    assert.deepEqual(types(result), ['text', 'status']);
  }
  const empty = await world(t, { config: {} });
  assert.deepEqual(types(await content(empty, 'box')), ['text']);
  assert.deepEqual(types(await content(empty, 'presence')), ['text']);
});

test('presence: present first, with the Gladys names; "present only"', async (t) => {
  const w = await world(t, { config: baseConfig({ away_delay: 0 }) });
  assert.deepEqual(types(await content(w, 'presence')), ['text'], 'nothing followed yet');
  await createAll(w);
  w.box.setActive('00:00:5e:00:53:21', false);
  await later(w, 30);
  for (const language of LANGS) {
    await content(w, 'presence', { language });
  }
  const result = await content(w, 'presence');
  assert.equal(result.components[0].value, 3);
  assert.equal(result.components[0].unit, '/ 5');
  const rows = result.components[1].items.map((item) => [item.label, item.value]);
  assert.deepEqual(rows.slice(0, 3), [
    ['Camille', 'Present'],
    ['Device 00:00:5e:00:53:23', 'Present'],
    ['ESP-1A2B3C', 'Present'],
  ]);
  assert.deepEqual(rows.slice(3), [
    ['iPad', 'Away'],
    ['NAS', 'Away · 30 min'],
  ]);
  const present = await content(w, 'presence', { settings: { show: 'present' } });
  assert.equal(present.components[1].items.length, 3);
});

test('presence: many devices stay within the budget', async (t) => {
  const box = new FakeSagemcom({ users: users() });
  for (let i = 0; i < 15; i += 1) {
    box.setActive(`00:00:5e:00:54:${String(i).padStart(2, '0')}`, true);
  }
  const w = await world(t, { device: box });
  await createAll(w);
  box.goOffline();
  await later(w, 1);
  const result = await content(w, 'presence');
  assert.ok(result.components.filter((c) => c.type === 'text').length <= 2);
  assert.equal(result.components.find((c) => c.type === 'status').items.length, 10);
});

test('short durations in four languages', () => {
  assert.equal(shortDuration(90, 'en'), '1 min');
  assert.equal(shortDuration(3 * 3600, 'fr'), '3 h');
  assert.equal(shortDuration(2 * 86400 + 3600, 'fr'), '2 j 1 h');
  assert.equal(shortDuration(86400, 'de'), '1 T');
});

test('box: the devices and the details can be hidden', async (t) => {
  const w = await world(t);
  const result = await content(w, 'box', {
    settings: { show_rates: false, show_devices: false, show_details: false },
  });
  assert.deepEqual(types(result), ['status']);
  assert.deepEqual(
    result.components[0].items.map((item) => item.label),
    ['Internet'],
  );
});
