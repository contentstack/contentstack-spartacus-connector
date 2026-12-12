import { Observable, Subject, defer, map, of, throwError, timer } from 'rxjs';
import { ContentstackCmsPageAdapter } from './contentstack-cms-page.adapter';
import { ContentstackCmsComponentAdapter } from './contentstack-cms-component.adapter';
import { ContentstackRestrictionsService } from '../access/contentstack-restrictions.service';
import { ContentstackComponentTypeRegistry } from '../model/contentstack-component-type.registry';

/**
 * Pure-logic spec (no TestBed) for the variant-alias wiring of both CMS adapters:
 * the first alias value gates the first CMS fetch (capped by the resolver
 * timeout), an alias change re-runs the load, identical aliases do not, and
 * aliases travel as arguments so two adapters never share them.
 */

function pageAdapter(aliases$: Observable<string[]> | null, cs: Record<string, unknown> = {}) {
  const client = {
    getPageBySlug: jest.fn().mockReturnValue(of(undefined)),
    getGlobalSlots: jest.fn().mockReturnValue(of(undefined)),
  };
  const config = {
    contentstack: {
      cmsPageContentType: 'content_page',
      slugField: 'url',
      includeReferences: [] as string[],
      occFallback: false,
      ...cs,
    },
  };
  const adapter = new ContentstackCmsPageAdapter(
    client as never,
    { convert: jest.fn(), buildStructure: jest.fn() } as never,
    config as never,
    { getActive: () => of('en') } as never,
    { load: jest.fn().mockReturnValue(of(undefined)) } as never,
    new ContentstackRestrictionsService(config as never),
    of(undefined),
    aliases$ as never,
  );
  return { adapter, client };
}

function componentAdapter(aliases$: Observable<string[]> | null, cs: Record<string, unknown> = {}) {
  const client = {
    getEntryByUid: jest.fn().mockReturnValue(of(undefined)),
    getEntriesByUids: jest.fn().mockReturnValue(of([])),
  };
  const config = {
    contentstack: { componentContentType: 'cms_component', occFallback: false, ...cs },
  };
  const adapter = new ContentstackCmsComponentAdapter(
    client as never,
    { convert: jest.fn((e: { uid: string }) => ({ uid: e.uid })) } as never,
    config as never,
    { warn: jest.fn() } as never,
    { getActive: () => of('en') } as never,
    {
      load: jest.fn().mockReturnValue(of({ uid: 'occ' })),
      findComponentsByIds: jest.fn(),
    } as never,
    new ContentstackRestrictionsService(config as never),
    new ContentstackComponentTypeRegistry(),
    of(undefined),
    aliases$ as never,
  );
  return { adapter, client };
}

const ctx = (id: string) => ({ id }) as never;

