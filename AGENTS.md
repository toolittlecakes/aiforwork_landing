# Landing Workflow

## Source of Truth

- `index.md` is the content source of truth.
- `index.html` is the rendered landing page implementation and must be kept aligned with `index.md`.
- Some layout, visual hierarchy, responsive behavior, and interaction details live only in `index.html`. That is expected.
- Content decisions should be made in `index.md` first, then reflected in `index.html`.

## What Alignment Means

Alignment does not mean that `index.html` must be a literal markdown-to-HTML conversion.

Expected differences:

- Text can be split across spans, cards, columns, accordions, or emphasized fragments for design.
- Section labels, counters, decorative words, CSS classes, animation wrappers, and responsive markup can exist only in `index.html`.
- The same markdown paragraph can be represented as several visual blocks if the page design needs it.

Real mismatches that should be fixed:

- `index.md` has newer wording, but `index.html` still shows older copy.
- A section, FAQ item, CTA, list item, or segment was changed in `index.md` but not reflected on the page.
- `index.html` contains content that contradicts the current markdown source.
- Markdown removed a content block, but the old visible block still remains in HTML.

## Change Process

1. Update `index.md` for copy, structure, section wording, FAQ text, and content order.
2. Update `index.html` to match the markdown content while preserving the existing visual design and layout.
3. Compare the visible page copy against `index.md` before finishing. Check meaning and current wording, not exact DOM structure.
4. Keep diffs minimal: do not redesign or refactor unrelated parts while syncing copy.
5. Commit content-source changes and HTML-sync changes separately when the markdown was changed first.

## Deploy Process

- This is a static site. There is no application build toolchain; `scripts/build-pages.sh` assembles the public artifact and content-hashes script filenames.
- Deployment happens by pushing `main` to `origin`.
- GitHub Actions builds the public artifact with `scripts/build-pages.sh` and syncs it to the `aiforwork.courses` bucket in Yandex Object Storage. The `www.aiforwork.courses` bucket holds no site copy: the workflow sets its website configuration to `RedirectAllRequestsTo` `https://aiforwork.courses`, so `www` answers 301 with the path preserved.
- The custom domain `aiforwork.courses` points to the bucket through Namecheap DNS. HTTPS is provided by Yandex Certificate Manager.
- After pushing, verify the deployed page at `https://aiforwork.courses/`.
- DNS and browser caching can delay visible updates briefly. Use a cache-busting query string if needed, for example `https://aiforwork.courses/?v=<commit>`.

### Cache policy

Set in `.github/workflows/deploy.yml` as separate `aws s3 sync` passes, ordered scripts → video → HTML → everything else. The order is what keeps the site consistent mid-deploy: a later pass skips files an earlier pass already uploaded (same size, remote not older), so the first matching pass decides the metadata, and the live page never points at a file that is not uploaded yet. `--delete` runs only in the last pass.

- `*.html` — `public, max-age=60, must-revalidate`. A push is visible within a minute; no more stale page after deploy.
- `assets/*.js`, `assets/vendor/*` — `public, max-age=31536000, immutable`. `scripts/build-pages.sh` renames every script to `<name>.<first 12 hex of sha256>.js` and rewrites all references in the built HTML, so there is no version parameter to maintain: edit the file, the name changes by itself. Source pages keep the plain `/assets/payment-request.js` form; the build also strips any leftover `?v=N`.
- `assets/intro/*` — `public, max-age=31536000, immutable`; filenames carry the content hash, so a changed file must get a new name.
- everything else (images, PDFs, fonts) — `public, max-age=86400`. Names are not hashed, so files are replaced in place and refreshed within a day. Never mark these `immutable`.

The `Verify deployed pages` step fails the run if the live HTML lacks `og:image` or if the cache headers are missing, so the policy is checked against the deployed bucket, not just the commit.

## Social Preview (Telegram, messengers)

- Link previews need Open Graph tags. Telegram does not fall back to `<title>` alone in practice, so a page without `og:*` shows no preview card.
- The landing head declares `og:title`, `og:description`, `og:image` (1200×630 `images/og-cover.jpg`), `og:url`, `og:locale` and `twitter:card`. Update them when the hero copy changes, together with `index.md` metadata block.
- `scripts/og-cover/card.html` is the source of the cover image; render and re-encode commands are in the file header. Fonts load from Google Fonts, so rendering needs network.
- Telegram caches previews per URL. After deploy, refresh through @WebpageBot or post the link with a cache-busting query string.

## Search (SEO)

- The single indexable host is `https://aiforwork.courses/`; `www` redirects to it and the landing declares `<link rel="canonical">`.
- `robots.txt` allows everything and points to `sitemap.xml`. The sitemap lists only pages meant for search: the landing, `/webinar/checklist/`, `/webinar/presentation/`. Add a page there when it should be found through search; utility pages, short-link redirects and experiments carry `<meta name="robots" content="noindex">` instead and stay out of the sitemap. Do not block noindex pages in `robots.txt`: crawlers must load them to see the noindex.
- `<title>`, description and the JSON-LD `Course` block (price, authors, workload) are defined in the `index.md` metadata block. Update the JSON-LD whenever the visible price or authors change.
- The `Verify deployed pages` step checks the live canonical, `robots.txt`, `sitemap.xml` and the `www` redirect.
- Ownership verification: Google Search Console (URL-prefix property `https://aiforwork.courses/`) uses the `google-site-verification` meta tag in `index.html`; Yandex Webmaster uses the root file `yandex_a6ca1cd7e4f58881.html`. Removing either drops the verification.

