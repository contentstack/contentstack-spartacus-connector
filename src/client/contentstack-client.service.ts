import {
  Inject,
  Injectable,
  PLATFORM_ID,
  StateKey,
  TransferState,
  isDevMode,
  makeStateKey,
} from '@angular/core';
import { isPlatformServer } from '@angular/common';
import { Observable, defer, from, of } from 'rxjs';
import { catchError, timeout } from 'rxjs/operators';
import contentstack, { QueryOperation, Region, type Stack } from '@contentstack/delivery-sdk';
import { LoggerService } from '@spartacus/core';
import { ContentstackConfig } from '../config/contentstack-config';
import { ContentstackRestrictionsService } from '../cms/access/contentstack-restrictions.service';
import { tagEntryTree } from '../live-preview/tag-entry-tree';
import {
  LivePreviewContext,
  isLivePreviewActive,
  readLivePreviewContext,
  regionHost,
} from '../live-preview/live-preview-gate';

/**
 * Access context threaded from the adapters so gated content is filtered BEFORE
 * it is written into SSR TransferState. Absent when access control
 * is off — in which case fetches behave and cache exactly as before.
 */
export interface EntryAccessOptions {
  /** Permission tokens the active user holds (see `ContentstackRestrictionsService`). */
  permissions: Set<string>;
  /**
   * When true, a root entry the user can't access is redacted to a tags-only stub
   * before caching (whole-entry gating). When false, only nested restricted
   * references are stripped and the root is kept.
   */
  gateRoot: boolean;
}
import { ContentstackCmsPageEntry, ContentstackEntry } from '../cms/model/contentstack.model';
import { sanitizeVariantAliases } from '../variants/variant-alias-resolver';
import { variantCacheKeySuffix } from '../variants/variant-cache-key';

/**
 * Stamp the queried content type on an entry fetched by uid. Contentstack only
 * adds `_content_type_uid` to *referenced* entries, so a direct query result
 * lacks it, and the component normalizer would resolve an empty typeCode and
 * skip the banner/carousel/navigation mapping (e.g. after a language switch,
 * when Spartacus reloads every mounted component by uid).
 */
function withContentType<T extends ContentstackEntry | undefined>(
  entry: T,
  contentTypeUid: string,
): T {
  if (entry && !entry._content_type_uid) {
    entry._content_type_uid = contentTypeUid;
  }
  return entry;
}

/**
 * The single seam between this library and Contentstack. Every network call to
 * the Delivery API goes through here, which lets us own three concerns in one
 * place:
 *
 *  1. **Auth + region** — builds the `@contentstack/delivery-sdk` stack once
 *     from `ContentstackConfig`.
 *  2. **SSR** — wraps each fetch in Angular `TransferState`, so content fetched
 *     during server-side rendering is serialized into the page and the browser
 *     does not re-fetch it on hydration (the one thing a third-party SDK loses
 *     versus Spartacus's native HttpClient — reclaimed here).
 *  3. **Resilience** — applies the configured timeout and converts failures to
 *     an empty result, so a slow/unreachable CMS never hangs the storefront.
 *
 * Adapters depend on this service, never on the SDK directly.
 */
@Injectable({ providedIn: 'root' })
export class ContentstackClientService {
  private _stack?: Stack;

  constructor(
    protected config: ContentstackConfig,
    protected transferState: TransferState,
    protected logger: LoggerService,
    protected restrictions: ContentstackRestrictionsService,
    @Inject(PLATFORM_ID) protected platformId: object,
  ) {}

  private _livePreviewActive?: boolean;

  /**
   * Whether Live Preview / Visual Builder is active for this app instance
   * (see {@link isLivePreviewActive}). Computed once: the conditions it reads
   * (config, build mode, iframe, bootstrap URL) don't change during a session.
   */
  get livePreviewActive(): boolean {
    if (this._livePreviewActive === undefined) {
      this._livePreviewActive = isLivePreviewActive(this.config.contentstack?.delivery);
    }
    return this._livePreviewActive;
  }

