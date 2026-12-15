import { ContentstackCmsComponentNormalizer } from './contentstack-cms-component.normalizer';
import { ContentstackCmsBannerComponentNormalizer } from './components/contentstack-cms-banner-component.normalizer';
import { ContentstackCmsNavigationComponentNormalizer } from './components/contentstack-cms-navigation-component.normalizer';
import { ContentstackCmsProductCarouselComponentNormalizer } from './components/contentstack-cms-product-carousel-component.normalizer';
import { ContentstackFieldMapper } from './contentstack-field-mapper';
import { ContentstackEntry } from '../model/contentstack.model';
import { ContentstackConfig } from '../../config/contentstack-config';

/** Build a normalizer whose config reports live preview on/off. */
function makeNormalizer(livePreview: boolean): ContentstackCmsComponentNormalizer {
  return new ContentstackCmsComponentNormalizer(
    new ContentstackCmsBannerComponentNormalizer(),
    new ContentstackCmsNavigationComponentNormalizer(),
    new ContentstackCmsProductCarouselComponentNormalizer(),
    new ContentstackFieldMapper(),
    { contentstack: { delivery: { livePreview } } } as ContentstackConfig,
  );
}

describe('ContentstackCmsComponentNormalizer', () => {
  // Default instance runs with live preview ON, matching the preview builds
  // where the `$` field-tag map is produced and consumed.
  const normalizer = makeNormalizer(true);

  it('maps a standalone entry to a CmsComponent with typeCode from content type', () => {
    const entry: ContentstackEntry = {
      uid: 'blt_promo_1',
      _content_type_uid: 'promo_banner',
      updated_at: '2026-07-01T10:00:00Z',
      title: 'Summer Sale',
      ctaLabel: 'Save 20%',
    };

    const component = normalizer.convert(entry);

    expect(component.uid).toBe('blt_promo_1');
    expect(component.typeCode).toBe('promo_banner');
    expect(component.modifiedTime).toEqual(new Date('2026-07-01T10:00:00Z'));
    expect((component as any).title).toBe('Summer Sale');
    expect((component as any).ctaLabel).toBe('Save 20%');
    // System fields are not leaked into the component payload.
    expect((component as any)._content_type_uid).toBeUndefined();
    expect((component as any).updated_at).toBeUndefined();
  });

  it('resolves the SAP typeCode from the content-type uid (mapped and identity)', () => {
    expect(
      normalizer.convert({ uid: 'a', _content_type_uid: 'simple_banner_component' }).typeCode,
    ).toBe('SimpleBannerComponent');
    // Custom/unmapped content types fall through as identity.
    expect(normalizer.convert({ uid: 'b', _content_type_uid: 'my_custom_widget' }).typeCode).toBe(
      'my_custom_widget',
    );
  });

  it('leaves modifiedTime undefined when the entry has no updated_at', () => {
    const component = normalizer.convert({
      uid: 'a',
      _content_type_uid: 'cms_paragraph_component',
    });
    expect(component.modifiedTime).toBeUndefined();
  });

  it('preserves the Live Preview field-tag map ($) so editable components can bind data-cslp', () => {
    const component = normalizer.convert({
      uid: 'blt1',
      _content_type_uid: 'cms_paragraph_component',
      content: '<p>Hi</p>',
      $: { content: { 'data-cslp': 'cms_paragraph_component.blt1.en-us.content' } },
    } as any);
    expect((component as any).$?.content?.['data-cslp']).toBe(
      'cms_paragraph_component.blt1.en-us.content',
    );
  });

  it('omits $ entirely when the entry was not tagged (non-preview builds unchanged)', () => {
    const component = normalizer.convert({
      uid: 'blt1',
      _content_type_uid: 'cms_paragraph_component',
      content: '<p>Hi</p>',
    });
    expect('$' in (component as any)).toBe(false);
  });

  it('does NOT propagate $ when live preview is off, even if the entry carries tags', () => {
    // Defense-in-depth: a stray `$` must never leak into a production delivery
    // build (would emit `data-cslp` on the live site otherwise).
    const deliveryNormalizer = makeNormalizer(false);
    const component = deliveryNormalizer.convert({
      uid: 'blt1',
      _content_type_uid: 'cms_paragraph_component',
      content: '<p>Hi</p>',
      $: { content: { 'data-cslp': 'cms_paragraph_component.blt1.en-us.content' } },
    } as any);
    expect('$' in (component as any)).toBe(false);
  });

  it('does NOT leak $ through the passthrough mapper for a custom/unmapped type (preview off)', () => {
    // The default field mapper returns ALL remaining fields, so `$` must be
    // stripped BEFORE mapping — otherwise it would ride through for custom types
    // even when live preview is off (the gate on the explicit spread alone would
    // not catch it).
    const deliveryNormalizer = makeNormalizer(false);
    const component = deliveryNormalizer.convert({
      uid: 'blt_widget',
      _content_type_uid: 'my_custom_widget',
      headline: 'Hi',
      $: { headline: { 'data-cslp': 'my_custom_widget.blt_widget.en-us.headline' } },
    } as any);
    expect(component.typeCode).toBe('my_custom_widget');
    expect((component as any).headline).toBe('Hi');
    expect('$' in (component as any)).toBe(false);
  });

  it('keeps $ for a custom/unmapped type when live preview is on (mapper does not clobber it)', () => {
    const component = normalizer.convert({
      uid: 'blt_widget',
      _content_type_uid: 'my_custom_widget',
      headline: 'Hi',
      $: { headline: { 'data-cslp': 'my_custom_widget.blt_widget.en-us.headline' } },
    } as any);
    expect((component as any).$?.headline?.['data-cslp']).toBe(
      'my_custom_widget.blt_widget.en-us.headline',
    );
  });

  it('merges onto a provided target rather than replacing it', () => {
    const target = { container: true } as any;
    const component = normalizer.convert(
      { uid: 'a', _content_type_uid: 'cms_paragraph_component', content: 'Hi' },
      target,
    );
    expect(component.container).toBe(true);
    expect((component as any).content).toBe('Hi');
  });

  it('applies the field mapper for stock components (CMSLinkComponent)', () => {
    const component = normalizer.convert({
      uid: 'blt_link',
      _content_type_uid: 'cms_link_component',
      link_name: 'Contact',
      url_link: '/contact',
    });
    expect(component.typeCode).toBe('CMSLinkComponent');
    expect((component as any).linkName).toBe('Contact');
    expect((component as any).url).toBe('/contact');
    expect((component as any).target).toBe('false');
  });

  it('resolves CMSFlexComponent flexType through the field mapper', () => {
    const component = normalizer.convert({
      uid: 'blt_flex',
      _content_type_uid: 'cms_flex_component',
      flex_type: 'ProductIntroComponent',
    });
    expect(component.typeCode).toBe('CMSFlexComponent');
    expect((component as any).flexType).toBe('ProductIntroComponent');
  });

  it('maps cms_tab_paragraph_component content through the field mapper', () => {
    const component = normalizer.convert({
      uid: 'blt_tab_paragraph',
      _content_type_uid: 'cms_tab_paragraph_component',
      content: '<p>Specs</p>',
    });
    expect(component.typeCode).toBe('CMSTabParagraphComponent');
    expect((component as any).content).toBe('<p>Specs</p>');
  });

  it('routes banner typecodes through the banner normalizer (media resolved)', () => {
    const component = normalizer.convert({
      uid: 'blt_banner',
      _content_type_uid: 'simple_responsive_banner_component',
      media: {
        url: 'https://images.cs/hero.jpg',
        filename: 'hero.jpg',
        content_type: 'image/jpeg',
      },
    });
    expect(component.typeCode).toBe('SimpleResponsiveBannerComponent');
    expect((component as any).media?.desktop?.url).toBe('https://images.cs/hero.jpg');
  });

  it('routes navigation typecodes through the navigation normalizer', () => {
    const component = normalizer.convert({
      uid: 'blt_nav',
      _content_type_uid: 'footer_navigation_flat',
      all_nodes: [
        {
          uid: 'blt_node',
          _content_type_uid: 'nav_node_flat',
          created_at: '2026-01-01T00:00:00.000Z',
          node_id: 'FooterRoot',
          title: 'Footer',
          parent_id: '',
          sort_order: 1,
        },
      ],
    });
    expect(component.typeCode).toBe('FooterNavigationComponent');
    expect((component as any).navigationNode?.children?.[0].uid).toBe('FooterRoot');
  });

  it('routes product carousel through the carousel normalizer (products → productCodes)', () => {
    const component = normalizer.convert({
      uid: 'blt_carousel',
      _content_type_uid: 'product_carousel_component',
      cms_title: 'Featured',
      products: [
        'https://api/occ/v2/electronics/products/111',
        'https://api/occ/v2/electronics/products/222',
      ],
    });
    expect(component.typeCode).toBe('ProductCarouselComponent');
    expect((component as any).title).toBe('Featured');
    expect((component as any).productCodes).toBe('111 222');
  });

  it('uses SAP picker codes for a carousel and ignores the legacy products field', () => {
    const component = normalizer.convert({
      uid: 'blt_carousel_sap',
      _content_type_uid: 'product_carousel_component',
      cms_title: 'Featured',
      sap_products: {
        type: 'sapcommercecloud_product',
        data: [{ code: '300938' }, { code: '358639' }],
      },
      products: ['111', '222'],
    });
    expect((component as any).productCodes).toBe('300938 358639');
  });

  describe('served variant (contentstackVariants)', () => {
    it('carries the aliases of the variants this entry publish_details lists', () => {
      const component = normalizer.convert({
        uid: 'blt_banner_v',
        _content_type_uid: 'simple_banner_component',
        publish_details: {
          variants: {
            blt_variant_uid: { alias: 'summer_promo', locale: 'en-us' },
          },
        },
      });
      expect((component as any).contentstackVariants).toEqual(['summer_promo']);
    });

    it('skips variants without an alias string, keeps map order and removes duplicates', () => {
      const component = normalizer.convert({
        uid: 'blt_banner_multi',
        _content_type_uid: 'simple_banner_component',
        publish_details: {
          variants: {
            var_b: { alias: 'region_eu' },
            var_no_alias: { locale: 'de-de' },
            var_bad_alias: { alias: 42 },
            var_c: { alias: 'persona_b' },
            var_dup: { alias: 'region_eu' },
          },
        },
      });
      expect((component as any).contentstackVariants).toEqual(['region_eu', 'persona_b']);
    });

    it.each([
      ['simple_banner_component', 'SimpleBannerComponent'],
      ['product_carousel_component', 'ProductCarouselComponent'],
      ['cms_paragraph_component', 'CMSParagraphComponent'],
      ['cms_link_component', 'CMSLinkComponent'],
      ['nav_node_flat', 'NavNode'],
      ['category_navigation_flat', 'CategoryNavigationComponent'],
      ['footer_navigation_flat', 'FooterNavigationComponent'],
    ])('sets contentstackVariants on every seeded type (%s)', (contentType, typeCode) => {
      const component = normalizer.convert({
        uid: `blt_${contentType}`,
        _content_type_uid: contentType,
        publish_details: { variants: { var_1: { alias: 'summer_promo' } } },
      });
      expect(component.typeCode).toBe(typeCode);
      expect((component as any).contentstackVariants).toEqual(['summer_promo']);
    });

    it.each([
      ['a base entry with no publish_details', { publish_details: undefined }],
      [
        'a base entry with publish_details but no variants key',
        { publish_details: { locale: 'en-us' } },
      ],
      ['an empty variants map', { publish_details: { variants: {} } }],
      ['_applied_variants alone', { _applied_variants: ['summer_promo'] }],
    ])('is absent (not []) for %s', (_label, extra) => {
      const component = normalizer.convert({
        uid: 'blt_base',
        _content_type_uid: 'simple_banner_component',
        ...extra,
      });
      expect('contentstackVariants' in component).toBe(false);
    });
  });
});
