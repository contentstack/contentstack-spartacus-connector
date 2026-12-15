import { variantCacheKeySuffix } from './variant-cache-key';

/**
 * Pure-logic spec (no TestBed) for the variant cache-key suffix. Keys must be
 * injective: two different requests never share a TransferState entry.
 */
describe('variantCacheKeySuffix', () => {
  const cases: { name: string; aliases: readonly string[] | undefined; suffix: string }[] = [
    { name: 'undefined is empty', aliases: undefined, suffix: '' },
    { name: 'an empty list is empty', aliases: [], suffix: '' },
    { name: 'one alias', aliases: ['beta'], suffix: ':variants=beta' },
    {
      name: 'keeps the app order (not sorted)',
      aliases: ['zeta', 'alpha'],
      suffix: ':variants=zeta|alpha',
    },
    { name: 'encodes a literal pipe', aliases: ['a|b'], suffix: ':variants=a%7Cb' },
    { name: 'encodes a colon', aliases: ['a:b'], suffix: ':variants=a%3Ab' },
  ];

  it.each(cases)('$name', ({ aliases, suffix }) => {
    expect(variantCacheKeySuffix(aliases)).toBe(suffix);
  });

  it('gives distinct suffixes for distinct alias sets, orders and delimiter tricks', () => {
    const sets: string[][] = [
      ['a'],
      ['b'],
      ['a', 'b'],
      ['b', 'a'],
      ['a|b'],
      ['a%7Cb'],
      ['a', 'b', 'c'],
      ['a', 'bc'],
      ['ab', 'c'],
      [''],
      ['', ''],
    ];
    const suffixes = sets.map((s) => variantCacheKeySuffix(s));
    expect(new Set(suffixes).size).toBe(sets.length);
  });

  it('stays injective when combined with the access-control ":acl=" suffix', () => {
    const combined = (acl: string, aliases: string[]) =>
      `base${acl}${variantCacheKeySuffix(aliases)}`;
    const pairs: [string, string[]][] = [
      ['', ['a|b']],
      ['', ['a', 'b']],
      [':acl=x', ['a']],
      [':acl=x', []],
      [':acl=x|y', []],
      [':acl=x', ['a', 'b']],
      [':acl=x', ['b', 'a']],
    ];
    const keys = pairs.map(([acl, aliases]) => combined(acl, aliases));
    expect(new Set(keys).size).toBe(pairs.length);
  });
});