  /** Lazily build (and memoize) the Delivery SDK stack from config. */
  protected get stack(): Stack {
    if (this._stack) {
      return this._stack;
    }
    const delivery = this.config.contentstack?.delivery;
    if (!delivery?.apiKey || !delivery?.deliveryToken || !delivery?.environment) {
      throw new Error(
        '[ContentstackClientService] Missing Contentstack delivery credentials. ' +
          'Provide contentstack.delivery.{apiKey,deliveryToken,environment} via provideConfig().',
      );
    }
    // Live Preview exposes UNPUBLISHED draft content, so it only activates under
    // the shared rule in `isLivePreviewActive` (dev mode or an explicit preview
    // deployment flag, AND opened inside Visual Builder / Live Preview). Warn when
    // the config asks for it but the rule says no, so a misconfigured build is
    // visible instead of silently showing published content.
    const enableLivePreview = this.livePreviewActive;
    if (delivery.livePreview && !enableLivePreview) {
      if (!delivery.previewToken) {
        this.logger.warn(
          '[ContentstackClientService] Live Preview is enabled in config but no previewToken is set; ' +
            'serving published content.',
        );
      } else if (!isDevMode() && !delivery.livePreviewAllowInProduction) {
        this.logger.warn(
          '[ContentstackClientService] Live Preview is enabled in config but the app is running ' +
            'in production mode — refusing to activate it so unpublished draft content is not ' +
            'exposed to end users. For a dedicated preview deployment set ' +
            '`delivery.livePreviewAllowInProduction: true`.',
        );
      }
    }

    this._stack = contentstack.stack({
      apiKey: delivery.apiKey,
      deliveryToken: delivery.deliveryToken,
      environment: delivery.environment,
      region: delivery.region ?? Region.US,
      ...(delivery.branch ? { branch: delivery.branch } : {}),
      // Live Preview: when enabled, route through the preview host with
      // the preview token so draft content resolves. The Live Preview SDK
      // (passed this same stack as `stackSdk`) keeps `live_preview` (the hash)
      // in sync per edit, so queries pick up the entry being edited.
      ...(enableLivePreview
        ? {
            live_preview: {
              enable: true,
              preview_token: delivery.previewToken,
              host: delivery.previewHost ?? regionHost(delivery.region, 'preview'),
            },
          }
        : {}),
    });
    return this._stack;
  }

  /**
   * The underlying Delivery SDK stack instance.
   */
  get sdkStack(): Stack {
    return this.stack;
  }

  private _bootContext?: LivePreviewContext;

  /**
   * The Live Preview / Timeline context from the URL Visual Builder loaded the
   * storefront with. Captured once, at first use: Spartacus navigation rewrites
   * the URL, but a Timeline preview (`release_id`, `preview_timestamp`) must stay
   * in force for the whole session.
   */
  get livePreviewBootContext(): LivePreviewContext {
    if (!this._bootContext) {
      this._bootContext =
        typeof window !== 'undefined' ? readLivePreviewContext(window.location.search) : {};
    }
    return this._bootContext;
  }

