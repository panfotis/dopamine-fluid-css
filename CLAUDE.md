# Dopamine Fluid — maintainer context

A Node CLI that scans HTML/Twig templates for utility-style class names and generates a fluid CSS stylesheet — `clamp()`-based for fluid ranges, rem-converted for fixed values. Three binaries: `dopamine` (compiler), `dopamine-audit` (analyzes near-duplicate ranges), `dopamine-update` (version hint). Ships an SCSS addon with a standalone `fluid()` function. Zero runtime — all work is compile-time.

This file is for **library maintainers** (human or AI) making changes. User-facing syntax lives in [README.md](README.md).

## Architecture map

| File | Responsibility |
|---|---|
| `bin/dopamine.js` | CLI entry, commander parsing, delegates to runner |
| `bin/dopamine-audit.js` | Analyzer binary — near-duplicate range merges (tunable via `--close-min`, `--close-max`) + duplicate-spelling detection (groups ALL classes by generated declarations, catching `cols-1.3`/`cols-1:3`, `span`/`colspan`, both keyword bp positions, `fw-400`/`fw-normal`) |
| `bin/dopamine-update.js` | Prints update-check message |
| `lib/runner.js` | Orchestrator: scan → extract → parse → generate → write (+ optional manifest + Sass functions file) |
| `lib/scanner.js` | `resolveFiles` (file / dir / glob) + `readFile` — uses the `glob` dep |
| `lib/parser.js` | `extractClasses` (attribute-only regex, returns Set), `extractClassCounts` (same regex, returns Map<name, count>), `parseClass` → descriptor, `diagnoseClass` (explain-why-it-failed), `resolveViewport` (fluid clamp range) |
| `lib/counter.js` | `collectClassCounts(filePaths)` — loops files, sums `extractClassCounts` into one Map. Used by `bin/dopamine-audit.js`. |
| `lib/config.js` | `loadConfig` (with defaults merge) + `PREFIX_MAP` — the canonical prefix→CSS table (load-bearing) |
| `lib/generator.js` | Descriptor → CSS rule string: `buildClamp`, `generateRule`, selector escaping |
| `lib/grid-parser.js` | `parseGridClass` for keyword / container / cols classes + `KEYWORD_MAP` |
| `lib/grid-generator.js` | Keyword / container / cols rule emission |
| `lib/sass-generator.js` | Auto-generates `_dopamine-functions.scss` alongside `.scss` output, parameterized by the user's config |
| `lib/cli-options.js` | Merges config-file hints with CLI args (`applyConfigHints`) — single spot to edit when adding a flag with a config alias |
| `lib/manifest.js` | Optional `--manifest <path>` JSON output — v2 schema: `{ version: 2, generated, classes: [{ name, count }] }` where `count` is occurrences across scanned templates (safelist-only classes get `count: 0`) |
| `lib/init.js` | `scaffoldProject` for `dopamine init` (copies `starter/`) |
| `lib/update-message.js` | Builds the message for `dopamine-update` |

## Compile pipeline

```
CLI (bin/dopamine.js)
  → applyConfigHints (cli-options.js)    merges CLI flags with dopamine.config.json
  → resolveFiles (scanner.js)             finds templates
  → extractClasses (parser.js)            pulls classes from class="..." attributes ONLY
  → parseClass (parser.js) → descriptor  |  parseGridClass (grid-parser.js) → grid descriptor
  → generateRule (generator.js) / generateGridRule (grid-generator.js) → CSS strings
  → runner.js buffers rules, groups by breakpoint, writes output + optional manifest + functions file
```

When you need to change behavior, map it to this flow first — the right file is usually obvious.

## Design conventions

Load-bearing rules. Do not break without a strong reason.

