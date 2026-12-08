// -----------------------------------------------------------------------------
// An in-memory Sagemcom F@st for the tests: the JSON-req API of its web
// interface (POST /cgi/json-req, form field `req`), faithful to what
// python-sagemcom-api and the F@st 5670 captures of sagemcom_fast_exporter
// show: `logIn` checked with the MD5 or SHA-512 auth key, a session id and a
// server nonce, every later request checked with its own auth key, getValue
// on the TR-181 tree of test/fixtures/sagemcom/, unknown paths, wrong
// passwords, the lock after too many failed logins, the session limit,
// expired sessions, `reboot` and `logOut`. The error replies are the real
// ones of the fixtures (login-auth-error.json…).
//
// `createNetwork({ host: box })` gives the `request` seam of
// src/sagemcom/http.js, with the socket errors a real network raises.
// -----------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { authKey, hash } from '../../src/sagemcom/jsonreq.js';

export const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`../fixtures/sagemcom/${name}.json`, import.meta.url), 'utf8'));

const ok = (status = 200, body) => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const requestError = (id, description, code = 16777236) => ({
  reply: { uid: 0, id, error: { code, description }, actions: [], events: [] },
});

export class FakeSagemcom {
  /**
   * @param {object} [options]
   * @param {string} [options.fixture] a file of test/fixtures/sagemcom/
   * @param {Record<string, { password: string, readonly?: boolean }>} [options.users]
   * @param {'md5'|'sha512'} [options.method] the hash of this firmware
   * @param {number} [options.lockAfter] failed logins before XMO_LOGIN_RETRY_ERR
   * @param {number} [options.maxSessions]
   */
  constructor({
    fixture: name = 'fast5670-pppoe',
    users = { admin: { password: 'secret' } },
    method = 'sha512',
    lockAfter = 5,
    maxSessions = 3,
  } = {}) {
    this.tree = structuredClone(fixture(name));
    this.users = users;
    this.method = method;
    this.lockAfter = lockAfter;
    this.maxSessions = maxSessions;
    this.offline = false;
    this.html = false;
    this.hangUpOnReboot = false;
    this.failedLogins = 0;
    /** session id → { user, nonce, lastId } */
    this.sessions = new Map();
    this.nextSession = 1001;
    this.logins = { ok: 0, failed: 0 };
    /** Every action that reached the box: { method, xpath, user }. */
    this.calls = [];
    this.reboots = 0;
  }

  // --- Test controls ----------------------------------------------------------------

  goOffline() {
    this.offline = true;
  }

  goOnline() {
    this.offline = false;
  }

  /** The box forgets every session (a reboot, or a long idle time). */
  expireSessions() {
    this.sessions.clear();
  }

  /** The WAN link of the fixture goes down or comes back. */
  setWan(up) {
    for (const ppp of this.tree.Device.PPP?.Interfaces ?? []) {
      ppp.Status = up ? 'UP' : 'DOWN';
      ppp.ConnectionStatus = up ? 'CONNECTED' : 'DISCONNECTED';
    }
    for (const ip of this.tree.Device.IP?.Interfaces ?? []) {
      if (ip.Alias === 'IP_DATA') {
        ip.Status = up ? 'UP' : 'DOWN';
      }
    }
  }

  /** Bytes through the WAN since the last reading (the IP_DATA counters). */
  traffic(rxBytes, txBytes) {
    const data = (this.tree.Device.IP?.Interfaces ?? []).find((ip) => ip.Alias === 'IP_DATA');
    if (data?.Stats) {
      data.Stats.BytesReceived = String(Number(data.Stats.BytesReceived) + rxBytes);
      data.Stats.BytesSent = String(Number(data.Stats.BytesSent) + txBytes);
    }
  }

  setUptime(seconds) {
    this.tree.Device.DeviceInfo.UpTime = seconds;
  }

  /** A device of the host table comes online or leaves (added when unknown). */
  setActive(mac, active, extra = {}) {
    const hosts = this.tree.Device.Hosts.Hosts;
    let host = hosts.find((item) => item.PhysAddress.toLowerCase() === mac.toLowerCase());
    if (!host) {
      host = {
        uid: hosts.length + 1,
        PhysAddress: mac.toUpperCase(),
        IPAddress: '',
        HostName: '',
        UserHostName: '',
        InterfaceType: 'WiFi',
      };
      hosts.push(host);
    }
    Object.assign(host, { Active: active }, extra);
  }

  // --- HTTP ---------------------------------------------------------------------------