  /**
   * Point the delivery stack at the draft being edited before a re-fetch
   * (delivery-sdk v4 `livePreviewQuery`): the current Live Preview hash plus the
   * Timeline context. Passing the Timeline keys matters: `livePreviewQuery`
   * DELETES the `release_id` / `preview_timestamp` headers when they're absent,
   * so forwarding only the hash would drop a Timeline preview on the first edit.
   * No-op when Live Preview isn't active or there is no hash.
   */
  applyLivePreviewContext(hash: string | undefined): void {
    if (!this.livePreviewActive) {
      return;
    }
    const boot = this.livePreviewBootContext;
    const live = hash || boot.live_preview;
    if (!live) {
      return;
    }
    // `livePreviewQuery` exists on the delivery-sdk v4 Stack at runtime; access
    // it defensively so the type stays resilient across SDK minor versions.
    const stack = this.stack as unknown as {
      livePreviewQuery?: (query: LivePreviewContext & { live_preview: string }) => void;
      config?: { live_preview?: { contentTypeUid?: string; entryUid?: string } };
    };
    // The Live Preview SDK (given `stackSdk`) keeps the entry being edited on the
    // stack config; prefer it over the boot URL, which only names the first entry.
    const current = stack.config?.live_preview;
    const query: LivePreviewContext & { live_preview: string } = { live_preview: live };
    const contentType = current?.contentTypeUid || boot.content_type_uid;
    const entry = current?.entryUid || boot.entry_uid;
    if (contentType) query.content_type_uid = contentType;
    if (entry) query.entry_uid = entry;
    // Timeline: only set when present, so a normal edit session never sends them.
    if (boot.preview_timestamp) query.preview_timestamp = boot.preview_timestamp;
    if (boot.release_id) query.release_id = boot.release_id;
    stack.livePreviewQuery?.(query);
  }

  /** @deprecated Use {@link applyLivePreviewContext}, which also keeps the Timeline context. */
  applyLivePreviewHash(hash: string | undefined): void {
    this.applyLivePreviewContext(hash);
  }

  protected get timeoutMs(): number {
    return this.config.contentstack?.timeoutMs ?? 10000;
  }

  /**
   * Whether Delivery API queries should request master-locale fallback for
   * entries that aren't localized in the active locale (`include_fallback`).
   * Only meaningful when a locale is actually resolved; see {@link resolveLocale}.
   */
  protected get includeFallback(): boolean {
    return this.config.contentstack?.includeFallback ?? false;
  }

  /**
   * Resolve a Spartacus site-language isocode (e.g. `en`) to the Contentstack
   * locale content is authored in (e.g. `en-us`) via `localeMapping`. Identity
   * fallback for unmapped codes; `undefined` in → `undefined` out (no `.locale()`
   * applied, so the stack serves its master locale — the pre-locale behavior).
   */
  protected resolveLocale(locale?: string): string | undefined {
    if (!locale) {
      return undefined;
    }
    return this.config.contentstack?.localeMapping?.[locale] ?? locale;
  }

  /**
   * Variant aliases for one fetch. Live Preview ignores app aliases (it serves
   * draft content, which is not variant-shaped here). Otherwise they are
   * sanitized at this boundary, so a direct caller is safe as well.
   */
  protected variantsFor(aliases?: readonly string[]): string[] {
    return this.livePreviewActive ? [] : sanitizeVariantAliases(aliases);
  }

  /**
   * Fetch a single CMS page entry by its URL slug.
   *
   * @param contentTypeUid the CMS page content type uid
   * @param slugField      the field holding the URL slug
   * @param slug           the route slug to match
   * @param includeRefs    reference fields to expand in the same call
   * @param locale         the active locale to resolve content in (optional)
   * @param aliases        variant aliases to request for this visitor (optional)
   */
  getPageBySlug(
    contentTypeUid: string,
    slugField: string,
    slug: string,
    includeRefs: string[] = [],
    locale?: string,
    access?: EntryAccessOptions,
    aliases?: readonly string[],
  ): Observable<ContentstackCmsPageEntry | undefined> {
    const csLocale = this.resolveLocale(locale);
    const variants = this.variantsFor(aliases);
    const base = `cs-page:${contentTypeUid}:${slugField}:${slug}:${csLocale ?? '*'}${this.restrictions.cacheKeySuffix(
      access?.permissions,
    )}`;
    const key = makeStateKey<ContentstackCmsPageEntry | undefined>(
      `${base}${variantCacheKeySuffix(variants)}`,
    );
    return this.withTransferState(
      key,
      (use) => {
        // `includeReference` lives on the Entries object (from `.entry()`), not on
        // the Query (from `.query()`), so apply it before building the query.
        let entries = this.stack.contentType(contentTypeUid).entry();
        if (includeRefs.length) {
          entries = entries.includeReference(includeRefs);
        }
        if (csLocale) {
          entries = entries.locale(csLocale);
          if (this.includeFallback) {
            entries = entries.includeFallback();
          }
        }
        if (use.length) {
          entries = entries.variants([...use]);
        }
        let query = entries.query();
        if (this.livePreviewActive) {
          query = query.addParams({ include_applied_variants: 'true' });
        }
        return query
          .where(slugField, QueryOperation.EQUALS, slug)
          .find<ContentstackCmsPageEntry>()
          .then((res) => {
            let entry = res?.entries?.[0];
            // Filter gated content BEFORE it is persisted to TransferState.
            if (entry && access) {
              entry = this.restrictions.sanitizeForTransfer(
                entry,
                access.permissions,
                access.gateRoot,
              );
            }
            if (entry && this.livePreviewActive) {
              this.tagForLivePreview(entry, contentTypeUid);
            }
            return entry;
          });
      },
      undefined,
      variants,
      base,
    );
  }