describe('variant aliases in the CMS adapters', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('component adapter', () => {
    it('re-fetches on an alias change and not on a repeat', () => {
      const source = new Subject<string[]>();
      const { adapter, client } = componentAdapter(source);
      adapter.load('banner1', ctx('about')).subscribe();

      source.next(['a']);
      source.next(['a']);
      expect(client.getEntryByUid).toHaveBeenCalledTimes(1);

      source.next(['b']);
      expect(client.getEntryByUid).toHaveBeenCalledTimes(2);
      expect(client.getEntryByUid).toHaveBeenLastCalledWith(
        'cms_component',
        'banner1',
        'en',
        undefined,
        [],
        ['b'],
      );
    });

    it('falls back after 1500 ms of silence, or after a custom resolverTimeoutMs', () => {
      const silent = componentAdapter(new Subject<string[]>());
      silent.adapter.load('banner1', ctx('about')).subscribe();
      jest.advanceTimersByTime(1499);
      expect(silent.client.getEntryByUid).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(silent.client.getEntryByUid).toHaveBeenCalledWith(
        'cms_component',
        'banner1',
        'en',
        undefined,
        [],
      );

      const custom = componentAdapter(new Subject<string[]>(), {
        variants: { resolverTimeoutMs: 300 },
      });
      custom.adapter.load('banner1', ctx('about')).subscribe();
      jest.advanceTimersByTime(299);
      expect(custom.client.getEntryByUid).not.toHaveBeenCalled();
      jest.advanceTimersByTime(1);
      expect(custom.client.getEntryByUid).toHaveBeenCalledTimes(1);
    });

    it('never shares aliases between two adapters built with different providers (TC-8)', () => {
      const first = componentAdapter(of(['alpha']));
      const second = componentAdapter(of(['beta']));
      first.adapter.load('banner1', ctx('about')).subscribe();
      second.adapter.load('banner1', ctx('about')).subscribe();

      expect(first.client.getEntryByUid).toHaveBeenCalledWith(
        'cms_component',
        'banner1',
        'en',
        undefined,
        [],
        ['alpha'],
      );
      expect(second.client.getEntryByUid).toHaveBeenCalledWith(
        'cms_component',
        'banner1',
        'en',
        undefined,
        [],
        ['beta'],
      );
    });

    it('fetches at once, with no alias argument, when no provider is set', () => {
      const { adapter, client } = componentAdapter(null);
      adapter.load('banner1', ctx('about')).subscribe();
      expect(client.getEntryByUid).toHaveBeenCalledTimes(1);
      expect(client.getEntryByUid).toHaveBeenCalledWith(
        'cms_component',
        'banner1',
        'en',
        undefined,
        [],
      );
    });

    it('passes the aliases to the batch fetch of findComponentsByIds too', () => {
      const { adapter, client } = componentAdapter(of(['beta']));
      adapter.findComponentsByIds(['banner1'], ctx('about')).subscribe();
      expect(client.getEntriesByUids).toHaveBeenCalledWith(
        'cms_component',
        ['banner1'],
        'en',
        undefined,
        [],
        ['beta'],
      );
    });

    it('waits for the first alias value (emitted at 200 ms) before the first fetch', () => {
      const { adapter, client } = componentAdapter(timer(200).pipe(map(() => ['beta'])));
      adapter.load('banner1', ctx('about')).subscribe();

      jest.advanceTimersByTime(199);
      expect(client.getEntryByUid).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(client.getEntryByUid).toHaveBeenCalledWith(
        'cms_component',
        'banner1',
        'en',
        undefined,
        [],
        ['beta'],
      );
    });
  });

  describe('source subscriptions', () => {
    it('subscribes a cold alias source exactly once per load, and later values still re-fetch', () => {
      const live = new Subject<string[]>();
      let subscriptions = 0;
      const cold = defer(() => {
        subscriptions++;
        return live;
      });

      const page = pageAdapter(cold);
      page.adapter.load(ctx('about')).subscribe();
      live.next(['a']);
      expect(subscriptions).toBe(1);
      expect(page.client.getPageBySlug).toHaveBeenCalledTimes(1);

      live.next(['b']);
      expect(subscriptions).toBe(1);
      expect(page.client.getPageBySlug).toHaveBeenCalledTimes(2);

      const component = componentAdapter(cold);
      component.adapter.load('banner1', ctx('about')).subscribe();
      live.next(['c']);
      expect(subscriptions).toBe(2);
      expect(component.client.getEntryByUid).toHaveBeenCalledTimes(1);

      live.next(['d']);
      expect(subscriptions).toBe(2);
      expect(component.client.getEntryByUid).toHaveBeenCalledTimes(2);
    });

    it('passes the aliases to the global-slots fetch as well', () => {
      const { adapter, client } = pageAdapter(of(['beta']), {
        globalSlots: { contentType: 'global_slots', title: 'Global' },
      });
      adapter.load(ctx('about')).subscribe();
      expect(client.getGlobalSlots).toHaveBeenCalledWith(
        'global_slots',
        'Global',
        expect.any(Array),
        'en',
        undefined,
        ['beta'],
      );
    });
  });

  describe('page adapter', () => {
    it('fetches at once, with no alias argument, when no provider is set', () => {
      const { adapter, client } = pageAdapter(null);
      adapter.load(ctx('about')).subscribe();
      expect(client.getPageBySlug).toHaveBeenCalledTimes(1);
      expect(client.getPageBySlug).toHaveBeenCalledWith('content_page', 'url', 'about', [], 'en');
    });

    it('never shares aliases between two adapters built with different providers (TC-8)', () => {
      const first = pageAdapter(of(['alpha']));
      const second = pageAdapter(of(['beta']));
      const bare = pageAdapter(null);

      first.adapter.load(ctx('about')).subscribe();
      second.adapter.load(ctx('about')).subscribe();
      bare.adapter.load(ctx('about')).subscribe();

      expect(first.client.getPageBySlug).toHaveBeenCalledWith(
        'content_page',
        'url',
        'about',
        [],
        'en',
        undefined,
        ['alpha'],
      );
      expect(second.client.getPageBySlug).toHaveBeenCalledWith(
        'content_page',
        'url',
        'about',
        [],
        'en',
        undefined,
        ['beta'],
      );
      expect(bare.client.getPageBySlug).toHaveBeenCalledWith(
        'content_page',
        'url',
        'about',
        [],
        'en',
      );
    });

    it('re-fetches when the aliases change, and not when they repeat', () => {
      const source = new Subject<string[]>();
      const { adapter, client } = pageAdapter(source);
      adapter.load(ctx('about')).subscribe();

      source.next(['a']);
      expect(client.getPageBySlug).toHaveBeenCalledTimes(1);

      source.next(['a']);
      expect(client.getPageBySlug).toHaveBeenCalledTimes(1);

      source.next(['b', 'a']);
      expect(client.getPageBySlug).toHaveBeenCalledTimes(2);
      expect(client.getPageBySlug).toHaveBeenLastCalledWith(
        'content_page',
        'url',
        'about',
        [],
        'en',
        undefined,
        ['b', 'a'],
      );
    });

    it('caps the wait at a custom contentstack.variants.resolverTimeoutMs', () => {
      const { adapter, client } = pageAdapter(new Subject<string[]>(), {
        variants: { resolverTimeoutMs: 300 },
      });
      adapter.load(ctx('about')).subscribe();

      jest.advanceTimersByTime(299);
      expect(client.getPageBySlug).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(client.getPageBySlug).toHaveBeenCalledWith('content_page', 'url', 'about', [], 'en');
    });

    it('fetches base content at once when the source errors', () => {
      const { adapter, client } = pageAdapter(throwError(() => new Error('boom')));
      adapter.load(ctx('about')).subscribe();
      expect(client.getPageBySlug).toHaveBeenCalledWith('content_page', 'url', 'about', [], 'en');
    });

    it('fetches base content after the 1500 ms default when the source stays silent', () => {
      const { adapter, client } = pageAdapter(new Subject<string[]>());
      adapter.load(ctx('about')).subscribe();

      jest.advanceTimersByTime(1499);
      expect(client.getPageBySlug).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(client.getPageBySlug).toHaveBeenCalledWith('content_page', 'url', 'about', [], 'en');
    });

    it('waits for the first alias value (emitted at 200 ms) before the first CMS fetch', () => {
      const { adapter, client } = pageAdapter(timer(200).pipe(map(() => ['beta'])));
      adapter.load(ctx('about')).subscribe();

      jest.advanceTimersByTime(199);
      expect(client.getPageBySlug).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(client.getPageBySlug).toHaveBeenCalledTimes(1);
      expect(client.getPageBySlug).toHaveBeenCalledWith(
        'content_page',
        'url',
        'about',
        [],
        'en',
        undefined,
        ['beta'],
      );
    });
  });
});