- **Numbers are pixels, converted to rem** (divided by 16). `fs-16` → `font-size: 1rem`.
- **Fluid ranges with `-min-max`**. `fs-16-48` → `clamp()` across the viewport. Supported by `fs`, `p(xytbse)`, `m(xytbse)`, `gap(xy)`, `w`, `maxw`, `minw`, `radius`, and the position offsets (`top`, `bottom`, `start`, `end`, `inset`). *Not* height prefixes, `lh`, `ls`, `order`, or `z` (all `fixedOnly`).
- **Inline viewport override with `--vpMin-vpMax`**. `fs-16-48--320-1440` overrides the default clamp range for that class. The `--` is literal.
- **Unit suffix `-N<unit>`** for sizing prefixes only (`w`, `h`, `maxw`, `minw`, `maxh`, `minh` — gated by `allowsUnits: true` in `PREFIX_MAP`). Units: `%`, `vw`, `vh`, `vmin`, `vmax`, `svw`, `svh`, `lvw`, `lvh`, `dvw`, `dvh`, `ch`. No fluid mode for units (`w-50%-80%` is rejected — semantically muddy).
- **Breakpoint prefix `-sm-/-md-/-lg-/-xl-/-xxl-`** goes right after the prefix: `fs-md-24-48`. Wraps the rule in `@media (min-width: …)`. Keywords accept the breakpoint segment **anywhere after the first word** — `text-md-center` (middle, matches numeric position + Bootstrap) and `text-center-md` (end, legacy) both parse; `parseGridClass` strips the one segment that names a breakpoint and requires the remainder to be a known keyword, exact keyword match always winning first. Breakpoint-prefixed fluid classes use the **global viewport** for clamp math (they are NOT re-scoped to the breakpoint's own range — deliberate decision; see `resolveViewport` in `lib/parser.js`).
- **Auto keyword** for margin (`m-auto`, `mx-auto`, `ms-auto`, etc.) and sizing (`w-auto`, `h-auto`), with breakpoint variants (`w-md-auto`). Matched by `AUTO_PATTERN` / `AUTO_BP_PATTERN` in `lib/parser.js` — the margin char class is `m[xytbse]?` (note: `s`/`e` for logical start/end, not the older `l`/`r`).
- **Logical inline properties** — `ps`/`pe`/`ms`/`me` emit `padding-inline-start/end`, `margin-inline-start/end`. `px`/`py`/`mx`/`my` still emit the two physical properties (symmetric — functionally identical to the logical shorthand, left as-is for backwards-looking readability).
- **Negative values via `n` prefix** (`mt-n10` → `-0.625rem`, `ls-n5` → `-0.05em`, `order-n1` → `-1`). Opt-in per prefix via `allowsNegative: true` in `PREFIX_MAP` — currently on all margin prefixes, `ls`, `order`, and `z`. Regex-level: value capture is `n?\d+`; parsed via `parseSignedInt` (normalizes `-0` → `0`). The `n` was chosen over `--` to avoid colliding with the `--vpMin-vpMax` inline viewport override.
- **Decimal values via `allowsDecimal: true`** in `PREFIX_MAP` — currently `lh` only (`lh-1.5` → `line-height: 1.5`). Every other prefix takes integers; `fs-16.5` is rejected. Gated in `parseClass` (`lib/parser.js`) for both the fixed and fluid value paths. Note `cols-1.3` is a **ratio** (`1fr 3fr`), not a decimal — different code path (`lib/grid-parser.js`).
- **Heights are `fixedOnly`** — `h`, `maxh`, `minh` reject fluid ranges. Reason: fluid clamp scales by viewport *width*, which misbehaves on portrait viewports. Use viewport units instead (`h-100dvh`, `minh-80svh`).
- **`ls` letter-spacing is percent-of-font-size** (divisor 100 + unit='em' — `em` *is* percent-of-font-size in CSS): `ls-5` = 5% tracking → `letter-spacing: 0.05em`. Matches the Tailwind tracking scale. `fixedOnly` by design — fluid letter-spacing mixes `em` and `vw` awkwardly. Frame it as percent in user-facing docs, never as "divide by 100".
- **`order` is unitless + `fixedOnly`** — `order-1` → `order: 1`. Supports negatives via `allowsNegative`.
- **`span` / `rowspan` (grid-child placement)** use `valuePrefix: 'span '` in `PREFIX_MAP` — generator prepends the keyword to the numeric output: `span-3` → `grid-column: span 3`. Any future prefix whose output needs a keyword+number shape can opt in the same way.
- **Scanning sources** — `extractClasses` reads from three places, in this order:
  1. Literal `class="..."` / `className="..."` attribute values (including ternaries like `class="{{ c ? 'fs-16' : 'fs-20' }}"` — both branches captured).
  2. Twig `{% set <var> = ... %}` RHS (array, ternary, or bare string). Gated by a cheap `content.includes('{%')` so HTML-only projects pay nothing.
  3. `addClass(...)` call arguments (any shape — `['a', 'b']`, `'a b'`, or multi-arg with ternaries). Gated by `content.includes('addClass(')`.

  All three pipe through `parseClass`, so tokens that aren't class-shaped (`{{`, `?`, translation strings, identifier references) are silently dropped before reaching CSS or manifest. Bare prose, `<code>` tags, comments, and JS expressions remain ignored. Dynamic concatenation like `'block-' ~ slug` extracts only the literal prefix (dropped by `parseClass`) — runtime-computed final names still go in `dopamine-safelist.txt`.
- **`cols-N` dot notation is a ratio list**: `cols-1.3` → `1fr 3fr`, `cols-1.2.1` → `1fr 2fr 1fr`. Dots ≠ decimals here. Colons are an equivalent spelling (`cols-1:3` ≡ `cols-1.3`) — normalized to dots at parse time, so generator/validator only ever see dots.
- **`stack` is the only child-combinator prefix**: `childCombinator: true` in `PREFIX_MAP` makes the generator emit `:where(.stack-16-32) > * + * { margin-top: … }` instead of styling the class itself. The `:where()` is load-bearing — it zeroes specificity so any `mt-*` on a child overrides the stack regardless of source order. Don't remove it.
- **`cols-fit-N` / `cols-fill-N` are the RAM pattern**: `repeat(auto-fit|fill, minmax(min(Nrem, 100%), 1fr))`. Single minimum only — no max by design (`1fr` caps growth; a max would leave dead row space and force a justify-content decision). `diagnoseClass` catches `cols-fit-250-350` and must stay ahead of the unknown-breakpoint check, which would misread `fit` as a breakpoint. Breakpoint goes after the compound prefix: `cols-fit-md-300`.
- **`ratio` uses slash notation**: `ratio-16/9` → `aspect-ratio: 16 / 9`. Its PREFIX_MAP entry carries `special: true`, which (like `grid: true`) keeps the prefix out of the generic fixed/fluid numeric paths — it only parses via its own regexes.
- **Position offsets are logical**: `start`/`end` → `inset-inline-start/end` (matching `ps`/`pe`); `top`/`bottom`/`inset` map 1:1. Fluid + negative capable. `absolute inset-0` is the overlay pattern — no dedicated keyword, the numeric path handles value 0.
- **Multi-declaration keywords** use `props: [[prop, value], ...]` in `KEYWORD_MAP` (`truncate`, `sr-only`) instead of the single `prop`/`value` pair.

## Adding features — quick checklists

**Add a new prefix:**
1. `lib/config.js` — add entry to `PREFIX_MAP`. Decide: `props`, `unitless`, `divisor`, `unit`, `valuePrefix`, `fixedOnly`, `allowsUnits`, `allowsNegative`, `allowsDecimal`.
2. Add a representative class to `test/fixtures/golden.html` (cover fixed + fluid + breakpoint + negative if applicable).
3. `UPDATE_GOLDEN=1 npm test`.
4. Update the Value Prefixes table in `README.md`.

**Enable negative values on an existing prefix:**
1. `lib/config.js` — add `allowsNegative: true` to the PREFIX_MAP entry.
2. Add a negative class (`prefix-nN`) to `test/fixtures/golden.html`.
3. `UPDATE_GOLDEN=1 npm test` and confirm the rejection tests in `cli.test.js` still pass (the "n-prefix: negatives rejected on disallowed prefixes" test must still catch unrelated prefixes).
4. Mention it in the README notes section.

**Add a new unit suffix:**
1. `lib/parser.js` — add to the `UNIT_RE` alternation.
2. Add a class using the new unit to `test/fixtures/golden.html`.
3. `UPDATE_GOLDEN=1 npm test`.
4. Update the README note listing supported units.

**Add a new keyword:**
1. `lib/grid-parser.js` — add entry to `KEYWORD_MAP`. Single declaration: `{ prop, value }`. Multiple declarations: `{ props: [[prop, value], ...] }` (see `truncate`, `sr-only`).
2. Add the keyword (+ breakpoint variant) to `test/fixtures/golden.html`.
3. `UPDATE_GOLDEN=1 npm test`.
4. Update the Keyword Classes table in `README.md`.

**Add a new diagnostic:**
1. `lib/parser.js` — extend `diagnoseClass`. Put the new pattern check in priority order (most specific first).
2. Add a sub-case to the `diagnoseClass explains common mistakes` test in `test/cli.test.js`.
3. Add the triggering class to `test/fixtures/golden.classes.txt` and refresh the diagnostics golden.

**Change generator output shape:**
Any change that alters emitted CSS (rounding, escaping, rule formatting, breakpoint grouping) will fail the golden test. If intentional: `UPDATE_GOLDEN=1 npm test`, review the diff, commit code change + refreshed fixtures **in the same commit**.

## Canonical references

- **`docs/llms.txt`** — syntax summary for AI agents reading the docs site. Mirrors the cheat sheet in `starter/AGENTS.md`; update both when syntax changes.
- **`README.md`** — user-facing class syntax. The golden test does NOT guard the README, so **update it manually** when `PREFIX_MAP` / `UNIT_RE` / `KEYWORD_MAP` change.
- **`test/fixtures/golden.html`** — every supported class shape in one file. Executable reference for "what syntax works right now."
- **`test/fixtures/golden.expected.*`** — current compiled output, committed. Never hand-edit; regenerate via `UPDATE_GOLDEN=1`.
- **`dopamine.config.json`** (root) — default breakpoints + viewport. `docs/dopamine.config.json` is a separate config for the docs site.
- **`TO-DO.md`** — unscheduled backlog with design decisions and release batching notes. Check it before re-litigating a syntax decision (slash vs dots, colon alias, etc. are settled there).

## Testing workflow

- **`npm test`** — runs the full suite (unit + integration + golden + manifest + scaffolding).
- **`UPDATE_GOLDEN=1 npm test`** — regenerates the three `test/fixtures/golden.expected.*` files when output intentionally changes.
- **`prepublishOnly` hook** — `npm test` runs before `npm publish`. Can't ship a broken build.

## Performance

Opt-in phase timings:
```
DOPAMINE_TIMING=1 node bin/dopamine.js <input> --manifest out.json
```
Prints a `scan / parse / generate / manifest` breakdown after the build summary.

Reproducible benchmark:
```
node scripts/bench.js --files 200 --classes-per-file 100
```

Measured at 200 files × 100 classes (2026-04-15, WSL2):
- **Full build: ~20 ms median.**
- Manifest write: ~7 ms (object serialize + writeFile).
- Scan phase: ~11 ms (Map-based counting, same regex as before).
- Watch mode reruns the same pipeline on every save — perceptually instant at this scale.

`writeManifest` also skips the write when the new manifest is identical to the existing file (content-compared). This prevents the extension's `FileSystemWatcher` from firing on no-op rebuilds. Logged as `Manifest unchanged → skipped write` only when `DOPAMINE_TIMING=1`.

Test file layout:
- `test/cli.test.js` — parser, generator, extractor, diagnostic + CLI integration
- `test/golden.test.js` — full-pipeline snapshot
- `test/manifest.test.js` — manifest + CLI spawn patterns (copy this shape when adding new CLI integration tests)
- `test/audit.test.js` — dopamine-audit binary (duplicate-spelling detection)
- `test/init.test.js` — `scaffoldProject`
- `test/update.test.js` — update-message
- `test/playground.test.js` — docs playground core (`docs/src/compile.js`): CSS parity with the CLI, custom range, readout helpers, share-link hash

## Gotchas

- **Default breakpoints merge with user config.** `loadConfig` does `{...defaults.breakpoints, ...user.breakpoints}`. To remove a default (e.g. `xxl`), set it to `null` in user config — omitting keeps the default. That's why the golden fixture triggers the unknown-breakpoint diagnostic via `fs-xxxl-16`, not `fs-xxl-16`.
- **Generated header includes a timestamp** — all tests and golden snapshots use `--no-header` to keep output stable. Don't remove the timestamp from user-facing output; just strip the header in tests.
- **Selector escaping is automatic** — `escapeSelector` in `generator.js` + `grid-generator.js` handles `%`, `.`, and other non-alphanumerics. Don't pre-escape in `PREFIX_MAP` props.
- **`_dopamine-functions.scss` is auto-generated** alongside `.scss` output. The standalone `addons/sass/_dopamine-functions.scss` is a separate hand-authored file with default values baked in — consumers pick one based on whether they run the CLI or not.
- **`container-N` does NOT support breakpoint variants** — `container-md-1200` doesn't parse. Known gap; not fixed.
- **Width fluid-ranges still exist** — while `h`/`maxh`/`minh` are `fixedOnly`, `w`/`maxw`/`minw` still accept fluid ranges. Intentional — widths scale sensibly with viewport width.
- **`cli-options.js` `applyConfigHints` is the single reconciliation point** between CLI flags and config-file values. New flags that should have a config alias: edit there.

## Components — notes for maintainers

Components are hand-authored (`addons/components/<name>/<name>.{scss,js}`), outside the generator's purview. Each file pair is independent — no shared runtime — and the SCSS build picks them up via the glob `addons/components:css/components`. Adding a new component = new directory + two files; no registry, no init.js edit.

**menu-drawer** has the most moving parts; load-bearing decisions:

- **Two modes, one markup.** Below `$menu-drawer-bp` (default 992px) `.menu-dropdown-0` becomes a fixed right-sliding drawer; above, the same panel is an absolute-positioned dropdown under its parent `<li>`. The JS drives `.menu-drawer--open` on the `<li>` for both modes (BEM-aligned with `.modal--open` etc.). Mobile-only machinery (injected back/title header, viewport sizing via `--menu-drawer-top` / `visualViewport`, focus trap, `role="dialog"` / `aria-modal`) is gated inside `if (isMobile())` blocks.
- **Trigger detection is class-structural, not attribute-based.** A trigger is any `<a>` or `<span>` direct child of `.menu-level-0 > .menu-item` whose `<li>` also contains a direct-child `.menu-dropdown-0`. No `data-toggle="dropdown"` is read — Bootstrap is not assumed. Three real Drupal markup samples (Kraft, HelleniQ, The Ellinikon) drove this shape; all tests should keep passing against those.
- **Click-to-toggle is the default on desktop; hover is opt-in** via `.menu-drawer-hover` on the root `<ul>`. Don't re-add `:hover`/`:focus-within` to the always-on rule — that was deliberately moved behind the modifier so touch devices on desktop viewports behave predictably.
- **Two breakpoint knobs must stay in sync.** SCSS `$menu-drawer-bp` and JS `window.DOPE_MENU_DRAWER_BP` are independent; if you change one, document the other. A single source of truth would need new infrastructure we don't have.
- **Title extraction skips `aria-hidden` children** via `titleFor(trigger)`. Don't revert to `trigger.textContent` — visible chevrons / decorative icons leak in. Authors can override with `data-menu-drawer-title="…"`.
- **Header injection is idempotent and skip-if-present.** If the server-rendered markup already ships a `.menu-drawer-header`, the component leaves it alone — important for localized / icon-font back buttons (HelleniQ's `back-top-main-menu` row).
- **`df:menu:close` is the integration point** with the outer burger `.menu` component. Don't replace it with a Bootstrap-specific hook (`hide.bs.collapse`) — the dopamine port deliberately dropped that.
- **`refresh()` on the public API** re-scans for roots; for SPAs that inject nav markup after load. `attach(root)` is idempotent via `data-drawer-attached`, so re-calling `refresh` is safe.

## Docs playground

`docs/playground.html` compiles classes in the browser with the `lib/` parser and generators, unchanged. `docs/src/compile.js` (no DOM) copies the runner's rule loop + `@media` grouping and the `DEFAULTS` viewport/breakpoints (neither is exported), with one viewport range for every prefix; `docs/src/playground.js` is the UI. `test/playground.test.js` runs the real CLI on every class in `golden.html` and asserts identical CSS — **if you change the runner's output order or the defaults, that test fails until `compile.js` matches**. The preview is a sandboxed iframe (`sandbox=""`, no scripts, opaque origin) and user input reaches the page only via `textContent` or escaped attributes.

`node scripts/build-playground.js` bundles both into `docs/playground.js` — a ~50-line CommonJS bundler, no dependency, that stubs `fs`/`path` (only `loadConfig` uses them). It is not wired into `docs:build`: **re-run it and commit the bundle after any change to `docs/src/` or to the `lib/` parser/generators/`PREFIX_MAP`**, or the live playground drifts from the CLI.

## Where NOT to edit

- **`docs/scss/_dopamine.scss`** — auto-generated by `npm run docs:dopamine`. Edit sources in `docs/*.html`.
- **`docs/playground.js`** — generated by `node scripts/build-playground.js`. Edit `docs/src/`.
- **`test/fixtures/golden.expected.*`** — regenerated via `UPDATE_GOLDEN=1 npm test`. Never hand-edit.
- **`addons/components/*.{scss,js}`** — hand-authored component CSS/JS. Not under the generator's purview; golden test doesn't cover them. Scaffolding tests (`test/init.test.js`) verify they ship correctly.
- **`addons/sass/_dopamine-functions.scss`** — hand-authored standalone Sass addon. Separate from the auto-generated `_dopamine-functions.scss` (generated one lives in the output `scss/` dir); both ship.
- **`starter/`** — templates copied by `scaffoldProject` during `dopamine init`. Changes affect new-project scaffolds; `test/init.test.js` guards shape.
