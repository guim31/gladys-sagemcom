// -----------------------------------------------------------------------------
// The one function the Sagemcom client uses to reach the network: a POST of a
// form body, on node:http or node:https. The web interface of most F@st boxes
// is plain HTTP on the local network; some firmwares redirect to HTTPS with a
// self-signed certificate, which a local box cannot avoid: the certificate is
// not checked (the password itself never travels, only salted hashes).
//
// The client takes this function as a parameter: the tests replace it with an
// in-memory box (test/helpers/fakeSagemcom.js).
// -----------------------------------------------------------------------------

import http from 'node:http';
import https from 'node:https';

// The host table of a box with a few hundred devices stays well below this.
const MAX_BODY_BYTES = 8 * 1024 * 1024;

/**
 * @param {string} url absolute http:// or https:// URL
 * @param {object} [options]
 * @param {string} [options.body] form-encoded body
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{ status: number, headers: Record<string, string|string[]>, body: string }>}
 */
export function httpRequest(url, { body = '', timeoutMs = 15_000 } = {}) {
  const target = new URL(url);
  const payload = Buffer.from(body);
  const secure = target.protocol === 'https:';
  const transport = secure ? https : http;

  return new Promise((resolve, reject) => {
    const request = transport.request(
      target,
      {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'content-length': payload.length,
        },
        timeout: timeoutMs,
        // Never reuse a socket across boxes or credentials.
        agent: false,
        ...(secure ? { rejectUnauthorized: false } : {}),
      },
      (response) => {
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BODY_BYTES) {
            request.destroy(new Error('Response too large'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            // Some firmwares send bytes that are not UTF-8: replaced, not fatal.
            body: Buffer.concat(chunks).toString('utf8'),
          }),
        );
        response.on('error', reject);
      },
    );
    request.on('timeout', () => {
      const error = new Error(`Timed out after ${timeoutMs} ms`);
      error.code = 'ETIMEDOUT';
      request.destroy(error);
    });
    request.on('error', reject);
    request.end(payload);
  });
}