  handle(url, { body = '' } = {}) {
    if (this.offline) {
      const error = new Error('connect ECONNREFUSED');
      error.code = 'ECONNREFUSED';
      throw error;
    }
    if (this.html || new URL(url).pathname !== '/cgi/json-req') {
      return { status: 404, headers: { 'content-type': 'text/html' }, body: '<html>404</html>' };
    }
    const raw = new URLSearchParams(body).get('req');
    let request;
    try {
      request = JSON.parse(raw).request;
    } catch {
      return { status: 400, headers: {}, body: 'Bad request' };
    }
    const actions = request.actions ?? [];
    if (actions[0]?.method === 'logIn') {
      return ok(200, this.login(request, actions[0]));
    }
    const session = this.sessions.get(request['session-id']);
    if (!session) {
      return ok(200, fixture('invalid-session'));
    }
    const user = this.users[session.user];
    const expected = authKey({
      method: this.method,
      username: session.user,
      passwordHash: hash(this.method, user.password),
      serverNonce: session.nonce,
      requestId: request.id,
      cnonce: request.cnonce,
    });
    if (request['auth-key'] !== expected || !(request.id > session.lastId)) {
      return ok(200, requestError(request.id, 'XMO_AUTHENTICATION_ERR', 16777223));
    }
    session.lastId = request.id;
    return this.run(request, actions, session);
  }

  login(request, action) {
    const name = action.parameters?.user;
    const user = this.users[name];
    if (this.failedLogins >= this.lockAfter) {
      return fixture('login-retry-error');
    }
    const expected = user
      ? authKey({
          method: this.method,
          username: name,
          passwordHash: hash(this.method, user.password),
          serverNonce: '',
          requestId: request.id,
          cnonce: request.cnonce,
        })
      : null;
    if (request['session-id'] !== 0 || request['auth-key'] !== expected) {
      this.failedLogins += 1;
      this.logins.failed += 1;
      return fixture('login-auth-error');
    }
    if (this.sessions.size >= this.maxSessions) {
      return requestError(request.id, 'XMO_MAX_SESSION_COUNT_ERR', 16777225);
    }
    this.failedLogins = 0;
    this.logins.ok += 1;
    const id = this.nextSession;
    this.nextSession += 7;
    const nonce = String(1_000_000_000 + id * 13);
    this.sessions.set(id, { user: name, nonce, lastId: request.id });
    const reply = fixture('fast5670-login-success');
    reply.reply.actions[0].callbacks[0].parameters = { id, nonce };
    return reply;
  }

  run(request, actions, session) {
    const replies = [];
    let failed = false;
    for (const action of actions) {
      const xpath = action.xpath ? decodeURIComponent(action.xpath) : undefined;
      this.calls.push({ method: action.method, xpath, user: session.user });
      if (action.method === 'getValue') {
        const value = this.lookup(xpath);
        if (value === undefined) {
          failed = true;
          replies.push({
            uid: replies.length + 1,
            id: action.id,
            error: { code: 16777221, description: 'XMO_UNKNOWN_PATH_ERR' },
            callbacks: [],
          });
          continue;
        }
        replies.push({
          uid: replies.length + 1,
          id: action.id,
          error: { code: 16777238, description: 'XMO_NO_ERR' },
          callbacks: [
            {
              uid: 1,
              result: { code: 16777238, description: 'XMO_NO_ERR' },
              xpath,
              parameters: { value },
            },
          ],
        });
      } else if (action.method === 'reboot') {
        if (this.users[session.user].readonly) {
          return ok(200, fixture('reboot-rejected'));
        }
        this.reboots += 1;
        this.sessions.clear();
        if (this.hangUpOnReboot) {
          const error = new Error('socket hang up');
          error.code = 'ECONNRESET';
          throw error;
        }
        replies.push({
          uid: 1,
          id: action.id,
          error: { code: 16777238, description: 'XMO_NO_ERR' },
          callbacks: [],
        });
      } else if (action.method === 'logOut') {
        this.sessions.delete(request['session-id']);
        replies.push({
          uid: 1,
          id: action.id,
          error: { code: 16777238, description: 'XMO_NO_ERR' },
          callbacks: [],
        });
      } else {
        return ok(200, requestError(request.id, 'XMO_REQUEST_ACTION_ERR'));
      }
    }
    return ok(200, {
      reply: {
        uid: 0,
        id: request.id,
        error: failed
          ? { code: 16777236, description: 'XMO_REQUEST_ACTION_ERR' }
          : { code: 16777216, description: 'XMO_REQUEST_NO_ERR' },
        actions: replies,
        events: [],
      },
    });
  }

  /** The value of an xpath, wrapped as the box does: `{ DeviceInfo: {...} }`. */
  lookup(xpath) {
    let node = this.tree;
    const parts = String(xpath).split('/');
    for (const part of parts) {
      if (node === null || typeof node !== 'object' || !(part in node)) {
        return undefined;
      }
      node = node[part];
    }
    const value = structuredClone(node);
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      return { [parts[parts.length - 1]]: value };
    }
    return value;
  }
}

/** The `request` seam: host → box, a refused connection elsewhere. */
export function createNetwork(boxes) {
  return {
    boxes,
    async request(url, options) {
      const target = new URL(url);
      const box = boxes[target.hostname];
      if (!box) {
        const error = new Error('connect EHOSTUNREACH');
        error.code = 'EHOSTUNREACH';
        throw error;
      }
      return box.handle(url, options);
    },
  };
}
