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
 * Chainable entries/entry query stub. `variants()` records its argument in
 * `variantCalls` so specs can assert what the connector asked the SDK for.
 */
export interface StubEntryQuery {
  readonly variantCalls: unknown[];
  variants(alias: unknown): StubEntryQuery;
  entry(uid?: string): StubEntryQuery;
  query(): StubEntryQuery;
  find(): Promise<{ entries: unknown[] }>;
}
function createEntryQuery(): StubEntryQuery {
  const chain: StubEntryQuery = {
    variantCalls: [],
    variants(alias: unknown) {
      chain.variantCalls.push(alias);
      return chain;
    },
    entry: () => chain,
    query: () => chain,
    find: async () => ({ entries: [] }),
  };
  return chain;
}
const contentstack = {
  stack: (_config: unknown) => ({
    contentType: (_uid: string) => ({ entry: (_entryUid?: string) => createEntryQuery() }),
  }),
};
export default contentstack;
