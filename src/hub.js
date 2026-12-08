// -----------------------------------------------------------------------------
// The Sagemcom hub: one JSON-req session on the box, read on a timer of the
// container (the interval chosen in the configuration), its states published
// to Gladys when they change, its scene events fired on transitions, and the
// reboot of the scene action and of the widget.
//
// Gladys never polls these devices (should_poll: false): Gladys 5.2 does not
// reliably poll external devices (GladysAssistant/Gladys#3198), and the scene
// events must fire even for a box whose device was not added.
// (Adapted from guim31/gladys-keenetic.)
// -----------------------------------------------------------------------------

import { DEVICE_TRANSPORTS, createLogger } from '@gladysassistant/integration-sdk';
import {
  DEVICE_TYPES,
  FEATURE_KEYS,
  boxIds,
  boxName,
  buildBoxDevice,
  buildClientDevice,
  clientIds,
  paramOf,
  parseDeviceId,
  slugify,
} from './devices.js';
import { PresenceTracker } from './presence.js';
import { openClient } from './sagemcom/client.js';
import { ERROR_KINDS, SagemcomError } from './sagemcom/errors.js';
import { normalizeMac } from './sagemcom/model.js';
import { ACTION_TEXT, ActionFailure, CONNECTION_TEXT, REPORT_TEXT, errorMessage } from './texts.js';

const logger = createLogger({ name: 'sagemcom-hub' });

export const WIDGET_KEYS = Object.freeze({
  BOX: 'box',
  PRESENCE: 'presence',
});

// Scene trigger keys (manifest `scene_triggers`): permanent once published.
export const TRIGGERS = Object.freeze({
  ARRIVED: 'device_arrived',
  LEFT: 'device_left',
  INTERNET_DOWN: 'internet_down',
  INTERNET_UP: 'internet_up',
});

export const HUB_TIMINGS = {
  // The discovery list follows the devices seen, at most this often.
  discoveryMs: 5 * 60_000,
  // A refused password is tried again this late, not at every reading: each
  // try is one or two failed logins in the box (MD5, then SHA-512), and too
  // many lock it. A new configuration or "Test the connection" tries at once.
  authRetryMs: 60 * 60_000,
  // A locked box or a box without a free session slot: tried again this late.
  busyRetryMs: 10 * 60_000,
  // A present device is published again this often: the "Check presence"
  // scene action of Gladys reads the date of the last value received.
  presentRefreshMs: 2 * 60_000,
  // Any other unchanged value is published again this often, so Gladys never
  // shows it as "no recent value".
  heartbeatMs: 6 * 60 * 60_000,
  // A device not listed by the box this long leaves the discovery list.
  clientMemoryMs: 7 * 24 * 60 * 60_000,
  // A reboot answers before restarting, or hangs up: never wait long.
  commandTimeoutMs: 15_000,
};

const MAX_STATES_PER_REQUEST = 100;

// Socket errors of a request already sent: the box cut it while restarting.
const HANG_UP_CODES = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ETIMEDOUT']);
const MAX_DISCOVERED_CLIENTS = 250;

const sessionSignature = (config) =>
  JSON.stringify([
    config.host,
    config.port,
    config.secure,
    config.username,
    config.password,
    config.encryption,
  ]);

const round = (value, digits) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

export class SagemcomHub {
  /**
   * @param {object} options
   * @param {object} options.gladys GladysIntegration (or the SDK's fake Gladys)
   * @param {object} [options.seams] { request, timeoutMs } network seams (tests)
   * @param {boolean} [options.timers] periodic timer (off in tests)
   * @param {object} [options.timings] HUB_TIMINGS overrides
   * @param {() => number} [options.now]
   */
  constructor({ gladys, seams = {}, timers = true, timings, now }) {
    this.gladys = gladys;
    this.seams = seams;
    this.timersEnabled = timers;
    this.timings = { ...HUB_TIMINGS, ...timings };
    this.now = now ?? (() => Date.now());
    this.config = null;
    this.client = null;
    this.signature = null;
    this.box = null;
    /** The hash method that worked for the current credentials. */
    this.method = null;
    this.resumePending = false;
    this.resetReading();
    /** Last value published per feature external id: { key, at }. */
    this.published = new Map();
    this.transports = new Map();
    this.connection = null;
    this.discoveryKey = null;
    this.discoveryAt = 0;
    this.pollTimer = null;
    this.polling = null;
    this.stopped = false;
    /** Problems already logged, by key: repeats go to debug. */
    this.warned = new Set();
  }

