import { Observable, catchError, defaultIfEmpty, map, of, take, timeout } from 'rxjs';

/** Default wait for the variant-aliases source before failing open to base content. */
export const DEFAULT_VARIANT_RESOLVER_TIMEOUT_MS = 1500;

const MAX_ALIASES = 20;
const ALIAS_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * Validates and normalizes an app-supplied alias list: keeps valid aliases in
 * app order, removes duplicates (first occurrence wins), and caps the result at
 * 20. Anything dropped is reported with ONE warning per call, as counts only, so
 * alias values never reach the logs.
 */
export function sanitizeVariantAliases(
  aliases: readonly string[] | null | undefined,
  warn: (msg: string) => void = (msg) => console.warn(msg),
): string[] {
  if (!aliases) {
    return [];
  }

  const kept: string[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  let duplicate = 0;
  let overCap = 0;

  for (const alias of aliases) {
    if (typeof alias !== 'string' || !ALIAS_PATTERN.test(alias)) {
      invalid++;
    } else if (seen.has(alias)) {
      duplicate++;
    } else if (kept.length >= MAX_ALIASES) {
      overCap++;
    } else {
      seen.add(alias);
      kept.push(alias);
    }
  }

  const dropped = invalid + duplicate + overCap;
  if (dropped > 0) {
    warn(
      `[ContentstackVariants] Dropped ${dropped} variant alias(es): ` +
        `${invalid} invalid, ${duplicate} duplicate, ${overCap} over the limit of ${MAX_ALIASES}.`,
    );
  }
  return kept;
}

/**
 * Resolves the first value of the app's variant-aliases source, sanitized. Fails
 * open to `[]` (base content) when there is no source, when it stays silent past
 * `timeoutMs`, or when it errors. Completes after one emission.
 */
export function resolveVariantAliases(
  aliases$: Observable<string[]> | null | undefined,
  timeoutMs: number,
): Observable<string[]> {
  if (!aliases$) {
    return of([]);
  }
  return aliases$.pipe(
    take(1),
    timeout({ first: timeoutMs }),
    map((aliases) => sanitizeVariantAliases(aliases)),
    catchError(() => of([] as string[])),
    defaultIfEmpty([] as string[]),
  );
}
