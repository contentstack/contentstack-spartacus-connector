# Troubleshooting

Issues collected from actually building and running this connector end-to-end against a real
Spartacus app, a live SAP OCC backend, and a live Contentstack stack. Two of these were real
bugs and are already fixed in this repo — kept here because the *shape* of the mistake is worth
knowing if you extend the client or config wiring yourself.

---

### Every page still renders from SAP OCC — Contentstack content never appears (no error)

**Symptom:** the app builds and runs fine, but pages come straight from SAP OCC; nothing you
author in Contentstack shows up, and **no error or warning is logged**.

**Cause:** `ContentstackCmsFeatureModule` was imported *before* the stock Spartacus feature/OCC
modules, or not imported at all. The connector overrides the abstract `CmsPageAdapter` /
`CmsComponentAdapter` tokens and relies on Angular DI's *last-provider-wins* rule, so it must be
imported **after** the base modules (which include `CmsOccModule`). Import it too early and the
OCC adapters win the race — the integration silently does nothing.

**Fix:** import `ContentstackCmsFeatureModule` **last** in `SpartacusFeaturesModule` (or after
`StorefrontModule`) — see `GETTING_STARTED.md` → *Wire in the feature module*. Note this is an
eager import by design; the connector does **not** use the lazy `CmsConfig.featureModules` gate
(that only fires for a feature-tagged `cmsComponents` entry, which this library never registers).

---

### A slot renders blank / nothing shows for a block

**Cause:** the `cmsComponents` map key doesn't exactly match the `typeCode` the normalizer emits.

**Fix:** the key in your `provideDefaultConfig(<CmsConfig>{ cmsComponents: { ... } })` must be
*identical* to the SAP typecode the normalizer emits — the referenced component's Contentstack
content-type uid mapped through `src/cms/model/slot-maps.ts` (e.g. content type
`simple_responsive_banner_component` → typeCode `SimpleResponsiveBannerComponent`; a custom type
not in the map falls back to its raw uid). Not a display name or arbitrary label. This is the most
common first mistake — see `custom-hero.module.ts` for a working example.

---

### `No provider found for ContentstackConfig`

**Cause:** the typed `ContentstackConfig` accessor wasn't bound to Spartacus's merged global
`Config` token. (This was a real bug in this library, fixed by adding
`{ provide: ContentstackConfig, useExisting: Config }` to `ContentstackCmsFeatureModule`.)

**Fix:** always import **`ContentstackCmsFeatureModule`** (not just `ContentstackCmsModule` on
its own) — the binding lives there. If you see this on a very old checkout, pull latest.

---

### `Property 'includeReference' does not exist on type 'Query'`

**Cause:** in `@contentstack/delivery-sdk`, `includeReference()` lives on the `Entries` object
(from `.entry()`), not on `Query` (from `.query()`). (Also a real bug here, already fixed in
`ContentstackClientService`.)

**Fix:** if you extend or fork the client service, call `.includeReference(...)` on the result of
`.entry()` *before* chaining `.query()`, not after.

---

### Standalone component lookup returns empty + a console warning

**Symptom:** `[ContentstackCmsComponentAdapter] load(...)` / `findComponentsByIds(...)` warns
"contentstack.componentContentType is not configured" and returns nothing.

**Cause:** this is expected — the primary path delivers component data embedded in the page
payload (via the page normalizer), so the component adapter is only exercised when Spartacus
requests a shared/reusable component by uid that isn't already in the CMS store.

**Fix:** only set `contentstack.componentContentType` if you actually use standalone/shared
components outside a page's `modular_blocks`. Otherwise this warning is harmless.

---

### The homepage (or a specific page) never resolves

**Cause:** the connector maps Spartacus's `HOME_PAGE_CONTEXT` to the slug `/`. If your homepage
entry's `url` field isn't literally `/`, the query returns nothing.

**Fix:** make sure the homepage entry's slug field value is exactly `/`, or adjust
`slugField`/your content model to match. The same root cause — OCC's route not
matching the CMS-authored slug byte-for-byte — can happen on any content page,
not just the homepage (e.g. a locale or category prefix OCC includes that the
CMS entry omits). Rather than reauthoring every entry's slug, configure
`slugTransform: { pattern, replacement }` to rewrite the route before it's
queried; see its JSDoc on `ContentstackConfig` for an example.

