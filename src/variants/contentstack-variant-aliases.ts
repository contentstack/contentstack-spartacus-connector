import { InjectionToken } from '@angular/core';
import { Observable } from 'rxjs';

/**
 * Source of the Contentstack variant aliases to request for the current visitor
 * (e.g. an A/B bucket, a region or a persona). Provide it in the app to turn
 * variant-aware fetching on; with no provider nothing changes and the base
 * content is fetched.
 *
 * The first value is used. It is sanitized (invalid, duplicate and excess
 * aliases are dropped, app order is kept) and, if it does not arrive within
 * `variants.resolverTimeoutMs`, the connector falls back to base content.
 *
 * ```ts
 * { provide: CONTENTSTACK_VARIANT_ALIASES, useValue: of(['beta']) }
 * ```
 */
export const CONTENTSTACK_VARIANT_ALIASES = new InjectionToken<Observable<string[]>>(
  'CONTENTSTACK_VARIANT_ALIASES',
);
