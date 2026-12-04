# Bundled text fonts

These WOFF2 fonts are generated from the Google Fonts repository at the revision
recorded in `manifest.json`. `OFL.txt` contains every font's copyright notice and
one shared copy of the SIL Open Font License. Fonts retain their upstream internal
naming. Application-specific CSS aliases prevent
locally installed fonts with the same names from replacing these files.

The collection contains 171 font files (48.7 MiB), covering 80,812 code points.
It selects upright Noto Sans families, Noto Serif for scripts without
a Sans family, and math, symbols, music, and color emoji. Variable font weights
are retained. Alternate UI/display designs and duplicate Serif designs are not
included. Code blocks use bundled Noto Sans Mono with the same script fallbacks.
Regular-only fonts use browser-synthesized bold/italic when requested. Script
fonts precede math and symbol fonts to preserve contextual word shaping.

The generated global stylesheet specifies each font's actual character coverage
with `unicode-range`. A browser loads a font when it needs that font for visible
text. Desktop packaging includes these files for offline use. No external font
service or runtime download is required.

This is broad coverage, not a promise of all Unicode: private-use characters,
new Unicode additions, some rare ideographs, and unsupported character sequences
can still require other fonts. Mixed-script combining marks and rasterization
can vary by rendering engine. Existing message emoji images remain unchanged.
Shared Han characters default to the SC font in the shared fallback order.

Maintenance (from `frontend`, requires Python and `fonttools[woff]`):

```
python scripts/bundle-fonts.py
python scripts/bundle-fonts.py --offline
node --test acceptance/bundled-fonts.mjs
```

The generator pins the upstream revision, writes local assets and licenses, and
derives CSS coverage from the actual font character maps. Update the revision and
regenerate into an empty font output directory when updating the collection;
existing files are reused to allow interrupted downloads to resume. The optional
`--offline` mode regenerates from the existing manifest and local files. The browser
test compiles the production global styles and checks actual rendered fonts via
Chromium, using the production static-file server. Diagnostics are written to
`test-results/bundled-fonts.json` and `test-results/bundled-fonts.png`.