---

### `ERR_CERT_AUTHORITY_INVALID` or `Http failure response ... 0 undefined` calling OCC

**Cause:** a self-signed TLS certificate on a dev/local SAP Commerce backend — normal for
non-production environments, and enforced strictly by real browsers (unlike `curl`).

**Fix (dev only):**
- **Browser (CSR):** open the OCC base URL directly once and click through the security warning
  to add an exception for that origin.
- **Node/SSR:** run the server with `NODE_TLS_REJECT_UNAUTHORIZED=0` (dev only — never in
  production; production SAP Commerce deployments have valid certs, so this doesn't apply there).

---

### `ng add @spartacus/schematics` installs an old Spartacus (v4.x, Angular 12)

**Cause:** public npm's `@spartacus/*` packages haven't been updated in years and cap out around
`4.3.8`. The current Angular-21-era Composable Storefront line is distributed **only** via SAP's
private RBSC registry, which requires an SAP Universal ID.

**Fix:** register for RBSC access, or — if you already have a modern Spartacus source vendored
locally — consume that directly instead of via public npm.

---

### A code/config fix doesn't seem to take effect after rebuilding

**Cause:** (monorepo/local-dev setups only) your build tool cached the previous output, and the
connector — consumed via a symlink or tsconfig path mapping rather than a real npm-published
version — isn't tracked as a build input, so the cache isn't invalidated.

**Fix:** force a clean/no-cache rebuild (e.g. `nx run <app>:build --skip-nx-cache`). Not
applicable if you installed this package normally from npm.

---

### Console warnings `NG05001` / `NG0505` about hydration

**Cause:** benign, and expected on a pure client-side (`noSsr`) build — Angular notices there's no
server-rendered payload to hydrate into. Not a functional error; the page still renders correctly.

**Fix:** none needed. If you're running SSR and see this, double-check `provideClientHydration()`
is configured in your server bootstrap.

---

### Previewing variants in Visual Builder

**What to expect:**

- While Live Preview is active, the variant the editor enforces in Visual Builder wins. App aliases
  (`CONTENTSTACK_VARIANT_ALIASES`) are ignored, and the connector does not read TransferState, so a
  reload shows the current draft instead of a cached copy.
- The connector adds `include_applied_variants=true` to preview queries. This is what lets the edit
  tags for variant fields be v2. Without it, every tag stays v1, which means every field tag points
  at the base entry even when a variant is applied.
- Preview deployments need an explicit opt-in: `delivery.livePreview: true`, a `previewToken`, and
  `delivery.livePreviewAllowInProduction: true` on a dedicated preview deployment (never the shopper
  site). The flag is documented on `ContentstackConfig` in `src/config/contentstack-config.ts`. Even
  then Live Preview only activates inside Visual Builder (an iframe or a Live Preview URL param).

**How to check a tag:** in the browser devtools, select a rendered element that shows a variant field
and read its `data-cslp` attribute.

- A variant field starts with `v2:` and contains `<entry_uid>_<variant_uid>`, for example
  `v2:<content_type>.<entry_uid>_<variant_uid>.<locale>.<field>`.
- A base field keeps the v1 form, `<content_type>.<entry_uid>.<locale>.<field>`.
- If a field you expect to be varied has only a v1 tag, check that Live Preview is active and that
  the entry has a variant applied for that field.

**Manual check:** this needs a person's Visual Builder login and a stack that has entry variants.
CI cannot run it.

1. Sign in to Visual Builder with your own account. Do not share the login or commit it.
2. Open a preview deployment or a local dev build that has `livePreview` and a `previewToken`
   configured, from inside Visual Builder.
3. Open a page whose entry has a variant applied. Inspect a variant field's `data-cslp` and confirm
   it is v2 with the expected `<entry_uid>_<variant_uid>`.
4. Reload the page and confirm the same tag and the current draft content appear.
5. Open the same URL outside Visual Builder and confirm it serves published content, not drafts.
