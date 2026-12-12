import { tagEntryTree } from './tag-entry-tree';

/**
 * Verifies Live Preview tagging is actually applied into the fetched data —
 * the gap this closes: previously `addEditableTags` was never called on the
 * data path, so `entry.$` was never populated and component-to-entry
 * navigation / per-field `csEditable` binding could not work.
 *
 * Uses the real `@contentstack/utils` `addEditableTags` (installed), so this
 * asserts genuine tag output, not a mock.
 */
describe('tagEntryTree (live preview)', () => {
  function makePage(): Record<string, unknown> {
    return {
      uid: 'blt_home',
      _content_type_uid: 'cms_page',
      locale: 'en-us',
      title: 'Home',
      section1: [
        {
          uid: 'blt_banner',
          _content_type_uid: 'simple_responsive_banner_component',
          locale: 'en-us',
          headline: 'Hi',
        },
      ],
    };
  }

  it('tags the page entry with its own content type', () => {
    const page = makePage();
    tagEntryTree(page, 'cms_page', 'en-us');

    const tags = page['$'] as Record<string, { 'data-cslp'?: string }> | undefined;
    expect(tags).toBeDefined();
    // some field tag should reference the page content type + uid
    const anyTag = Object.values(tags ?? {}).find((t) => typeof t?.['data-cslp'] === 'string')?.[
      'data-cslp'
    ];
    expect(anyTag).toContain('cms_page');
    expect(anyTag).toContain('blt_home');
  });

  it('re-tags nested component entries with THEIR OWN content type (not the page’s)', () => {
    const page = makePage();
    tagEntryTree(page, 'cms_page', 'en-us');

    const banner = (page['section1'] as Record<string, unknown>[])[0];
    const bannerTags = banner['$'] as Record<string, { 'data-cslp'?: string }> | undefined;
    expect(bannerTags).toBeDefined();
    const bannerTag = Object.values(bannerTags ?? {}).find(
      (t) => typeof t?.['data-cslp'] === 'string',
    )?.['data-cslp'];
    // the component's tags must be rooted at the component's content type + uid,
    // so a click in Visual Builder navigates to the component entry
    expect(bannerTag).toContain('simple_responsive_banner_component');
    expect(bannerTag).toContain('blt_banner');
    expect(bannerTag).not.toContain('cms_page');
  });
});

describe('tagEntryTree variant-aware tags (DX-35889)', () => {
  function cslpOf(node: Record<string, unknown>, field: string): string | undefined {
    const tags = node['$'] as Record<string, { 'data-cslp'?: string }> | undefined;
    return tags?.[field]?.['data-cslp'];
  }

  function makeVariantPage(): Record<string, unknown> {
    return {
      uid: 'blt_home',
      _content_type_uid: 'cms_page',
      locale: 'en-us',
      title: 'Home',
      subtitle: 'Welcome',
      // headline collides with the child's field name, so a leak is observable
      _applied_variants: { title: 'var_home', headline: 'var_parent' },
      section1: [
        {
          uid: 'blt_banner',
          _content_type_uid: 'simple_responsive_banner_component',
          locale: 'en-us',
          headline: 'Hi',
          _applied_variants: { headline: 'var_banner' },
        },
        {
          uid: 'blt_sibling',
          _content_type_uid: 'simple_responsive_banner_component',
          locale: 'en-us',
          headline: 'Sibling',
        },
      ],
    };
  }

  it('(a) page entry: fields in its _applied_variants get v2 tags, others keep v1', () => {
    const page = makeVariantPage();
    tagEntryTree(page, 'cms_page', 'en-us');

    expect(cslpOf(page, 'title')).toBe('v2:cms_page.blt_home_var_home.en-us.title');
    expect(cslpOf(page, 'subtitle')).toBe('cms_page.blt_home.en-us.subtitle');
  });

  it('(b) referenced entry with its own _applied_variants gets v2 tags; sibling without keeps v1', () => {
    const page = { ...makeVariantPage(), _applied_variants: undefined };
    tagEntryTree(page, 'cms_page', 'en-us');

    const [banner, sibling] = page['section1'] as Record<string, unknown>[];
    expect(cslpOf(banner, 'headline')).toBe(
      'v2:simple_responsive_banner_component.blt_banner_var_banner.en-us.headline',
    );
    expect(cslpOf(sibling, 'headline')).toBe(
      'simple_responsive_banner_component.blt_sibling.en-us.headline',
    );
  });

  it("(c) the parent's _applied_variants does not leak onto the child", () => {
    const page = makeVariantPage();
    tagEntryTree(page, 'cms_page', 'en-us');

    const [, sibling] = page['section1'] as Record<string, unknown>[];
    expect(cslpOf(sibling, 'headline')).toBe(
      'simple_responsive_banner_component.blt_sibling.en-us.headline',
    );
    expect(cslpOf(sibling, 'uid')).toBe('simple_responsive_banner_component.blt_sibling.en-us.uid');
  });

  it('(d) base entry without _applied_variants keeps v1 tags everywhere', () => {
    const page: Record<string, unknown> = {
      uid: 'blt_home',
      _content_type_uid: 'cms_page',
      locale: 'en-us',
      title: 'Home',
      section1: [
        {
          uid: 'blt_banner',
          _content_type_uid: 'simple_responsive_banner_component',
          locale: 'en-us',
          headline: 'Hi',
        },
      ],
    };
    tagEntryTree(page, 'cms_page', 'en-us');

    const banner = (page['section1'] as Record<string, unknown>[])[0];
    expect(cslpOf(page, 'title')).toBe('cms_page.blt_home.en-us.title');
    expect(cslpOf(banner, 'headline')).toBe(
      'simple_responsive_banner_component.blt_banner.en-us.headline',
    );
    expect(JSON.stringify(page['$'])).not.toContain('v2:');
  });
});
