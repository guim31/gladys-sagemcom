// -----------------------------------------------------------------------------
// The errors of the Sagemcom JSON-req API, sorted into a few kinds the rest of
// the code (and the user) can act on. A message never carries the password,
// its hash, the auth key nor the session nonce: the client builds it from an
// HTTP status, an XMO error code or a socket code.
// -----------------------------------------------------------------------------

export const ERROR_KINDS = Object.freeze({
  // Nothing answers at this address and port (refused, timeout, no route).
  UNREACHABLE: 'unreachable',
  // Something answers, but not the JSON-req API of a Sagemcom F@st: another
  // device, or a recent firmware that only offers the REST API (/api/v1).
  NOT_SAGEMCOM: 'not_sagemcom',
  // The box refused the user name or the password (XMO_AUTHENTICATION_ERR).
  AUTH: 'auth',
  // Too many failed logins: the box refuses any login for a while
  // (XMO_LOGIN_RETRY_ERR).
  LOCKED: 'locked',
  // Every session slot of the box is taken (XMO_MAX_SESSION_COUNT_ERR): the
  // web interface or another tool is logged in.
  SESSIONS: 'sessions',
  // The user is logged in, but may not do this (XMO_ACCESS_RESTRICTION_ERR,
  // XMO_NON_WRITABLE_PARAMETER_ERR).
  PERMISSION: 'permission',
  // Any other refusal or unexpected answer.
  PROTOCOL: 'protocol',
});

export class SagemcomError extends Error {
  /**
   * @param {string} kind one of ERROR_KINDS
   * @param {string} message safe to log: never a password, a hash nor a nonce
   */
  constructor(kind, message, code = null) {
    super(message);
    this.name = 'SagemcomError';
    this.kind = kind;
    // The socket code (ECONNRESET…), when the network failed.
    this.code = code;
  }
}

// XMO error descriptions → kinds. A path the firmware does not know is not an
// error of the request: the client handles it per action.
export const XMO_KINDS = Object.freeze({
  XMO_AUTHENTICATION_ERR: ERROR_KINDS.AUTH,
  XMO_LOGIN_RETRY_ERR: ERROR_KINDS.LOCKED,
  XMO_MAX_SESSION_COUNT_ERR: ERROR_KINDS.SESSIONS,
  XMO_ACCESS_RESTRICTION_ERR: ERROR_KINDS.PERMISSION,
  XMO_NON_WRITABLE_PARAMETER_ERR: ERROR_KINDS.PERMISSION,
});

// Node error codes of a peer that does not answer (or no longer does).
const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EHOSTDOWN',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ECONNABORTED',
]);

/**
 * Turn a socket error into a SagemcomError.
 * @param {Error & { code?: string }} err
 * @param {string} where e.g. "POST /cgi/json-req"
 */
export function networkError(err, where) {
  if (err instanceof SagemcomError) {
    return err;
  }
  const code = err?.code ?? '';
  if (UNREACHABLE_CODES.has(code)) {
    return new SagemcomError(ERROR_KINDS.UNREACHABLE, `${where}: no answer (${code})`, code);
  }
  if (/^HPE_/.test(code) || /^ERR_SSL|^EPROTO$/.test(code)) {
    // Not HTTP at all on this port, or HTTP spoken to an HTTPS port.
    return new SagemcomError(
      ERROR_KINDS.NOT_SAGEMCOM,
      `${where}: not an HTTP answer (${code})`,
      code,
    );
  }
  return new SagemcomError(
    ERROR_KINDS.UNREACHABLE,
    `${where}: ${code || err?.message || 'connection failed'}`,
    code || null,
  );
}
