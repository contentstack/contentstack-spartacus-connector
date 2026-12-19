import { Injectable } from '@angular/core';
// Type only: the SDK itself is loaded on demand, see `init`.
import type ContentstackLivePreview from '@contentstack/live-preview-utils';
import { addEditableTags, type EntryModel } from '@contentstack/utils';
import { allowedMessageOrigins, installContentstackMessageFilter } from './message-origin-filter';

// `IInitData`/`OnEntryChangeCallback`/`OnEntryChangeCallbackUID`/`OnEntryChangeConfig`
// are internal types used by the SDK's own signatures but not re-exported from
// its public entry point — derive them structurally from the real, installed
// `ContentstackLivePreview.init`/`.onEntryChange` signatures instead of
// guessing at (or duplicating) unexported internal type names.
type InitConfig = Parameters<typeof ContentstackLivePreview.init>[0];
type OnEntryChangeCallback = Parameters<typeof ContentstackLivePreview.onEntryChange>[0];
type OnEntryChangeConfig = Parameters<typeof ContentstackLivePreview.onEntryChange>[1];
type OnEntryChangeCallbackUID = ReturnType<typeof ContentstackLivePreview.onEntryChange>;

/** The parts of the Live Preview SDK this service uses. */
export type LivePreviewSdk = Pick<
  typeof ContentstackLivePreview,
  'init' | 'onEntryChange' | 'hash'
>;

/**
 * Thin wrapper around Contentstack's real Live Preview / Visual Builder SDK
 * (`@contentstack/live-preview-utils`), designed directly against its own
 * documented contract. Mirrors the `kickstart-angular` precedent's init shape
 * (`ContentstackLivePreview.init({ mode: 'builder', ssr: false, stackDetails })`).
 *
 * Key divergence worth flagging: Contentstack's `onEntryChange(callback)` is a
 * single GLOBAL listener with no arguments — unlike a per-entry subscribe
 * model, the callback is responsible for re-fetching whatever it needs itself
 * (matches `kickstart-angular`'s `getEntryByUrl` re-fetch-on-change pattern).
 * There is no "subscribe to just this component" primitive here.
 *
 * The SDK is imported on demand, in `init`, for two reasons (DX-36099):
 *  - the origin filter has to be in place first (see `message-origin-filter`);
 *  - pages without Live Preview never download or run it.
 */
@Injectable({ providedIn: 'root' })
export class ContentstackAngularService {
  private initialized = false;
  private sdk: LivePreviewSdk | undefined;
  private sdkReady: Promise<LivePreviewSdk | undefined> = Promise.resolve(undefined);

  init(config: {
    apiKey: string;
    environment: string;
    branch: string;
    locale: string;
    ssr?: boolean;
    mode?: 'builder' | 'preview';
    // The delivery SDK stack instance — passed so the SDK keeps the live
    // preview hash synced into `stackSdk.config.live_preview` on each edit.
    stackSdk?: unknown;
    // Host of the Contentstack app running Visual Builder (defaults handled by
    // the SDK); set for non-default regions/hosts.
    clientUrlHost?: string;
    // Floating "Edit" button behavior (kickstart parity: hidden outside the
    // Live Preview portal so a framed-but-not-editing view stays clean).
    editButton?: { enable: boolean; exclude?: string[] };
  }): void {
    if (this.initialized) {
      return;
    }
    this.initialized = true;

    // Before the SDK is imported: browsers call `window` listeners in the order
    // they were added, so the filter has to be there first.
    installContentstackMessageFilter(
      allowedMessageOrigins(
        config.clientUrlHost ?? 'app.contentstack.com',
        typeof window !== 'undefined' ? window.location.origin : undefined,
      ),
    );

    const initConfig = {
      ssr: config.ssr ?? false,
      mode: config.mode ?? 'builder',
      stackDetails: {
        apiKey: config.apiKey,
        environment: config.environment,
        branch: config.branch,
        locale: config.locale,
      },
      ...(config.stackSdk ? { stackSdk: config.stackSdk } : {}),
      ...(config.clientUrlHost ? { clientUrlParams: { host: config.clientUrlHost } } : {}),
      ...(config.editButton ? { editButton: config.editButton } : {}),
    } as InitConfig;

    this.sdkReady = this.loadSdk()
      .then((sdk) => {
        sdk.init(initConfig);
        this.sdk = sdk;
        return sdk;
      })
      .catch((error: unknown) => {
        console.error('[Contentstack] Live Preview could not start:', error);
        return undefined;
      });
  }

  /** Import the Live Preview SDK (its own chunk, downloaded only for Live Preview). */
  protected loadSdk(): Promise<LivePreviewSdk> {
    return import('@contentstack/live-preview-utils').then((module) => module.default);
  }

  /**
   * Registers a single global re-fetch callback for the whole live-preview
   * session. There is no per-component subscribe/unsubscribe pair here (see
   * class doc) — callers are expected to re-fetch and re-render on trigger.
   *
   * Call it after `init`. The callback is registered once the SDK has loaded;
   * the promise gives the SDK's callback id, or `undefined` if the SDK was
   * never started or failed to load.
   */
  async onEntryChange(
    callback: OnEntryChangeCallback,
    config?: OnEntryChangeConfig,
  ): Promise<OnEntryChangeCallbackUID | undefined> {
    const sdk = await this.sdkReady;
    return sdk?.onEntryChange(callback, config);
  }

  /**
   * The current Live Preview hash (set by Visual Builder for the entry being
   * edited). Empty outside a preview session. Applied to the delivery stack via
   * `livePreviewQuery` before a re-fetch so draft content resolves.
   */
  get hash(): string {
    return this.sdk?.hash ?? '';
  }

  /**
   * Mutates `entry` in place, attaching a `$` property mapping each field uid
   * to its `data-cslp` tag object (`entry.$.title['data-cslp']`, etc.) —
   * wraps `@contentstack/utils`'s `addEditableTags` (a separate real package
   * from `@contentstack/live-preview-utils`).
   */
  addEditableTags(entry: EntryModel, contentTypeUid: string, locale: string): void {
    addEditableTags(entry, contentTypeUid, true, locale);
  }
}
