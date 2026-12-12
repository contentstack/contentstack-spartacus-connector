/*
 * Runtime stub for `@contentstack/delivery-sdk`, used ONLY by the offline Jest
 * unit config so module resolution succeeds. The normalizer specs do not touch
 * the SDK at runtime; this exists so any transitive import resolves cleanly.
 */
export enum Region {
  US = 'us',
  EU = 'eu',
  AU = 'au',
  AZURE_NA = 'azure-na',
  AZURE_EU = 'azure-eu',
  GCP_NA = 'gcp-na',
  GCP_EU = 'gcp-eu',
}
export enum QueryOperation {
  EQUALS = 'equals',
  NOT_EQUALS = 'not_equals',
  INCLUDES = 'includes',
  EXCLUDES = 'excludes',
}
/**
 * Chainable stub of the SDK's `Entries` (from `.entry()`) and `Entry` (from
 * `.entry(uid)`) builders, shaped after @contentstack/delivery-sdk 4.x: the
 * builder methods the connector calls all return the same builder, `variants()`
 * takes `string | string[]` and `query()` returns a Query that also has `where()`
 * and `find()`. `variantCalls` records every `variants()` argument so specs can
 * assert what the connector asked the SDK for.
 */
export interface StubEntryQuery {
  readonly variantCalls: unknown[];
  entry(uid?: string): StubEntryQuery;
  query(): StubEntryQuery;
  where(field: string, operation: QueryOperation, value: unknown): StubEntryQuery;
  includeReference(refs: string | string[]): StubEntryQuery;
  includeFallback(): StubEntryQuery;
  locale(locale: string): StubEntryQuery;
  variants(variants: string | string[]): StubEntryQuery;
  addParams(params: Record<string, string | number | string[]>): StubEntryQuery;
  find(): Promise<{ entries: unknown[] }>;
  fetch(): Promise<unknown>;
}
function createEntryQuery(): StubEntryQuery {
  const variantCalls: unknown[] = [];
  const chain: StubEntryQuery = {
    variantCalls,
    entry: () => chain,
    query: () => chain,
    where: () => chain,
    includeReference: () => chain,
    includeFallback: () => chain,
    locale: () => chain,
    variants(variants: string | string[]) {
      variantCalls.push(variants);
      return chain;
    },
    addParams: () => chain,
    find: async () => ({ entries: [] }),
    fetch: async () => undefined,
  };
  return chain;
}
const contentstack = {
  stack: (_config: unknown) => ({
    contentType: (_uid: string) => ({ entry: (_entryUid?: string) => createEntryQuery() }),
  }),
};
export default contentstack;
