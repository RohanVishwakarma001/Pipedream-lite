import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { AmbiguousError, PermanentError, RetryableError, StepError } from '@app/core';
import ipaddr from 'ipaddr.js';
import { Agent, fetch as undiciFetch } from 'undici';

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const CONNECT_TIMEOUT_MS = 10_000;
/** Safe to forward when a redirect leaves the original site. Anything else could carry a secret. */
const CROSS_ORIGIN_HEADERS = new Set(['accept', 'accept-language', 'content-type', 'user-agent']);

/** True only for addresses on the public internet: not loopback, private, link-local, cloud metadata or tunnels. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.process(address); // unwraps ::ffff:127.0.0.1
  if (ip.range() !== 'unicast') return false;
  return ip.kind() === 'ipv4' || ip.match(ipaddr.parse('2000::'), 3);
}

export interface SafeFetchOptions {
  /** For tests. */
  isAllowed?: (address: string) => boolean;
  resolve?: (hostname: string, done: (err: Error | null, addresses: LookupAddress[]) => void) => void;
  maxResponseBytes?: number;
}

const blocked = () => new PermanentError('Requests to private or internal addresses are not allowed');

/**
 * A fetch for URLs that users control. Errors are StepErrors, so the engine knows whether
 * the request may have reached the other side. The response body is already fully read.
 */
export function createSafeFetch(options: SafeFetchOptions = {}): typeof globalThis.fetch {
  const isAllowed = options.isAllowed ?? isPublicAddress;
  const resolve = options.resolve ?? ((hostname, done) => dnsLookup(hostname, { all: true }, done));
  const maxBytes = options.maxResponseBytes ?? MAX_RESPONSE_BYTES;

  // Checked while connecting, on the very address used, so DNS cannot change its answer in between.
  const lookup: LookupFunction = (hostname, lookupOptions, callback) => {
    resolve(hostname, (err, all) => {
      if (err) return callback(err, '', 0);
      if (all.some((a) => !isAllowed(a.address))) return callback(blocked() as Error, '', 0);
      const family = lookupOptions.family === 4 || lookupOptions.family === 6 ? lookupOptions.family : 0;
      const usable = family === 0 ? all : all.filter((a) => a.family === family);
      const first = usable[0];
      if (!first) return callback(Object.assign(new Error('No address found'), { code: 'ENOTFOUND' }), '', 0);
      if (lookupOptions.all) callback(null, usable);
      else callback(null, first.address, first.family);
    });
  };
  const dispatcher = new Agent({ connect: { lookup, timeout: CONNECT_TIMEOUT_MS } });

  const checkUrl = (input: string | URL, base?: URL): URL => {
    const url = URL.parse(String(input), base?.href);
    if (!url) throw new PermanentError('Invalid URL');
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new PermanentError('Only http and https URLs are allowed');
    if (url.username || url.password) throw new PermanentError('Put credentials in a header, not in the URL');
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) && !isAllowed(host)) throw blocked(); // a literal IP never goes through lookup
    return url;
  };

  return async (input, init = {}) => {
    if (input instanceof Request) throw new TypeError('Pass a URL, not a Request');
    let url = checkUrl(input);
    let method = (init.method ?? 'GET').toUpperCase();
    let headers = new Headers(init.headers);
    let body = init.body ?? undefined;
    if (body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array)) {
      throw new TypeError('The body must be a string or bytes, so it can be sent again after a redirect');
    }

    for (let hop = 0; ; hop++) {
      let response;
      try {
        response = await undiciFetch(url, {
          method, body, dispatcher, headers: [...headers], redirect: 'manual', signal: init.signal ?? null,
        });
      } catch (err) {
        throw classify(err, hop);
      }

      const location = response.headers.get('location');
      if (![301, 302, 303, 307, 308].includes(response.status) || location === null) {
        return readResponse(response as unknown as Response, maxBytes);
      }
      await response.body?.cancel();
      if (hop === MAX_REDIRECTS) throw new PermanentError(`More than ${MAX_REDIRECTS} redirects`);

      const next = checkUrl(location, url);
      if (next.origin !== url.origin) headers = new Headers([...headers].filter(([name]) => CROSS_ORIGIN_HEADERS.has(name)));
      if (response.status === 303 ? method !== 'HEAD' : response.status <= 302 && method === 'POST') {
        method = 'GET';
        body = undefined;
        headers.delete('content-type');
      }
      url = next;
    }
  };
}

const NEVER_CONNECTED = new Set([
  'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT',
]);
const TLS_FAILURE = /^(CERT_|DEPTH_ZERO|ERR_SSL|ERR_TLS|SELF_SIGNED|UNABLE_TO)/;

function classify(err: unknown, hop: number): Error {
  const cause = err instanceof Error && err.cause instanceof Error ? err.cause : err;
  if (cause instanceof StepError) return cause; // raised by lookup
  const { code = '', syscall, message = 'Request failed' } = cause as { code?: string; syscall?: string; message?: string };
  if (message === 'bad port') return new PermanentError('This port is not allowed');
  const notSent = NEVER_CONNECTED.has(code) || TLS_FAILURE.test(code) || syscall === 'connect';
  // After a redirect, an earlier server has already seen the request.
  if (notSent && hop === 0) return new RetryableError(`Could not connect: ${code || message}`, { cause: err });
  return new AmbiguousError(`Connection failed: ${code || message}`, { cause: err });
}

/** Reads the whole body, counting bytes after decompression so a small archive cannot exhaust memory. */
async function readResponse(response: Response, maxBytes: number): Promise<Response> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body ?? []) {
      size += chunk.byteLength;
      if (size > maxBytes) throw new PermanentError(`The response is over the ${Math.floor(maxBytes / 1024 / 1024)} MB limit`);
      chunks.push(chunk);
    }
  } catch (err) {
    throw err instanceof StepError ? err : new AmbiguousError('The connection dropped while reading the response', { cause: err });
  }
  const headers = new Headers([...response.headers]);
  headers.delete('content-encoding'); // already decoded
  headers.delete('content-length');
  const hasBody = ![204, 205, 304].includes(response.status);
  return new Response(hasBody ? Buffer.concat(chunks) : null, { status: response.status, statusText: response.statusText, headers });
}
