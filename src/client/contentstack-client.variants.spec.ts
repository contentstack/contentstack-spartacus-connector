import { firstValueFrom } from 'rxjs';
import { ContentstackClientService } from './contentstack-client.service';

/**
 * Pure-logic spec (no TestBed) for variant-aware Delivery fetches: the aliases
 * argument, `.variants()` on the same query as `.locale()`/`.includeFallback()`,
 * the cache-key suffix, the retry without variants, and the Live Preview rules.
 */

interface Attempt {
  kind: 'find' | 'fetch';
  /** Builder calls made on this query, in order. */
  calls: string[];
  variants?: string | string[];
  locale?: string;
  fallback: boolean;
  params: Record<string, string | number | string[]>;
}

interface Recorder {
  attempts: Attempt[];
  hasKey: string[];
  read: string[];
  warn: jest.Mock;
  error: jest.Mock;
}

interface ClientOpts {
  livePreview?: boolean;
  includeFallback?: boolean;
  timeoutMs?: number;
  /** Reject every attempt that requests variants, with a message naming the alias. */
  failWithVariants?: boolean;
  /** Reject every attempt, whatever it requests. */
  failAll?: boolean;
  /** Never settle, to exercise the timeout. */
  hang?: boolean;
}

function makeStack(opts: ClientOpts, rec: Recorder) {
  const newBuilder = () => {
    const calls: string[] = [];
    const state: Omit<Attempt, 'kind'> = { calls, fallback: false, params: {} };
    const run = (kind: Attempt['kind']): Promise<unknown> => {
      rec.attempts.push({ ...state, calls: [...calls], params: { ...state.params }, kind });
      if (opts.hang) return new Promise(() => undefined);
      if (opts.failWithVariants && state.variants) {
        return Promise.reject(new Error(`variant ${String(state.variants)} is not published`));
      }
      if (opts.failAll) {
        return Promise.reject(
          new Error(state.variants ? `variant ${String(state.variants)} failed` : 'upstream down'),
        );
      }
      const entry = { uid: 'blt1' };
      return Promise.resolve(kind === 'find' ? { entries: [entry] } : entry);
    };
    const builder = {
      entry: () => (calls.push('entry'), builder),
      query: () => (calls.push('query'), builder),
      where: () => (calls.push('where'), builder),
      includeReference: () => (calls.push('includeReference'), builder),
      locale: (locale: string) => (calls.push('locale'), (state.locale = locale), builder),
      includeFallback: () => (calls.push('includeFallback'), (state.fallback = true), builder),
      variants: (variants: string | string[]) => (
        calls.push('variants'),
        (state.variants = variants),
        builder
      ),
      addParams: (params: Record<string, string | number | string[]>) => (
        calls.push('addParams'),
        Object.assign(state.params, params),
        builder
      ),
      find: () => run('find'),
      fetch: () => run('fetch'),
    };
    return builder;
  };
  return { contentType: () => ({ entry: () => newBuilder() }) };
}

function makeClient(opts: ClientOpts = {}) {
  const rec: Recorder = {
    attempts: [],
    hasKey: [],
    read: [],
    warn: jest.fn(),
    error: jest.fn(),
  };
  const transferState = {
    hasKey: (key: string) => (rec.hasKey.push(key), false),
    get: (key: string, fallback: unknown) => (rec.read.push(key), fallback),
    set: () => undefined,
    remove: () => undefined,
  };
  const config = {
    contentstack: { includeFallback: opts.includeFallback ?? false, timeoutMs: opts.timeoutMs },
  };
  const client = new ContentstackClientService(
    config as never,
    transferState as never,
    { warn: rec.warn, error: rec.error } as never,
    { cacheKeySuffix: () => '' } as never,
    'browser',
  );
  const internals = client as unknown as { _livePreviewActive: boolean; _stack: unknown };
  internals._livePreviewActive = opts.livePreview ?? false;
  internals._stack = makeStack(opts, rec);
  return { client, rec };
}

const page = (client: ContentstackClientService, locale = 'en-us', aliases?: readonly string[]) =>
  firstValueFrom(client.getPageBySlug('page_type', 'url', '/home', [], locale, undefined, aliases));
const global = (client: ContentstackClientService, locale = 'en-us', aliases?: readonly string[]) =>
  firstValueFrom(client.getGlobalSlots('global_shell', 'Header', [], locale, undefined, aliases));
