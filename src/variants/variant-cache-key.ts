/**
 * Cache-key suffix for a variant-aware fetch, built like the access-control
 * suffix (`ContentstackRestrictionsService.cacheKeySuffix`) with two differences:
 *
 *  - aliases keep the app's order and are NOT sorted, because the first alias
 *    wins a field conflict, so the same set in another order is different content;
 *  - it is empty when there are no aliases, so base keys stay byte-identical.
 *
 * Each alias is `encodeURIComponent`-ed before joining, so a literal `|` (or `:`,
 * which would collide with the `:acl=` suffix) inside an alias can never produce
 * the same key as a different alias list. Callers pass sanitized aliases.
 */
export function variantCacheKeySuffix(aliases: readonly string[] | null | undefined): string {
  if (!aliases?.length) {
    return '';
  }
  return `:variants=${aliases.map((alias) => encodeURIComponent(alias)).join('|')}`;
}
