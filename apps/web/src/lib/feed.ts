import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { Readable } from 'node:stream';
import { type FeedEvent, feedEvents, NotACalendar } from '@stint/core/ics';

/**
 * Reading a calendar's feed link.
 *
 * The link is a URL she typed, fetched by the server, so it could aim the
 * server at its own network. Every hop resolves its host once, refuses an
 * address that isn't public, and connects to that same address, so a name
 * that resolves differently the second time can't slip past the check.
 */

const LIMIT_BYTES = 5 * 1024 * 1024;
const LIMIT_MS = 10_000;
const MAX_REDIRECTS = 5;

/** Why a feed couldn't be read, in words that finish "Couldn't read …: ". */
export class FeedUnreadable extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.name = 'FeedUnreadable';
    this.reason = reason;
  }
}

/** Private, loopback, link-local, shared, documentation, multicast and
    reserved ranges: nothing a calendar provider publishes from. */
const internal = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  internal.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 128],
  ['::1', 128],
  /* An IPv4 address reached through NAT64 or 6to4. One written as IPv6
     (`::ffff:10.0.0.1`) the IPv4 ranges above already catch. */
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['100::', 64],
  ['2001:db8::', 32],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const)
  internal.addSubnet(net, bits, 'ipv6');

const isInternal = (address: string) =>
  internal.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');

export const feedHost = (url: string) => new URL(asHttps(url)).hostname;

/** `webcal:` is `https:` by another name; anything else stays as it is. */
const asHttps = (url: string) => url.replace(/^webcal:/i, 'https:');

/** The feed's text, or `FeedUnreadable` saying why not. */
async function readFeed(link: string): Promise<string> {
  const signal = AbortSignal.timeout(LIMIT_MS);
  let url = new URL(asHttps(link));
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (url.protocol !== 'https:')
      throw new FeedUnreadable('it isn’t an https:// address');
    const host = url.hostname;
    const address = await resolve(host);
    let res: Response;
    try {
      res = await transport()(url, address, signal);
    } catch (err) {
      throw failure(err, host);
    }
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      await res.body?.cancel();
      url = new URL(location, url);
      continue;
    }
    if (!res.ok) {
      await res.body?.cancel();
      throw new FeedUnreadable(`${host} answered ${res.status}`);
    }
    try {
      return await text(res);
    } catch (err) {
      throw failure(err, host);
    }
  }
  throw new FeedUnreadable('it redirects too many times');
}

/** The feed's events in a range, or `FeedUnreadable` saying why not. */
export async function readFeedEvents(
  link: string,
  range: { from: Date; to: Date },
  opts: { tz: string; email?: string | null },
): Promise<FeedEvent[]> {
  const ics = await readFeed(link);
  try {
    return feedEvents(ics, range, opts);
  } catch (err) {
    if (err instanceof NotACalendar)
      throw new FeedUnreadable('it isn’t a calendar');
    throw err;
  }
}

/** Read, and checked to be a calendar: what saving a link asks. */
export async function checkFeed(link: string): Promise<void> {
  const now = new Date();
  await readFeedEvents(link, { from: now, to: now }, { tz: 'UTC' });
}

async function resolve(host: string): Promise<string> {
  const bare = host.replace(/^\[|\]$/g, '');
  let addresses: string[];
  if (isIP(bare)) addresses = [bare];
  else {
    try {
      addresses = await resolver()(bare);
    } catch (err) {
      throw failure(err, host);
    }
  }
  // Every address a name gives must be public, or a retry could pick one.
  const [first] = addresses;
  if (first === undefined || addresses.some(isInternal))
    throw new FeedUnreadable('it points at a private address');
  return first;
}

/** What DNS, a socket or TLS says when a host can't be reached. */
const UNREACHABLE = new Set([
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENODATA',
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'EPIPE',
  'EPROTO',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

/** A network failure, said; anything else is a bug and rethrown. */
function failure(err: unknown, host: string): unknown {
  if (err instanceof FeedUnreadable) return err;
  const name = (err as { name?: string })?.name;
  if (name === 'TimeoutError' || name === 'AbortError')
    return new FeedUnreadable(`${host} didn’t answer in 10 seconds`);
  const code = (err as { code?: unknown })?.code;
  if (typeof code === 'string' && UNREACHABLE.has(code))
    return new FeedUnreadable(`${host} couldn’t be reached`);
  return err;
}

async function text(res: Response): Promise<string> {
  if (Number(res.headers.get('content-length')) > LIMIT_BYTES) {
    await res.body?.cancel();
    throw new FeedUnreadable('it’s over 5 MB');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > LIMIT_BYTES) throw new FeedUnreadable('it’s over 5 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

type Transport = (
  url: URL,
  address: string,
  signal: AbortSignal,
) => Promise<Response>;

/** The route tests answer DNS and the feed's host in memory, as
    `__TEST_FCM__` answers FCM. */
const seams = globalThis as {
  __TEST_RESOLVE__?: (host: string) => Promise<string[]>;
  __TEST_FEED__?: Transport;
};

const resolver = () =>
  seams.__TEST_RESOLVE__ ??
  (async (host: string) =>
    (await lookup(host, { all: true })).map((a) => a.address));

const transport = (): Transport => seams.__TEST_FEED__ ?? get;

/** One GET, connected to `address` whatever DNS says now, redirects not
    followed. */
const get: Transport = (url, address, signal) =>
  new Promise((done, fail) => {
    const req = request(
      url,
      {
        signal,
        headers: { accept: 'text/calendar, */*' },
        lookup: (_host, opts, cb) =>
          opts.all
            ? cb(null, [{ address, family: isIP(address) }])
            : cb(null, address, isIP(address)),
      },
      (res) => {
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers))
          if (typeof v === 'string') headers.set(k, v);
        const status = res.statusCode ?? 502;
        // A response with no body may not be given one.
        const empty = [204, 205, 304].includes(status);
        if (empty) res.resume();
        done(
          new Response(
            empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>),
            { status, headers },
          ),
        );
      },
    );
    req.on('error', fail);
    req.end();
  });
