// -----------------------------------------------------------------------------
// The Sagemcom client of the hub: one JSON-req session, the identity of the
// box, one reading per cycle (a single request of four getValue), and the
// reboot. The session is opened again when the box says it expired
// (XMO_INVALID_SESSION_ERR, after a reboot or a long idle time).
//
// Hash method: "auto" tries MD5, then SHA-512 when the box refuses the login,
// and keeps the one that worked. Each refused try is a failed login in the
// box: never more than two per login, and the hub waits minutes between
// logins after a refusal (too many put the box in XMO_LOGIN_RETRY_ERR).
// -----------------------------------------------------------------------------

import { ERROR_KINDS, SagemcomError } from './errors.js';
import { httpRequest } from './http.js';
import { AUTH_METHODS, JsonReqSession } from './jsonreq.js';
import { parseDeviceInfo, parseHosts, parseWan } from './model.js';

export const ENCRYPTIONS = Object.freeze(['auto', AUTH_METHODS.MD5, AUTH_METHODS.SHA512]);

/** The base URL of the web interface: http(s)://host[:port]. */
export function baseUrlOf({ host, port, secure }) {
  const name = host.includes(':') ? `[${host}]` : host;
  return `${secure ? 'https' : 'http'}://${name}${port ? `:${port}` : ''}`;
}

const READING = {
  uptime: 'Device/DeviceInfo/UpTime',
  hosts: 'Device/Hosts/Hosts',
  ppp: 'Device/PPP/Interfaces',
  ip: 'Device/IP/Interfaces',
};

// Firmwares without the whole Device/DeviceInfo node (TalkTalk F5364) still
// answer its leaves.
const IDENTITY_LEAVES = {
  MACAddress: 'Device/DeviceInfo/MACAddress',
  ModelNumber: 'Device/DeviceInfo/ModelNumber',
  ProductClass: 'Device/DeviceInfo/ProductClass',
  SoftwareVersion: 'Device/DeviceInfo/SoftwareVersion',
  UpTime: 'Device/DeviceInfo/UpTime',
};

export class SagemcomClient {
  /**
   * @param {object} options { host, port, secure, username, password, encryption, request, timeoutMs }
   */
  constructor(options) {
    this.options = options;
    this.methods =
      options.encryption === AUTH_METHODS.MD5 || options.encryption === AUTH_METHODS.SHA512
        ? [options.encryption]
        : [AUTH_METHODS.MD5, AUTH_METHODS.SHA512];
    this.session = null;
  }

  sessionFor(method) {
    return new JsonReqSession({
      baseUrl: baseUrlOf(this.options),
      username: this.options.username,
      password: this.options.password,
      method,
      request: this.options.request ?? httpRequest,
      timeoutMs: this.options.timeoutMs,
    });
  }

  /** The hash method in use, once logged in. */
  get method() {
    return this.session?.method ?? null;
  }

  async open() {
    let lastError = null;
    for (const method of this.methods) {
      const session = this.sessionFor(method);
      try {
        await session.login();
        this.session = session;
        this.methods = [method];
        return;
      } catch (err) {
        lastError = err;
        // A box may stay silent on a login hashed the wrong way (as
        // python-sagemcom-api notes): in auto mode, a timeout tries the next.
        const wrongMethod =
          err instanceof SagemcomError &&
          (err.kind === ERROR_KINDS.AUTH || (this.methods.length > 1 && err.code === 'ETIMEDOUT'));
        if (!wrongMethod) {
          throw err;
        }
      }
    }
    throw lastError;
  }

  /** Run fn on the session; once more after a new login if the session expired. */
  async withSession(fn) {
    if (!this.session?.loggedIn) {
      await this.open();
    }
    try {
      return await fn(this.session);
    } catch (err) {
      // The box forgot the session (it reset it), or refused one request of a
      // session it had accepted: log in again, once. A refused login itself
      // is never retried here.
      const refused = err instanceof SagemcomError && err.kind === ERROR_KINDS.AUTH;
      if (this.session.loggedIn && !refused) {
        throw err;
      }
      // Free the slot of the refused session: the box only has a few.
      await this.session.logout().catch(() => {});
      await this.open();
      return fn(this.session);
    }
  }

  /** What identifies the box: { mac, model, firmware, serial, uptimeSeconds }. */
  async identity() {
    return this.withSession(async (session) => {
      const { info } = await session.getValues({ info: 'Device/DeviceInfo' });
      if (info && typeof info === 'object') {
        return parseDeviceInfo(info);
      }
      return parseDeviceInfo(await session.getValues(IDENTITY_LEAVES));
    });
  }

  /**
   * One reading.
   * @returns {Promise<{ uptimeSeconds, hosts, wan }>} hosts and wan null when not readable
   */
  async read() {
    const values = await this.withSession((session) => session.getValues(READING));
    const uptime = Number(values.uptime);
    return {
      uptimeSeconds: Number.isFinite(uptime) && uptime >= 0 ? uptime : null,
      hosts: parseHosts(values.hosts),
      wan: parseWan(values.ppp, values.ip),
    };
  }

  async reboot({ timeoutMs } = {}) {
    if (!this.session?.loggedIn) {
      await this.open();
    }
    try {
      await this.session.reboot({ timeoutMs });
    } catch (err) {
      // Sent again only when the box said the session was unknown: it did
      // not run it. Never after a cut, which may be the reboot itself.
      if (this.session.loggedIn) {
        throw err;
      }
      await this.open();
      await this.session.reboot({ timeoutMs });
    }
  }

  async close() {
    const session = this.session;
    this.session = null;
    await session?.logout().catch(() => {});
  }
}

/** Open a client and log in. */
export async function openClient(options) {
  const client = new SagemcomClient(options);
  await client.open();
  return client;
}
