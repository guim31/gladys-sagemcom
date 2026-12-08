// -----------------------------------------------------------------------------
// The JSON-req protocol of the Sagemcom F@st web interface (POST
// /cgi/json-req, a form field `req` holding the JSON request), as documented
// by python-sagemcom-api (MIT, Mick Vleeshouwer), the library of the Home
// Assistant integration:
//
//   password hash   = H(password)                     H: MD5 or SHA-512, hex
//   credential hash = H(user ":" serverNonce ":" passwordHash)
//   auth key        = H(credentialHash ":" requestId ":" cnonce ":JSON:/cgi/json-req")
//
// The login (`logIn`, session id 0, empty server nonce) answers a session id
// and the server nonce; every later request carries them, a growing request
// id and a fresh client nonce. The password itself never travels.
//
// Errors: the reply carries a request-level error (XMO_REQUEST_NO_ERR when
// fine, XMO_REQUEST_ACTION_ERR when one action failed) and one error per
// action (XMO_NO_ERR when fine).
// -----------------------------------------------------------------------------

import { createHash, randomInt } from 'node:crypto';
import { ERROR_KINDS, SagemcomError, XMO_KINDS, networkError } from './errors.js';

export const API_ENDPOINT = '/cgi/json-req';

export const AUTH_METHODS = Object.freeze({
  MD5: 'md5',
  SHA512: 'sha512',
});

// The firmwares disagree on which of these means "no such path".
const PATH_ERRORS = new Set(['XMO_UNKNOWN_PATH_ERR', 'XMO_INVALID_PATH_ERR']);
const OK = new Set(['XMO_REQUEST_NO_ERR', 'XMO_NO_ERR', 'Ok']);
const UINT_MAX = 4294967295;

export const hash = (method, value) =>
  createHash(method === AUTH_METHODS.SHA512 ? 'sha512' : 'md5')
    .update(value, 'utf8')
    .digest('hex');

/** The auth key of one request (exported for the fake box of the tests). */
export function authKey({ method, username, passwordHash, serverNonce, requestId, cnonce }) {
  const credential = hash(method, `${username}:${serverNonce}:${passwordHash}`);
  return hash(method, `${credential}:${requestId}:${cnonce}:JSON:${API_ENDPOINT}`);
}

/** The xpath as the web interface encodes it: percent-encoded, `/=[]'@"` kept. */
export const encodeXpath = (xpath) =>
  encodeURIComponent(xpath).replace(/%(2F|3D|5B|5D|27|40|22)/g, (_, code) =>
    String.fromCharCode(parseInt(code, 16)),
  );

/** Unwrap `{ DeviceInfo: {...} }` for the xpath `Device/DeviceInfo`. */
export function unwrap(xpath, value) {
  const last = xpath.split('/').pop();
  if (
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === 1 &&
    last in value
  ) {
    return value[last];
  }
  return value;
}

export class JsonReqSession {
  /**
   * @param {object} options
   * @param {string} options.baseUrl http://host[:port] or https://…
   * @param {string} options.username
   * @param {string} options.password
   * @param {string} options.method one of AUTH_METHODS
   * @param {Function} options.request (url, { body, timeoutMs }) => { status, body }
   * @param {number} [options.timeoutMs]
   */
  constructor({ baseUrl, username, password, method, request, timeoutMs }) {
    this.url = `${baseUrl}${API_ENDPOINT}`;
    this.username = username;
    this.method = method;
    this.passwordHash = hash(method, password);
    this.request = request;
    this.timeoutMs = timeoutMs;
    this.reset();
  }

  reset() {
    this.sessionId = 0;
    this.serverNonce = '';
    this.requestId = -1;
  }

  get loggedIn() {
    return this.sessionId !== 0;
  }