const entry = (client: ContentstackClientService, locale = 'en-us', aliases?: readonly string[]) =>
  firstValueFrom(client.getEntryByUid('banner', 'blt1', locale, undefined, [], aliases));
const entries = (
  client: ContentstackClientService,
  locale = 'en-us',
  aliases?: readonly string[],
) => firstValueFrom(client.getEntriesByUids('banner', ['blt1'], locale, undefined, [], aliases));

const FETCHES = { page, global, entry, entries };

describe('ContentstackClientService variant-aware fetches', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('with no provider or an empty list', () => {
    const BASE_KEYS = {
      page: 'cs-page:page_type:url:/home:en-us',
      global: 'cs-global:global_shell:Header:en-us',
      entry: 'cs-entry:banner:blt1::en-us',
      entries: 'cs-entries:banner:blt1::en-us',
    };

    it.each([
      ['undefined', undefined],
      ['an empty list', []],
    ])("keeps today's keys byte-identical and never calls .variants() (%s)", async (_, aliases) => {
      const { client, rec } = makeClient();
      await page(client, 'en-us', aliases);
      await global(client, 'en-us', aliases);
      await entry(client, 'en-us', aliases);
      await entries(client, 'en-us', aliases);

      expect(rec.hasKey).toEqual([
        BASE_KEYS.page,
        BASE_KEYS.global,
        BASE_KEYS.entry,
        BASE_KEYS.entries,
      ]);
      expect(rec.attempts.every((a) => !a.calls.includes('variants'))).toBe(true);
      expect(rec.attempts.every((a) => Object.keys(a.params).length === 0)).toBe(true);
    });
  });

  describe('with aliases', () => {
    it('calls .variants() on all four fetches, in the app order', async () => {
      const { client, rec } = makeClient();
      const aliases = ['zeta', 'alpha'];
      await page(client, 'en-us', aliases);
      await global(client, 'en-us', aliases);
      await entry(client, 'en-us', aliases);
      await entries(client, 'en-us', aliases);

      expect(rec.attempts.map((a) => a.variants)).toEqual([
        ['zeta', 'alpha'],
        ['zeta', 'alpha'],
        ['zeta', 'alpha'],
        ['zeta', 'alpha'],
      ]);
    });

    it('carries a variant suffix on every key, in app order', async () => {
      const { client, rec } = makeClient();
      await page(client, 'en-us', ['zeta', 'alpha']);
      await entries(client, 'en-us', ['zeta', 'alpha']);
      expect(rec.hasKey).toEqual([
        'cs-page:page_type:url:/home:en-us:variants=zeta|alpha',
        'cs-entries:banner:blt1::en-us:variants=zeta|alpha',
      ]);
    });

    it('keys differ for two orders of the same set and for different sets', async () => {
      const { client, rec } = makeClient();
      await page(client, 'en-us', ['a', 'b']);
      await page(client, 'en-us', ['b', 'a']);
      await page(client, 'en-us', ['a']);
      expect(new Set(rec.hasKey).size).toBe(3);
    });

    it('sanitizes at the client boundary: drops duplicates and invalid aliases, keeps order', async () => {
      const { client, rec } = makeClient();
      await page(client, 'en-us', ['b', 'b', 'bad value', 'a']);
      expect(rec.attempts[0].variants).toEqual(['b', 'a']);
      expect(rec.hasKey[0]).toBe('cs-page:page_type:url:/home:en-us:variants=b|a');
      expect(console.warn).toHaveBeenCalledTimes(1);
    });

    it('caps the list at 20 aliases', async () => {
      const { client, rec } = makeClient();
      const aliases = Array.from({ length: 25 }, (_, i) => `v${i}`);
      await page(client, 'en-us', aliases);
      expect(rec.attempts[0].variants).toEqual(aliases.slice(0, 20));
    });

    it('gives base content, with no .variants() call, when every alias is invalid', async () => {
      const { client, rec } = makeClient();
      await page(client, 'en-us', ['bad value', 'sl/ash']);
      expect(rec.hasKey).toEqual(['cs-page:page_type:url:/home:en-us']);
      expect(rec.attempts[0].calls).not.toContain('variants');
    });

    it.each([
      ['authored', 'en-us'],
      ['fallback', 'de'],
    ])(
      'requests the variants on the same query as the locale and the fallback (%s locale)',
      async (_, locale) => {
        const { client, rec } = makeClient({ includeFallback: true });
        await page(client, locale, ['beta']);
        await entry(client, locale, ['beta']);
        expect(rec.attempts).toHaveLength(2);
        for (const attempt of rec.attempts) {
          expect(attempt.calls).toEqual(
            expect.arrayContaining(['locale', 'includeFallback', 'variants']),
          );
          expect(attempt.locale).toBe(locale);
          expect(attempt.fallback).toBe(true);
          expect(attempt.variants).toEqual(['beta']);
        }
      },
    );

    it('keys differ per locale for the same aliases (TC-27)', async () => {
      const { client, rec } = makeClient();
      await entries(client, 'en-us', ['beta']);
      await entries(client, 'de', ['beta']);
      expect(rec.hasKey[0]).not.toBe(rec.hasKey[1]);
    });
  });

  describe('when the variant fetch fails', () => {
    it('retries once without variants, keeping the locale and the fallback', async () => {
      const { client, rec } = makeClient({ includeFallback: true, failWithVariants: true });
      const result = await page(client, 'de', ['beta']);

      expect(result).toEqual({ uid: 'blt1' });
      expect(rec.attempts).toHaveLength(2);
      const [first, retry] = rec.attempts;
      expect(first.variants).toEqual(['beta']);
      expect(retry.variants).toBeUndefined();
      expect(retry.calls).toEqual(expect.arrayContaining(['locale', 'includeFallback']));
      expect(retry.locale).toBe('de');
      expect(retry.fallback).toBe(true);
      expect(rec.error).not.toHaveBeenCalled();
    });

    it('falls back to base content after one error log line that carries no alias value', async () => {
      const { client, rec } = makeClient({ failAll: true });
      const result = await entries(client, 'en-us', ['secretAlias']);

      expect(result).toEqual([]);
      expect(rec.attempts).toHaveLength(2);
      expect(rec.error).toHaveBeenCalledTimes(1);
      const [message, context] = rec.error.mock.calls[0];
      expect(message).toBe('[ContentstackClientService] Delivery API call failed');
      expect(context.key).toBe('cs-entries:banner:blt1::en-us');
      expect(context.error.message).toBe('upstream down');
      expect(JSON.stringify(rec.error.mock.calls)).not.toContain('secretAlias');
    });

    it('never logs the variant attempt error, so an alias it echoes stays out of the log', async () => {
      const { client, rec } = makeClient({ failWithVariants: true });
      const result = await page(client, 'en-us', ['secretAlias']);
      expect(result).toEqual({ uid: 'blt1' });
      expect(rec.error).not.toHaveBeenCalled();
    });

    it('falls back after the configured timeout when the fetch hangs', async () => {
      const { client, rec } = makeClient({ hang: true, timeoutMs: 5 });
      const result = await page(client, 'en-us', ['beta']);
      expect(result).toBeUndefined();
      expect(rec.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('with Live Preview active', () => {
    it('ignores app aliases: no .variants(), and TransferState is never read', async () => {
      const { client, rec } = makeClient({ livePreview: true });
      await page(client, 'en-us', ['beta']);
      await global(client, 'en-us', ['beta']);
      await entry(client, 'en-us', ['beta']);
      await entries(client, 'en-us', ['beta']);

      expect(rec.attempts.every((a) => !a.calls.includes('variants'))).toBe(true);
      expect(rec.hasKey).toEqual([]);
      expect(rec.read).toEqual([]);
    });

    it('adds include_applied_variants=true to every page, component and slot query', async () => {
      const { client, rec } = makeClient({ livePreview: true });
      await page(client, 'en-us');
      await global(client, 'en-us');
      await entry(client, 'en-us');
      await entries(client, 'en-us');

      expect(rec.attempts).toHaveLength(4);
      for (const attempt of rec.attempts) {
        expect(attempt.params).toEqual({ include_applied_variants: 'true' });
      }
    });

    it('adds no extra parameter when Live Preview is off, with or without aliases', async () => {
      const { client, rec } = makeClient();
      await page(client, 'en-us', ['beta']);
      expect(rec.attempts[0].params).toEqual({});
    });

    it.each(Object.keys(FETCHES) as (keyof typeof FETCHES)[])(
      'applies include_applied_variants on %s',
      async (name) => {
        const { client, rec } = makeClient({ livePreview: true });
        await FETCHES[name](client);
        expect(rec.attempts[0].params).toEqual({ include_applied_variants: 'true' });
      },
    );
  });
});