  /**
   * Fetch the shared "global slots" entry (header/footer/navigation shell) that
   * is merged into every page. Loads the entry with the given `title`, or the
   * first entry of the content type when no title is given (singleton case).
   */
  getGlobalSlots(
    contentTypeUid: string,
    title?: string,
    includeRefs: string[] = [],
    locale?: string,
    access?: EntryAccessOptions,
    aliases?: readonly string[],
  ): Observable<ContentstackCmsPageEntry | undefined> {
    const csLocale = this.resolveLocale(locale);
    const variants = this.variantsFor(aliases);
    const base = `cs-global:${contentTypeUid}:${title ?? '*'}:${csLocale ?? '*'}${this.restrictions.cacheKeySuffix(
      access?.permissions,
    )}`;
    const key = makeStateKey<ContentstackCmsPageEntry | undefined>(
      `${base}${variantCacheKeySuffix(variants)}`,
    );
    return this.withTransferState(
      key,
      (use) => {
        // Resolve the shell's component references inline (same as the page path),
        // else header/footer/nav components arrive as bare uid refs with no content.
        let entries = this.stack.contentType(contentTypeUid).entry();
        if (includeRefs.length) {
          entries = entries.includeReference(includeRefs);
        }
        if (csLocale) {
          entries = entries.locale(csLocale);
          if (this.includeFallback) {
            entries = entries.includeFallback();
          }
        }
        if (use.length) {
          entries = entries.variants([...use]);
        }
        let query = entries.query();
        if (this.livePreviewActive) {
          query = query.addParams({ include_applied_variants: 'true' });
        }
        if (title) {
          query.where('title', QueryOperation.EQUALS, title);
        }
        return query.find<ContentstackCmsPageEntry>().then((res) => {
          let entry = res?.entries?.[0];
          // Filter gated content on every fetch (before the SSR TransferState write,
          // and again on any client-side re-fetch) — the shell is gated like the
          // page. gateRoot is false: the shell entry itself is never hidden, only
          // its restricted nested components are stripped.
          if (entry && access) {
            entry = this.restrictions.sanitizeForTransfer(entry, access.permissions, false);
          }
          if (entry && this.livePreviewActive) {
            this.tagForLivePreview(entry, contentTypeUid);
          }
          return entry;
        });
      },
      undefined,
      variants,
      base,
    );
  }
  /*
   * Attach Contentstack Live Preview (CSLP) edit tags to a fetched page and its
   * resolved component entries (delegated to the pure {@link tagEntryTree}
   * helper), so Visual Builder can map on-page elements back to their entries
   * (component-to-entry navigation) and `csEditable` can bind per-field
   * `data-cslp` attributes. Only invoked when Live Preview is active, so
   * pure delivery builds are untouched.
   */
  protected tagForLivePreview(
    entry: ContentstackCmsPageEntry | ContentstackEntry,
    contentTypeUid: string,
  ): void {
    tagEntryTree(entry, contentTypeUid, entry.locale ?? 'en-us');
  }