  /** Forget what was read from the box (a new box, new credentials). */
  resetReading() {
    this.snapshot = {
      reachable: null,
      error: null,
      uptimeSeconds: null,
      wan: null,
      hosts: null,
    };
    this.counters = null;
    this.internetDownSince = null;
    this.clients = new Map();
    this.seen = new Set();
    this.retryAfter = 0;
    this.presence = new PresenceTracker({
      awayDelayMs: this.config?.awayDelayMs ?? 0,
      now: () => this.now(),
    });
  }

  // --- Logs ------------------------------------------------------------------
  // Info keeps the lifecycle only (box connected, lost, back, Internet down
  // and back, the reboot). A problem that repeats every reading is logged once,
  // then at debug until it clears. LOG_LEVEL=debug shows everything. Never a
  // password, its hash, the auth key nor the nonces.

  problem(key, message, level = 'warn') {
    if (this.warned.has(key)) {
      logger.debug(message);
      return;
    }
    this.warned.add(key);
    logger[level](message);
  }

  resolved(key, message) {
    if (this.warned.delete(key) && message) {
      logger.info(message);
    }
  }

  // --- Lifecycle -------------------------------------------------------------

  start(config) {
    return this.reconfigure(config);
  }

  /** Gladys reconnected (it restarted): send everything again. */
  async resync(config) {
    this.published.clear();
    this.transports.clear();
    this.connection = null;
    this.discoveryKey = null;
    await this.reconfigure(config);
  }

  async reconfigure(config) {
    const previous = this.config;
    this.config = config;
    const signature = sessionSignature(config);
    if (signature !== this.signature) {
      this.signature = signature;
      await this.polling?.catch(() => {});
      await this.closeSession();
      if (previous?.host !== config.host) {
        this.box = null;
      }
      this.resetReading();
      this.warned.clear();
      // The hash method found by "auto" belongs to these credentials.
      this.method = null;
    }
    // Saving the configuration tries at once, even after a refused password.
    this.retryAfter = 0;
    this.presence.awayDelayMs = config.awayDelayMs;
    // The names may have changed.
    this.discoveryKey = null;
    await this.pollAll();
    this.schedulePoll();
  }

