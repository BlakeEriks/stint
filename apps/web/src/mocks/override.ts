import { delay, http, type HttpResponseResolver } from 'msw';
import { handlers } from './handlers';
import { fail } from './respond';
import { isStallable, type Stallable } from './supabase';

type Key = keyof typeof handlers;

/** The handler at `key`, answering with `resolver` instead. */
function override(key: Key, resolver: HttpResponseResolver) {
  const { method, path } = handlers[key].info;
  const verb = String(method).toLowerCase() as 'get';
  return [key, http[verb](path, resolver)] as const;
}

/** These endpoints answer 500, so a story shows what the screen does then. */
export function failing(...keys: Key[]) {
  return {
    msw: {
      handlers: Object.fromEntries(
        keys.map((key) => override(key, () => fail('INTERNAL'))),
      ),
    },
  };
}

/**
 * These calls never answer, so a story shows a press still pending. The
 * preview judges the story with one request still open per key, so a key
 * whose endpoint the screen calls twice is listed twice. A `STALLABLE` key
 * is a Supabase auth call, not `/api/v1`.
 */
export function stalled(...keys: (Key | Stallable)[]) {
  const api = keys.filter((key): key is Key => !isStallable(key));
  return {
    stalled: keys,
    msw: {
      handlers: Object.fromEntries(
        api.map((key) => override(key, () => delay('infinite'))),
      ),
    },
  };
}

/**
 * `stalled()` for one endpoint whose other calls must still answer: the
 * request `held` picks never does, and the rest get the real answer through
 * msw's public `run()`.
 */
export function stalledWhen(
  key: Key,
  held: (
    info: Parameters<HttpResponseResolver>[0],
  ) => boolean | Promise<boolean>,
) {
  const handler = handlers[key];
  return {
    stalled: [key],
    msw: {
      handlers: Object.fromEntries([
        override(key, async (info) => {
          if (await held(info)) await delay('infinite');
          const { request, requestId } = info;
          return (await handler.run({ request, requestId }))?.response;
        }),
      ]),
    },
  };
}
