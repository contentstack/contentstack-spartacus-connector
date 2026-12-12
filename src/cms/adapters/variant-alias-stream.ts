import {
  EMPTY,
  Observable,
  ReplaySubject,
  catchError,
  concat,
  defer,
  distinctUntilChanged,
  finalize,
  map,
  of,
} from 'rxjs';
import type { EntryAccessOptions } from '../../client/contentstack-client.service';
import {
  resolveVariantAliases,
  sanitizeVariantAliases,
} from '../../variants/variant-alias-resolver';

/**
 * The variant aliases an adapter combines with the active language and the
 * permissions.
 *
 * - No source (no `CONTENTSTACK_VARIANT_ALIASES` provider): emits `[]` at once,
 *   so the first CMS fetch is never delayed.
 * - Otherwise the source is subscribed exactly once per `load()`. Its first
 *   value is awaited, sanitized, and capped by `timeoutMs` (fail-open to `[]`);
 *   later values are then forwarded too, so an alias change re-runs the load
 *   like a language switch.
 * - Identical consecutive lists are emitted once, so repeating the same aliases
 *   does not re-fetch.
 *
 * Call it per `load()`, never cache it on a field: the aliases are arguments,
 * not state held by a root-provided adapter.
 */
export function variantAliasStream(
  source: Observable<string[]> | null | undefined,
  timeoutMs: number,
): Observable<string[]> {
  if (!source) {
    return of([]);
  }
  return defer(() => {
    // One subscription to the (possibly cold) source, fanned into a replaying
    // subject: the first-value leg and the later-changes leg both read from it,
    // so the source is never re-subscribed.
    const values = new ReplaySubject<string[]>(1);
    const link = source.subscribe(values);
    return concat(
      resolveVariantAliases(values, timeoutMs),
      values.pipe(
        map((aliases) => sanitizeVariantAliases(aliases)),
        catchError(() => EMPTY),
      ),
    ).pipe(
      distinctUntilChanged(sameAliases),
      finalize(() => link.unsubscribe()),
    );
  });
}

/**
 * Trailing client arguments for a page fetch: the access options (only when
 * gating is on) and the aliases (only when there are any). Empty when neither,
 * so the no-provider call stays exactly as it was.
 */
export function clientTail(
  access: EntryAccessOptions | undefined,
  aliases: string[],
): [EntryAccessOptions?, string[]?] {
  if (aliases.length) {
    return [access, aliases];
  }
  return access ? [access] : [];
}

/** Trailing client argument for a component fetch: the aliases, only when there are any. */
export function aliasTail(aliases: string[]): [string[]?] {
  return aliases.length ? [aliases] : [];
}

function sameAliases(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((alias, i) => alias === b[i]);
}