  /**
   * Fetch a single component/module entry by uid.
   * @param includeRefs reference fields of the entry to expand in the same call
   * @param aliases     variant aliases to request for this visitor (optional)
   */
  getEntryByUid(
    contentTypeUid: string,
    uid: string,
    locale?: string,
    access?: EntryAccessOptions,
    includeRefs: string[] = [],
    aliases?: readonly string[],
  ): Observable<ContentstackEntry | undefined> {
    const csLocale = this.resolveLocale(locale);
    const variants = this.variantsFor(aliases);
    const base = `cs-entry:${contentTypeUid}:${uid}:${includeRefs.join(',')}:${csLocale ?? '*'}${this.restrictions.cacheKeySuffix(
      access?.permissions,
    )}`;
    const key = makeStateKey<ContentstackEntry | undefined>(
      `${base}${variantCacheKeySuffix(variants)}`,
    );
    return this.withTransferState(
      key,
      (use) => {
        let entry = this.stack.contentType(contentTypeUid).entry(uid);
        if (includeRefs.length) {
          entry = entry.includeReference(includeRefs);
        }
        if (csLocale) {
          entry = entry.locale(csLocale);
          if (this.includeFallback) {
            entry = entry.includeFallback();
          }
        }
        if (this.livePreviewActive) {
          entry = entry.addParams({ include_applied_variants: 'true' });
        }
        if (use.length) {
          entry = entry.variants([...use]);
        }
        return entry.fetch<ContentstackEntry>().then((e) => {
          let result = withContentType(e ?? undefined, contentTypeUid);
          // Filter gated content BEFORE it is persisted to TransferState.
          if (result && access) {
            result = this.restrictions.sanitizeForTransfer(
              result,
              access.permissions,
              access.gateRoot,
            );
          }
          // Tag standalone/adapter-loaded entries too (unresolved references,
          // per-uid reloads on a language switch), mirroring the page path — so a
          // component reaching an editable renderer through this fetch still
          // carries its `$` field-tag map and stays inline-editable in Visual
          // Builder. Only when live preview is on, so delivery builds are untouched.
          if (result && this.livePreviewActive) {
            this.tagForLivePreview(result, contentTypeUid);
          }
          return result;
        });
      },
      undefined,
      variants,
      base,
    );
  }