## Payments, Promo Codes, and Short Links

- Payment backend: `https://pay.aiforwork.courses`, repo `toolittlecakes/payment-service`, current local checkout `/Users/sne/projects/aiforwork/payment-service`. Bun/Postgres on `racknerd-2`, acquiring through Tochka. `payment-service.md` here is an old design draft; use the backend README and config for current behavior.
- The payment service stores promo codes in PostgreSQL (`promo_codes`). Before publishing a link, check the final price in kopecks (`amountMinor`), redemption limit (`maxUses`) and expiry (`validUntil`) via the marathon admin bot. Verify the public price with `POST /v1/promo/check`, JSON `{ "projectId": "aiforwork", "offerId": "automarathon", "promoCode": "FRIENDS" }`.
- For new short links, the marathon admin bot registers an unused slug and three UTM values in the payment service. Existing static links like `/friends/` keep priority. Check that a new static path will not shadow a registered short link before adding it.
- The apex bucket routes missing paths beginning with a lowercase Latin letter or digit to `https://pay.aiforwork.courses/promo-links/<path>` via HTTP 302. Only registered single slugs resolve. Object Storage requires a nonempty matching prefix to prepend `promo-links/`, hence one rule per first character. The bucket configuration is separate from file sync. Inspect `yc storage bucket get --name aiforwork.courses --full` before reapplying with `yc storage bucket update --name aiforwork.courses --website-settings "$(jq -cnf scripts/website-settings.jq)"`. The previous settings were `{"index":"index.html"}`.
- An optional `sticklerCode` in the promo check response controls the extra 1,000 RUB reward after 16 tasks. The admin creates the two codes separately. The landing never computes or grants a discount.

## Payment Request Diagnostics

- `assets/payment-request.js` is the checkout/promo transport: checkout timeout 20 seconds, promo timeout 10 seconds, slow-checkout notice after 3 seconds. The bank API timeout remains 15 seconds. No automatic checkout retries.
- Every request sends a UUID v4 `X-Request-ID`; the service logs it and stores checkout IDs in `orders.metadata.paymentAttemptId`. Allowed origins receive CORS on error responses too. `provider.timeout` is HTTP 504; other provider failures are HTTP 502.
- Browser stages are emitted as `payment:diagnostic` CustomEvents with request ID, operation, duration, error code and HTTP status, without form data. `assets/observability.js` starts the pinned OpenObserve SDK synchronously without a configuration request. Caddy on `racknerd-2` adds the write-only RUM key and records filtered access logs in `/var/log/caddy/payment-access.log`. Match promo and checkout responses by `request_id`. Keep keys, raw URLs, IPs and headers out of access logs. See `docs/observability.md` for the separate Caddy rollout and `bun scripts/query-observability.ts '<SELECT SQL>' [hours]` for the landing's `_rumlog` stream (7 days).
- Verify changes with `bun test scripts/observability.test.ts scripts/payment-request.test.ts scripts/intro-experiment.test.ts`, the static build, and a browser scenario with an intercepted payment request. Test slow feedback, timeout recovery, duplicate submission prevention and successful navigation. Verify saved browser events through SQL. Do not create synthetic paid conversions in production.

## Introduction Video Asset

- The `#intro` section follows `#authors`. Its public files are explicitly allowlisted in `scripts/build-pages.sh` under `assets/intro/`; other MP4s remain excluded from the public artifact.
- Video and poster filenames contain the first 12 hex characters of their SHA-256. Deployment gives these files `Cache-Control: public, max-age=31536000, immutable`; changed bytes require a new filename and updated HTML, markdown, and build paths.
- Serve H.264/AAC MP4 with `faststart` (the `moov` box before `mdat`), a lightweight WebP poster, native controls, `playsinline`, and `preload="none"`. Verify HTTP byte ranges, playback, and seeking after deployment.
- The current source was received via Telegram (message 627) and is retained locally in ignored `tmp/intro-video/source.mp4`. The 217-second source has fixed black bars: crop `1280:360:0:180`, encode with `libx264 -preset slow -crf 25 -maxrate 1200k -bufsize 2400k -pix_fmt yuv420p -g 60 -c:a aac -b:a 80k -movflags +faststart -map_metadata -1`. Keep source media outside the public artifact.

## Introduction Video Experiment

- Varioqub experiment `77148`, flag `intro_video_v1`, Metrica counter `108774715`: 50/50 `with_video` / `without_video`, 19 October–17 November 2026. Protocol and report links: `docs/intro-video-test.md`.
- `assets/intro-experiment.js` controls the entire `#intro` section and attaches experiment, variant, and Metrica ClientID to checkout metadata. No flag means outside the experiment, never the control group.
- Primary outcome is server-confirmed payment, imported manually at least weekly with `scripts/export-experiment-payments.ts`; preserve its ignored local upload ledger. Checkout creation is only the secondary goal. Do not infer payment from a browser redirect or run synthetic paid conversions in production.
- The first payment-form opening per page load sends `aiforwork_payment_opened` (goal `672510110`). Assigned visits also send the `intro_video_v1` visit parameter, so click conversion is compared in Metrica's visit-parameters report. This diagnostic goal is separate from Varioqub's two configured metrics.
- Run `bun test scripts/intro-experiment.test.ts` and the static build when changing experiment logic. Preserve the current treatment during the test; stop/restart under a new experiment ID for substantive changes.
