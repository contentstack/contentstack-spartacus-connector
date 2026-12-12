/*
 * DX-35887 (TC-15): every seeded component type has one variant per locale
 * (en-us + de-de) with changed field content, and the shipped entries/ equal
 * what generate-seed.mjs emits (so a generator change without regenerated JSON
 * fails here).
 *
 * The generator writes next to itself, so the spec runs a copy of it inside a
 * temp directory and compares that output with the committed files. The
 * repository is never written to by the test.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PACK_DIR = __dirname;
const SHIPPED_ENTRIES = join(PACK_DIR, 'entries');
const GENERATOR = join(PACK_DIR, 'generate-seed.mjs');
const LOCALES = ['en-us', 'de-de'];
// The seven component types the seed authors: banner, product carousel,
// paragraph, link and the three flat navigation types.
const SEEDED_TYPES = [
  'simple_banner_component',
  'product_carousel_component',
  'cms_paragraph_component',
  'cms_link_component',
  'nav_node_flat',
  'category_navigation_flat',
  'footer_navigation_flat',
];

type Record_ = Record<string, any>;

/** All entry records of one content type + locale, read through its csdx index.json. */
const readEntries = (root: string, contentType: string, locale: string): Record_[] => {
  const dir = join(root, contentType, locale);
  const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as Record<string, string>;
  return Object.values(index).flatMap((chunk) => Object.values(JSON.parse(readFileSync(join(dir, chunk), 'utf8')) as Record_[]));
};

/** Every file under a directory, as paths relative to it, sorted. */
const listFiles = (root: string): string[] =>
  (readdirSync(root, { recursive: true }) as string[]).filter((p) => statSync(join(root, p)).isFile()).sort();

/** Each variant of a seeded type, paired with the base entry it belongs to. */
const variantsOf = (contentType: string, locale: string): Array<{ base: Record_; variant: Record_ }> =>
  readEntries(SHIPPED_ENTRIES, contentType, locale).flatMap((base) =>
    (base.variants ?? []).map((variant: Record_) => ({ base, variant })),
  );

describe('starter pack seed (DX-35887, TC-15)', () => {
  let generatedDir: string;
  let workRoot: string;

  beforeAll(() => {
    workRoot = mkdtempSync(join(tmpdir(), 'starter-pack-seed-'));
    const packDir = join(workRoot, 'import-export', 'starter-pack');
    mkdirSync(join(packDir, 'assets'), { recursive: true });
    copyFileSync(GENERATOR, join(packDir, 'generate-seed.mjs'));
    copyFileSync(join(PACK_DIR, 'assets', 'index.json'), join(packDir, 'assets', 'index.json'));
    execFileSync(process.execPath, [join(packDir, 'generate-seed.mjs')], { stdio: 'pipe' });
    generatedDir = join(packDir, 'entries');
  });

  afterAll(() => {
    rmSync(workRoot, { recursive: true, force: true });
  });

  it.each(SEEDED_TYPES)('%s has one variant per locale (en-us, de-de) with changed content', (contentType) => {
    for (const locale of LOCALES) {
      const pairs = variantsOf(contentType, locale);
      expect({ locale, count: pairs.length }).toEqual({ locale, count: 1 });

      const { base, variant } = pairs[0];
      expect(variant.locale).toBe(locale);
      expect(typeof variant.uid).toBe('string');
      expect(variant.uid).not.toBe(base.uid);
      const changed: string[] = variant._variant?._change_set ?? [];
      expect(changed.length).toBeGreaterThan(0);
      for (const field of changed) {
        expect(variant[field]).toBeDefined();
        expect(variant[field]).not.toEqual(base[field]);
      }
    }
  });

  it('shipped entries/ equal the generate-seed.mjs output', () => {
    const shipped = listFiles(SHIPPED_ENTRIES);
    expect(listFiles(generatedDir)).toEqual(shipped);
    for (const file of shipped) {
      expect({ file, content: readFileSync(join(SHIPPED_ENTRIES, file), 'utf8') }).toEqual({
        file,
        content: readFileSync(join(generatedDir, file), 'utf8'),
      });
    }
  });
});