  /**
   * Fetch multiple component/module entries of one content type by their uids.
   * @param includeRefs reference fields of the entries to expand in the same call
   * @param aliases     variant aliases to request for this visitor (optional)
   */
  getEntriesByUids(
    contentTypeUid: string,
    uids: string[],
    locale?: string,
    access?: EntryAccessOptions,
    includeRefs: string[] = [],
    aliases?: readonly string[],
  ): Observable<ContentstackEntry[]> {
    if (!uids.length) {
      return of([]);
    }
    const csLocale = this.resolveLocale(locale);
    const variants = this.variantsFor(aliases);
    const base = `cs-entries:${contentTypeUid}:${[...uids].sort().join(',')}:${includeRefs.join(',')}:${csLocale ?? '*'}${this.restrictions.cacheKeySuffix(
      access?.permissions,
    )}`;
    const key = makeStateKey<ContentstackEntry[]>(`${base}${variantCacheKeySuffix(variants)}`);
    return this.withTransferState(
      key,
      (use) => {
        let entries = this.stack.contentType(contentTypeUid).entry();
        if (includeRefs.length) {
          entries = entries.includeReference(includeRefs);
        }
        if (csLocale) {
          entries = entries.locale(csLocale);
          if (this.includeFallback) {
            entries = entries.includeFallback();
          }
        }
        if (use.length) {
          entries = entries.variants([...use]);
        }
        let query = entries.query();
        if (this.livePreviewActive) {
          query = query.addParams({ include_applied_variants: 'true' });
        }
        return query
          .where('uid', QueryOperation.INCLUDES, uids)
          .find<ContentstackEntry>()
          .then((res) => {
            const list = (res?.entries ?? []).map((e) => withContentType(e, contentTypeUid));
            // Filter gated content BEFORE it is persisted to TransferState:
            // each restricted entry is redacted to a tags-only stub so the adapter
            // still counts it as "found" (no OCC refetch) without shipping content.
            const sanitized = access
              ? list.map((entry) =>
                  this.restrictions.sanitizeForTransfer(entry, access.permissions, access.gateRoot),
                )
              : list;
            // Tag adapter-loaded entries in preview so multi-uid reloads (e.g. a
            // language switch) keep their `$` field-tag map and stay editable in
            // Visual Builder — mirrors getEntryByUid and the page path.
            if (this.livePreviewActive) {
              sanitized.forEach((entry) => this.tagForLivePreview(entry, contentTypeUid));
            }
            return sanitized;
          });
      },
      // Failure fallback: an empty array, never `undefined` — the return type is
      // `ContentstackEntry[]` and callers (component adapter) flat-map the result,
      // so a failed batch must degrade to "no entries" (→ OCC/shell fallback),
      // not to a value that throws on `.map`/`.filter`.
      [],
      variants,
      base,
    );
  }

  /**
   * Wrap a Delivery API call in TransferState + timeout + failure fallback.
   *
   * On the browser, if the server already stored a result under `key`, it is
   * replayed from the DOM and the network is not touched. On the server, the
   * result is written into TransferState for the browser to pick up. The `defer`
   * ensures the SDK promise is created per-subscription, not eagerly.
   *
   * `factory` receives the variants to request. When there are any and the call
   * fails, it is retried once without them (same locale and fallback), so a bad
   * variant does not blank the content. `logKey` is the key without the variant
   * suffix: the log never carries alias values. Live Preview never reads
   * TransferState, so it always fetches draft content.
   */
  protected withTransferState<T>(
    key: StateKey<T>,
    factory: (variants: string[]) => Promise<T>,
    fallback?: T,
    variants: string[] = [],
    logKey = String(key),
  ): Observable<T> {
    if (!this.livePreviewActive && this.transferState.hasKey(key)) {
      const cached = this.transferState.get<T>(key, fallback as T);
      // Consume once on the browser so subsequent navigations fetch fresh.
      this.transferState.remove(key);
      return of(cached);
    }
    const isServer = isPlatformServer(this.platformId);
    const attempt = defer(() => from(factory(variants)));
    // The retry's error is the only one that can reach the log, and it was made
    // without variants, so it carries no alias value.
    const request = variants.length
      ? attempt.pipe(catchError(() => defer(() => from(factory([])))))
      : attempt;
    return request.pipe(
      timeout(this.timeoutMs),
      catchError((error) => {
        this.logger.error('[ContentstackClientService] Delivery API call failed', {
          key: logKey,
          error,
        });
        return of(fallback as T);
      }),
      // Persist server-fetched results for the browser to reuse on hydration.
      // (Applied via a tap-like map to keep types tight.)
      this.persistOnServer(key, isServer),
    );
  }

  /** rxjs operator that stores the emitted value into TransferState on the server. */
  private persistOnServer<T>(key: StateKey<T>, isServer: boolean) {
    return (source: Observable<T>): Observable<T> =>
      new Observable<T>((subscriber) =>
        source.subscribe({
          next: (value) => {
            if (isServer && value !== undefined) {
              this.transferState.set<T>(key, value);
            }
            subscriber.next(value);
          },
          error: (err) => subscriber.error(err),
          complete: () => subscriber.complete(),
        }),
      );
  }
}