  /**
   * Send actions; returns the reply. Throws a SagemcomError for a refused
   * request or a failed action (except unknown paths when allowed).
   */
  async send(actions, { priority = false, timeoutMs = this.timeoutMs, unknownPaths } = {}) {
    this.requestId += 1;
    const cnonce = randomInt(0, UINT_MAX);
    const payload = {
      request: {
        id: this.requestId,
        'session-id': this.sessionId,
        priority,
        actions,
        cnonce,
        'auth-key': authKey({
          method: this.method,
          username: this.username,
          passwordHash: this.passwordHash,
          serverNonce: this.serverNonce,
          requestId: this.requestId,
          cnonce,
        }),
      },
    };
    const body = `req=${encodeURIComponent(JSON.stringify(payload))}`;
    let response;
    try {
      response = await this.request(this.url, { body, timeoutMs });
    } catch (err) {
      throw networkError(err, `POST ${API_ENDPOINT}`);
    }
    if (response.status === 404 || response.status === 405) {
      throw new SagemcomError(
        ERROR_KINDS.NOT_SAGEMCOM,
        `POST ${API_ENDPOINT}: HTTP ${response.status} (no JSON-req API here)`,
      );
    }
    if (response.status !== 200) {
      throw new SagemcomError(
        response.status >= 500 ? ERROR_KINDS.NOT_SAGEMCOM : ERROR_KINDS.PROTOCOL,
        `POST ${API_ENDPOINT}: HTTP ${response.status}`,
      );
    }
    let result;
    try {
      result = JSON.parse(response.body);
    } catch {
      throw new SagemcomError(
        ERROR_KINDS.NOT_SAGEMCOM,
        `POST ${API_ENDPOINT}: the answer is not JSON`,
      );
    }
    const reply = result?.reply;
    const description = reply?.error?.description;
    if (!reply || typeof description !== 'string') {
      throw new SagemcomError(ERROR_KINDS.NOT_SAGEMCOM, `POST ${API_ENDPOINT}: no JSON-req reply`);
    }
    if (description === 'XMO_INVALID_SESSION_ERR') {
      this.reset();
      throw new SagemcomError(ERROR_KINDS.PROTOCOL, 'session expired (XMO_INVALID_SESSION_ERR)');
    }
    if (XMO_KINDS[description]) {
      throw new SagemcomError(XMO_KINDS[description], description);
    }
    if (OK.has(description)) {
      return reply;
    }
    if (description !== 'XMO_REQUEST_ACTION_ERR') {
      throw new SagemcomError(ERROR_KINDS.PROTOCOL, description.slice(0, 80));
    }
    for (const action of reply.actions ?? []) {
      const actionError = action?.error?.description;
      if (!actionError || OK.has(actionError)) {
        continue;
      }
      if (PATH_ERRORS.has(actionError) && unknownPaths) {
        continue;
      }
      throw new SagemcomError(
        XMO_KINDS[actionError] ?? ERROR_KINDS.PROTOCOL,
        String(actionError).slice(0, 80),
      );
    }
    return reply;
  }

  /** Log in: a session id and a server nonce. */
  async login() {
    this.reset();
    const reply = await this.send(
      [
        {
          id: 0,
          method: 'logIn',
          parameters: {
            user: this.username,
            persistent: true,
            'session-options': {
              nss: [{ name: 'gtw', uri: 'http://sagemcom.com/gateway-data' }],
              language: 'ident',
              'context-flags': { 'get-content-name': true, 'local-time': true },
              'capability-depth': 2,
              'capability-flags': {
                name: true,
                'default-value': false,
                restriction: true,
                description: false,
              },
              'time-format': 'ISO_8601',
              'write-only-string': '_XMO_WRITE_ONLY_',
              'undefined-write-only-string': '_XMO_UNDEFINED_WRITE_ONLY_',
            },
          },
        },
      ],
      { priority: true },
    );
    const parameters = reply.actions?.[0]?.callbacks?.[0]?.parameters ?? {};
    if (
      parameters.id === undefined ||
      parameters.id === null ||
      parameters.nonce === undefined ||
      parameters.nonce === null
    ) {
      throw new SagemcomError(ERROR_KINDS.AUTH, 'login refused (no session)');
    }
    this.sessionId = Number(parameters.id);
    this.serverNonce = String(parameters.nonce);
  }

  /**
   * Read several xpaths in one request.
   * @param {Record<string, string>} xpaths key → xpath
   * @returns {Promise<Record<string, unknown>>} key → value (undefined for an unknown path)
   */
  async getValues(xpaths) {
    const entries = Object.entries(xpaths);
    const reply = await this.send(
      entries.map(([, xpath], id) => ({
        id,
        method: 'getValue',
        xpath: encodeXpath(xpath),
        options: {},
      })),
      { unknownPaths: true },
    );
    const values = {};
    entries.forEach(([key, xpath], index) => {
      const action =
        (reply.actions ?? []).find((item) => item?.id === index) ?? reply.actions?.[index];
      const parameters = action?.callbacks?.[0]?.parameters;
      values[key] =
        parameters && 'value' in parameters ? unwrap(xpath, parameters.value) : undefined;
    });
    return values;
  }

  /** Restart the box (the `reboot` method of the web interface). */
  async reboot({ timeoutMs } = {}) {
    try {
      await this.send(
        [{ id: 0, method: 'reboot', xpath: 'Device', parameters: { source: 'GUI' } }],
        { timeoutMs },
      );
    } catch (err) {
      // Tells a cut of the reboot request itself from a failed login before it.
      err.phase = 'reboot';
      throw err;
    }
  }

  /** Free the session slot (the box only has a few). */
  async logout() {
    if (!this.loggedIn) {
      return;
    }
    try {
      await this.send([{ id: 0, method: 'logOut' }], { timeoutMs: 5_000 });
    } finally {
      this.reset();
    }
  }
}