  async closeSession() {
    const client = this.client;
    this.client = null;
    if (client) {
      await client.close().catch(() => {});
    }
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.pollTimer);
    await this.polling?.catch(() => {});
    // Frees the session slot of the box.
    await this.closeSession();
  }

  ready() {
    return Boolean(this.config?.host && this.config.username);
  }

  schedulePoll() {
    clearTimeout(this.pollTimer);
    if (!this.timersEnabled || this.stopped || !this.ready()) {
      return;
    }
    this.pollTimer = setTimeout(async () => {
      try {
        await this.pollAll();
        this.resolved('poll');
      } catch (err) {
        this.problem('poll', `Reading failed: ${err.message}`, 'error');
      }
      this.schedulePoll();
    }, this.config.pollIntervalMs);
  }

  // --- Reading the box ---------------------------------------------------------

  /** One reading; concurrent calls share it. */
  pollAll() {
    this.polling ??= this.poll().finally(() => {
      this.polling = null;
    });
    return this.polling;
  }

  /** Gladys asks for a refresh (onPoll): a reading covers every device. */
  async pollDevice() {
    if (!this.timersEnabled || !this.pollTimer) {
      await this.pollAll();
    }
  }

  async poll() {
    if (!this.ready()) {
      await this.publishConnectionStatus();
      return;
    }
    if (this.now() < this.retryAfter) {
      return;
    }
    let reading;
    try {
      if (!this.client) {
        await this.connect();
      }
      reading = await this.client.read();
      reading.at = this.now();
    } catch (err) {
      if (!(err instanceof SagemcomError)) {
        throw err;
      }
      await this.applyFailure(err);
      return;
    }
    await this.applyReading(reading);
  }

  async connect() {
    const client = await openClient({
      host: this.config.host,
      port: this.config.port,
      secure: this.config.secure,
      username: this.config.username,
      password: this.config.password,
      // The method "auto" found once is kept: each wrong try is a failed login.
      encryption: this.method ?? this.config.encryption,
      request: this.seams.request,
      timeoutMs: this.seams.timeoutMs,
    });
    this.client = client;
    this.method = client.method;
    try {
      await this.readIdentity();
    } catch (err) {
      await this.closeSession();
      throw err;
    }
  }

  /** What identifies the box, read once per session. */
  async readIdentity() {
    const identity = await this.client.identity();
    const boxId = identity.mac
      ? slugify(identity.mac)
      : identity.serial
        ? `sn-${slugify(identity.serial)}`
        : `host-${slugify(this.config.host)}`;
    const same = this.box?.id === boxId;
    if (this.box && !same) {
      // Another box at the same address: start over.
      this.resetReading();
    }
    this.box = {
      id: boxId,
      host: this.config.host,
      model: identity.model,
      firmware: identity.firmware ?? (same ? this.box.firmware : null),
      hasWan: same ? this.box.hasWan : false,
      hasRates: same ? this.box.hasRates : false,
      hasHosts: same ? this.box.hasHosts : false,
    };
  }

  label() {
    return this.box ? `Box ${boxName(this.box)}` : 'Box';
  }

  async applyFailure(err) {
    const wasError = this.snapshot.error?.kind;
    const wasReachable = this.snapshot.reachable;
    this.snapshot.error = { kind: err.kind, message: err.message };
    this.snapshot.reachable = false;
    // One warning when the problem starts (or changes), not one per reading.
    if (wasError !== err.kind) {
      logger.warn(`${this.label()}: ${err.message}`);
    } else {
      logger.debug(`${this.label()}: ${err.message} (again)`);
    }
    // A new login is useless for a while after these.
    if (err.kind === ERROR_KINDS.AUTH) {
      this.retryAfter = this.now() + this.timings.authRetryMs;
    } else if (err.kind === ERROR_KINDS.LOCKED || err.kind === ERROR_KINDS.SESSIONS) {
      this.retryAfter = this.now() + this.timings.busyRetryMs;
    }
    // A new session next time (the box may have restarted).
    await this.closeSession();
    // The rates restart from the next two readings.
    this.counters = null;
    await this.publishTransports();
    await this.publishConnectionStatus();
    if (wasReachable !== false) {
      this.refreshWidgets();
    }
  }

  async applyReading(reading) {
    const now = reading.at;
    if (this.snapshot.error) {
      logger.info(`${this.label()}: connection restored`);
    } else if (this.snapshot.reachable !== true) {
      logger.info(
        `${this.label()}: connected (firmware ${this.box.firmware ?? '?'}, ${this.client.method})`,
      );
    }
    // Back after an outage or a restart of the box: its host table is filling
    // up again, so the departure delay counts from now, not from before.
    const previousUptime = this.snapshot.uptimeSeconds;
    const resumed =
      Boolean(this.snapshot.error) ||
      this.resumePending ||
      (previousUptime !== null &&
        reading.uptimeSeconds !== null &&
        reading.uptimeSeconds < previousUptime);
    if (resumed) {
      this.presence.resume();
    }
    this.resumePending = false;
    this.snapshot.error = null;
    this.snapshot.reachable = true;
    this.retryAfter = 0;
    this.snapshot.uptimeSeconds = reading.uptimeSeconds;

    const widgetsChanged = new Set();
    await this.applyWan(reading, widgetsChanged);

    if (reading.hosts) {
      this.box.hasHosts = true;
      this.seen = new Set(reading.hosts.filter((host) => host.active).map((host) => host.mac));
      for (const host of reading.hosts) {
        const known = this.clients.get(host.mac);
        this.clients.set(host.mac, {
          mac: host.mac,
          ip: host.ip ?? known?.ip ?? null,
          name: host.name ?? known?.name ?? null,
          connection: host.connection ?? known?.connection ?? null,
          lastSeenAt: host.active ? now : (known?.lastSeenAt ?? null),
          listedAt: now,
        });
      }
      for (const [mac, client] of this.clients) {
        if (now - (client.listedAt ?? 0) > this.timings.clientMemoryMs) {
          this.clients.delete(mac);
        }
      }
      this.snapshot.hosts = { online: this.seen.size, total: reading.hosts.length };
      const changes = this.presence.update(this.followedClients(), this.seen);
      if (changes.length > 0) {
        widgetsChanged.add(WIDGET_KEYS.PRESENCE);
      }
      await this.firePresence(changes);
    } else {
      this.snapshot.hosts = null;
    }

    await this.publishDevices();
    await this.publishStates();
    await this.publishTransports();
    await this.publishConnectionStatus();
    for (const key of widgetsChanged) {
      this.gladys.requestWidgetRefresh(key);
    }
  }

  /** Internet (the WAN link) and its rates. */
  async applyWan(reading, widgetsChanged) {
    const now = reading.at;
    const { wan } = reading;
    const before = this.snapshot.wan;
    if (!wan) {
      this.snapshot.wan = null;
      this.counters = null;
      return;
    }
    this.box.hasWan = true;
    let download = null;
    let upload = null;
    const previous = this.counters;
    if (wan.stats) {
      this.box.hasRates = true;
      if (previous && now - previous.at < 1000) {
        // A reading right after another (a connection test): the rates of the
        // previous interval stand, the counters keep their reference.
        download = before?.download ?? null;
        upload = before?.upload ?? null;
      } else {
        if (previous && previous.alias === wan.alias) {
          const seconds = (now - previous.at) / 1000;
          const rx = wan.stats.rxBytes - previous.rx;
          const tx = wan.stats.txBytes - previous.tx;
          // A counter that went back (reboot, new PPPoE session) gives no rate this time.
          download = rx >= 0 ? round((rx * 8) / seconds / 1e6, 2) : null;
          upload = tx >= 0 ? round((tx * 8) / seconds / 1e6, 2) : null;
        }
        this.counters = {
          alias: wan.alias,
          rx: wan.stats.rxBytes,
          tx: wan.stats.txBytes,
          at: now,
        };
      }
    } else {
      this.counters = null;
    }
    this.snapshot.wan = { kind: wan.kind, alias: wan.alias, up: wan.up, download, upload };

    if (!before) {
      if (!wan.up) {
        this.internetDownSince = now;
      }
      return;
    }
    // Transitions: one event each, never on the first reading.
    if (before.up && !wan.up) {
      this.internetDownSince = now;
      logger.info(`${this.label()}: Internet is down`);
      widgetsChanged.add(WIDGET_KEYS.BOX);
      await this.fire(TRIGGERS.INTERNET_DOWN, { link: wan.alias });
    } else if (!before.up && wan.up) {
      const since = this.internetDownSince ?? now;
      this.internetDownSince = null;
      const downMinutes = Math.round((now - since) / 60_000);
      logger.info(`${this.label()}: Internet is back after ${downMinutes} min`);
      widgetsChanged.add(WIDGET_KEYS.BOX);
      await this.fire(TRIGGERS.INTERNET_UP, { link: wan.alias, down_minutes: downMinutes });
    }
  }

  /** "Device arrived" / "Device left", for the followed devices. */
  async firePresence(changes) {
    for (const { mac, before, present } of changes) {
      if (before === null) {
        continue; // the first state after the start is no arrival nor departure
      }
      const device = this.createdDevices(DEVICE_TYPES.CLIENT).find(
        (item) => item.external_id === clientIds(this.gladys, mac).device,
      );
      const client = this.clients.get(mac);
      const data = {
        device: clientIds(this.gladys, mac).device,
        name: device?.name || client?.name || mac,
        mac,
        ip: client?.ip ?? null,
      };
      await this.fire(present === 1 ? TRIGGERS.ARRIVED : TRIGGERS.LEFT, data);
    }
  }

  async fire(key, data) {
    try {
      await this.gladys.publishSceneEvent(key, data);
      this.resolved('scene-event');
    } catch (err) {
      this.problem('scene-event', `Scene event ${key} refused: ${err.message}`);
    }
  }

  // --- Devices -------------------------------------------------------------------

  /** The devices the user added to Gladys, by type. */
  createdDevices(type) {
    return (this.gladys.devices ?? []).filter(
      (device) => parseDeviceId(this.gladys, device.external_id)?.type === type,
    );
  }

  /** MAC addresses of the network devices added to Gladys. */
  followedClients() {
    const macs = [];
    for (const device of this.createdDevices(DEVICE_TYPES.CLIENT)) {
      const mac =
        normalizeMac(paramOf(device, 'MAC_ADDRESS')) ??
        normalizeMac(parseDeviceId(this.gladys, device.external_id).id);
      if (mac) {
        macs.push(mac);
      }
    }
    return macs;
  }

  discoveredClients() {
    const followed = new Set(this.followedClients());
    const list = [...this.clients.values()];
    // The followed ones first (always listed), then the named ones, then the
    // most recently seen.
    list.sort(
      (a, b) =>
        Number(followed.has(b.mac)) - Number(followed.has(a.mac)) ||
        Number(Boolean(b.name)) - Number(Boolean(a.name)) ||
        (b.lastSeenAt ?? 0) - (a.lastSeenAt ?? 0) ||
        a.mac.localeCompare(b.mac),
    );
    const result = list.slice(0, MAX_DISCOVERED_CLIENTS);
    for (const mac of followed) {
      if (!this.clients.has(mac)) {
        result.push({ mac, ip: null, name: null });
      }
    }
    return result;
  }

  async publishDevices({ force = false } = {}) {
    const language = this.config.language;
    const devices = [];
    if (this.box) {
      devices.push(buildBoxDevice(this.gladys, this.box, language));
    }
    const clients = this.discoveredClients();
    devices.push(...clients.map((client) => buildClientDevice(this.gladys, client, language)));

    // The box publishes at once; the device list at most every few minutes.
    const structure = JSON.stringify(devices.slice(0, devices.length - clients.length));
    const members = clients
      .map((client) => `${client.mac}=${client.name ?? ''}`)
      .sort()
      .join(',');
    const key = `${structure}|${members}`;
    if (!force && key === this.discoveryKey) {
      return;
    }
    const structureChanged = !this.discoveryKey?.startsWith(`${structure}|`);
    if (!force && !structureChanged && this.now() - this.discoveryAt < this.timings.discoveryMs) {
      return;
    }
    try {
      await this.gladys.publishDiscoveredDevices(devices);
      this.discoveryKey = key;
      this.discoveryAt = this.now();
      this.resolved('discovery');
    } catch (err) {
      this.problem('discovery', `Discovered devices refused: ${err.message}`);
    }
  }

  /** "Search" in the Discovery tab: read the box, publish everything again. */
  async rediscover() {
    await this.pollAll();
    await this.publishDevices({ force: true });
  }

  /** The user added a device: its states sent before were dropped by Gladys. */
  async onDeviceCreated(device) {
    for (const feature of device.features ?? []) {
      this.published.delete(feature.external_id);
    }
    const parsed = parseDeviceId(this.gladys, device.external_id);
    if (parsed?.type === DEVICE_TYPES.CLIENT && this.snapshot.reachable) {
      // Follow it at once, from the last reading (no event: it is its first state).
      const mac = normalizeMac(paramOf(device, 'MAC_ADDRESS')) ?? normalizeMac(parsed.id);
      // Only the new device: the others change, with their events, at the next reading.
      if (mac) {
        this.presence.update([mac], this.seen);
      }
    }
    await this.publishStates();
    this.refreshWidgets();
  }

  // --- Publishing to Gladys ------------------------------------------------------------

  /** Every value to publish: { externalId, value, heartbeat }. */
  stateEntries() {
    const entries = [];
    const add = (externalId, value, heartbeat = this.timings.heartbeatMs) => {
      if (value === null || value === undefined) {
        return;
      }
      entries.push({ externalId, value, heartbeat });
    };
    if (this.box && this.snapshot.reachable) {
      const ids = boxIds(this.gladys, this.box.id);
      const { uptimeSeconds, wan, hosts } = this.snapshot;
      if (uptimeSeconds !== null) {
        add(ids.feature(FEATURE_KEYS.UPTIME), Math.floor(uptimeSeconds / 3600));
      }
      if (this.box.firmware) {
        add(ids.feature(FEATURE_KEYS.FIRMWARE), { text: this.box.firmware });
      }
      if (wan) {
        add(ids.feature(FEATURE_KEYS.INTERNET), wan.up ? 1 : 0);
        add(ids.feature(FEATURE_KEYS.DOWNLOAD), wan.download);
        add(ids.feature(FEATURE_KEYS.UPLOAD), wan.upload);
      }
      add(ids.feature(FEATURE_KEYS.CONNECTED), hosts?.online);
    }
    for (const mac of this.followedClients()) {
      const present = this.presence.presence(mac);
      add(
        clientIds(this.gladys, mac).feature(FEATURE_KEYS.PRESENCE),
        present,
        present === 1 ? this.timings.presentRefreshMs : this.timings.heartbeatMs,
      );
    }
    return entries;
  }

  /** Publish the values that changed (or whose heartbeat is due), for the added devices only. */
  async publishStates() {
    const created = new Set(
      (this.gladys.devices ?? []).flatMap((device) =>
        (device.features ?? []).map((feature) => feature.external_id),
      ),
    );
    const now = this.now();
    const keyOf = (value) => (typeof value === 'object' ? `text:${value.text}` : value);
    const due = this.stateEntries().filter(({ externalId, value, heartbeat }) => {
      if (!created.has(externalId)) {
        return false; // Gladys would drop it, and count it in its quota
      }
      const last = this.published.get(externalId);
      return !last || last.key !== keyOf(value) || now - last.at >= heartbeat;
    });
    for (let at = 0; at < due.length; at += MAX_STATES_PER_REQUEST) {
      const batch = due.slice(at, at + MAX_STATES_PER_REQUEST);
      try {
        await this.gladys.publishStates(
          batch.map(({ externalId, value }) =>
            typeof value === 'object'
              ? { device_feature_external_id: externalId, text: value.text }
              : { device_feature_external_id: externalId, state: value },
          ),
        );
        for (const { externalId, value } of batch) {
          this.published.set(externalId, { key: keyOf(value), at: now });
        }
        this.resolved('states');
      } catch (err) {
        this.problem('states', `States refused by Gladys: ${err.message}`);
      }
    }
  }

  async publishTransports() {
    if (this.snapshot.reachable === null || !this.box) {
      return;
    }
    const transport = this.snapshot.reachable
      ? DEVICE_TRANSPORTS.LOCAL
      : DEVICE_TRANSPORTS.UNREACHABLE;
    const id = boxIds(this.gladys, this.box.id).device;
    if (this.transports.get(id) === transport) {
      return;
    }
    try {
      await this.gladys.publishTransports([{ external_id: id, transport }]);
      this.transports.set(id, transport);
      this.resolved('transports');
    } catch (err) {
      this.problem('transports', `Transports refused: ${err.message}`);
    }
  }

  /** The status under the integration name. */
  connectionStatus() {
    if (!this.config.host) {
      return {
        connected: false,
        message: this.config.invalidHost ? CONNECTION_TEXT.invalidHost : CONNECTION_TEXT.noHost,
      };
    }
    if (!this.config.username) {
      return { connected: false, message: CONNECTION_TEXT.noUser };
    }
    if (this.snapshot.error) {
      return { connected: false, message: errorMessage(this.snapshot.error.kind) };
    }
    if (this.snapshot.reachable) {
      return { connected: true };
    }
    return { connected: false, message: CONNECTION_TEXT.connecting };
  }

  async publishConnectionStatus() {
    const status = this.connectionStatus();
    const key = JSON.stringify(status);
    if (key === this.connection) {
      return;
    }
    try {
      await this.gladys.setConnectionStatus(status.connected, status.message);
      this.connection = key;
      this.resolved('connection-status');
    } catch (err) {
      this.problem('connection-status', `Connection status refused: ${err.message}`);
    }
  }

  refreshWidgets() {
    for (const key of Object.values(WIDGET_KEYS)) {
      this.gladys.requestWidgetRefresh(key);
    }
  }

  // --- Commands --------------------------------------------------------------------------

  /** Restart the box (scene action, widget button). Throws an ActionFailure. */
  async reboot() {
    if (!this.config?.allowReboot) {
      throw new ActionFailure(ACTION_TEXT.rebootDisabled);
    }
    if (!this.ready()) {
      throw new ActionFailure(this.config.host ? CONNECTION_TEXT.noUser : CONNECTION_TEXT.noHost);
    }
    await this.polling?.catch(() => {});
    try {
      if (!this.client) {
        await this.connect();
      }
      await this.client.reboot({ timeoutMs: this.timings.commandTimeoutMs });
    } catch (err) {
      // The box may hang up before answering: it is restarting. A refused or
      // unrouted connection means the order never left.
      const cut =
        err instanceof SagemcomError &&
        err.phase === 'reboot' &&
        HANG_UP_CODES.has(err.code) &&
        this.client;
      if (!cut) {
        logger.warn(`Reboot failed: ${err.message}`);
        throw new ActionFailure(
          errorMessage(err instanceof SagemcomError ? err.kind : ERROR_KINDS.PROTOCOL),
        );
      }
    }
    logger.info(`${this.label()}: reboot requested`);
    // The session dies with the reboot; a new one at the next reading, and
    // the presences wait for the host table to fill up again.
    this.client = null;
    this.counters = null;
    this.resumePending = true;
    return { rebooting: true };
  }

  // --- Reports ---------------------------------------------------------------------------

  /** "Test the connection": log in again, then read everything. */
  async testConnection() {
    await this.polling?.catch(() => {});
    await this.closeSession();
    this.retryAfter = 0;
    await this.pollAll();
    if (!this.ready() || !this.snapshot.reachable) {
      throw new ActionFailure(
        this.connectionStatus().message ?? errorMessage(ERROR_KINDS.UNREACHABLE),
      );
    }
    const message = {};
    for (const language of Object.keys(REPORT_TEXT)) {
      message[language] = this.report(language);
    }
    return message;
  }

  report(language) {
    const text = REPORT_TEXT[language];
    const lines = [
      text.connected(
        boxName(this.box),
        this.box.firmware ?? '?',
        (this.client?.method ?? '?').toUpperCase(),
      ),
    ];
    const { wan, hosts } = this.snapshot;
    if (wan) {
      const link = `${wan.kind === 'pppoe' ? 'PPPoE' : 'IP'} ${wan.alias}`;
      lines.push(wan.up ? text.internetOn(link) : text.internetOff(link));
      lines.push(this.box.hasRates ? text.rates : text.noRates);
    } else {
      lines.push(text.noWan);
    }
    lines.push(hosts ? text.hosts(hosts.online, hosts.total) : text.noHosts);
    lines.push(this.config.allowReboot ? text.rebootOn : text.rebootOff);
    return lines.join('\n').slice(0, 2000);
  }
}
