# Credits

Everything on these pages is bundled locally. Nothing is fetched from another site when a page loads.
The three companies (Maple Credit Union, Fern and Field Outfitters, Neighborhood Newsletter) are made up.

## Fonts

All fonts are variable Latin files under the SIL Open Font License 1.1 (OFL-1.1), downloaded from the
Fontsource CDN (`cdn.jsdelivr.net/fontsource/fonts/<id>:vf@latest/latin-wght-normal.woff2`) on 2026-11-29.

| Font | Used on | By | License | File |
|---|---|---|---|---|
| Source Serif 4 | Maple Credit Union | Adobe | OFL-1.1 | `demo/fonts/source-serif-4-latin-wght-normal.woff2` |
| Source Sans 3 | Maple Credit Union | Adobe | OFL-1.1 | `demo/fonts/source-sans-3-latin-wght-normal.woff2` |
| Fraunces | Fern and Field | Undercase Type and the Fraunces project authors | OFL-1.1 | `demo/fonts/fraunces-latin-wght-normal.woff2` |
| Hanken Grotesk | Fern and Field | Hanken Design Co. | OFL-1.1 | `demo/fonts/hanken-grotesk-latin-wght-normal.woff2` |
| Newsreader | Neighborhood Newsletter | Production Type | OFL-1.1 | `demo/fonts/newsreader-latin-wght-normal.woff2` |
| Public Sans | Neighborhood Newsletter | USWDS and the Public Sans project authors | OFL-1.1 | `demo/fonts/public-sans-latin-wght-normal.woff2` |

Landing page: Atkinson Hyperlegible Next and Atkinson Hyperlegible Mono, Braille Institute, OFL-1.1, via Fontsource.

## Icons

- Lucide icons, ISC. Copied from `lucide-static` 1.83.0 into `demo/icons/`: `mail`, `printer`,
  `list-filter`, `search`, `settings`, `ellipsis-vertical`, `menu`, `bell`, `pencil`, `copy`, `trash-2`,
  `chevron-left`, `chevron-right`. `demo/icons.css` holds the same drawings as data URIs. The Maple
  Credit Union mark (`demo/img/maple-mark.svg`) uses the Lucide `leaf` outline and the Fern and Field
  mark (`demo/img/fern-mark.svg`) uses the Lucide `sprout` outline, each on our own background shape.
- X glyph (`demo/icons/x.svg`): Simple Icons, CC0 1.0 Universal. License checked on 2026-11-29 at
  `https://cdn.jsdelivr.net/npm/simple-icons@latest/LICENSE.md`. CC0 covers the drawing only; the X
  name and mark belong to their owner and are used here only to label a share link.
- Our own drawings: `demo/img/newsletter-mark.svg`, `img/bag.svg`, and the icons written inline in the pages.

## Photo

- `demo/img/jacket.jpg`: "Person in parka in winter" by Daniel Bowman, published on Unsplash on
  2015-02-28 and dedicated to the public domain under CC0 1.0.
  Source: https://commons.wikimedia.org/wiki/File:Person_in_parka_in_winter_(Unsplash).jpg
  (original: https://unsplash.com/photos/fkYugzeEDZo). License checked on the Commons file page on 2026-11-29.
  Changes: cropped to a square, scaled to 1600 px, and the maker's patch on the shoulder painted over
  so that no real company's logo appears on the demo store.

## Landing page (`index.html`)

- Lucide icons, ISC, from the same `lucide-static` copy: `search`, `printer`, `download`, `settings`,
  `trash-2`, `share-2` (the six demo buttons; four are held as data URIs in `assets/landing.css`),
  and `list-checks`, `cpu`, `cloud` (the three steps under "Where each name is made").
- `assets/img/demo-bank.jpg`, `demo-shop.jpg`, `demo-form.jpg`: our own screenshots of the three demo
  sites with Sayable on, taken by `tools/ui/site-shots.mjs images`.
- The browser title bar in the hero is our own drawing. The page loads nothing from any other site.
