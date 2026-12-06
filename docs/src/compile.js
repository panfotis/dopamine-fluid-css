'use strict';

// Playground core: no DOM, so test/playground.test.js runs it in node.
// Bundled with playground.js into docs/playground.js (scripts/build-playground.js).
//
// Uses the lib/ parser and generators as they are. compile() mirrors the rule
// loop and @media grouping of lib/runner.js (not exported, writes files);
// test/playground.test.js runs the real CLI on every class in the golden
// fixture and checks the CSS is identical, so a runner change the copy misses
// fails the tests.

const { PREFIX_MAP }                                 = require('../../lib/config');
const { parseClass, resolveViewport, diagnoseClass } = require('../../lib/parser');
const { generateRule }                               = require('../../lib/generator');
const { parseGridClass }                             = require('../../lib/grid-parser');
const { generateGridRule }                           = require('../../lib/grid-generator');

const MAX_INPUT = 5000;
// DEFAULTS from lib/config.js (not exported); the parity test checks them.
const DEFAULT_RANGE = { min: 320, max: 1440 };
const BREAKPOINTS   = { sm: 576, md: 768, lg: 992, xl: 1200, xxl: 1400 };

// One range for every prefix: per-prefix config (prefixes.fs.vpMin) is not exposed.
function makeConfig(range) {
  return { viewport: { ...range }, breakpoints: { ...BREAKPOINTS }, prefixes: {} };
}

/** Classes string → { css, classes (recognized), unknown: [{ cls, reason }], config } */
function compile(input, range) {
  const config = makeConfig(range);
  const tokens = [...new Set(String(input).slice(0, MAX_INPUT).split(/\s+/).filter(Boolean))];
  const grid = [];
  const rules = [];
  const media = {}; // breakpoint → { grid: [], rules: [] }
  const at = bp => (media[bp] = media[bp] || { grid: [], rules: [] });
  const known = new Set();

  for (const cls of tokens) {
    const d = parseClass(cls, config);
    if (!d) continue;
    const vp = d.mode === 'fluid' ? resolveViewport(d, config) : null;
    (d.breakpoint ? at(d.breakpoint).rules : rules).push(generateRule(d, vp, config, false));
    known.add(cls);
  }
  for (const cls of tokens) {
    const g = parseGridClass(cls, config);
    if (!g) continue;
    const r = generateGridRule(g);
    grid.push(...r.base);
    for (const [bp, blocks] of Object.entries(r.media)) at(bp).grid.push(...blocks);
    known.add(cls);
  }

  // Same order as the CLI with --no-header --no-reset: grid, base, then one
  // @media block per breakpoint, smallest first.
  const blocks = [...grid, ...rules];
  for (const [bp, px] of Object.entries(BREAKPOINTS).sort((a, b) => a[1] - b[1])) {
    const inner = media[bp] ? [...media[bp].grid, ...media[bp].rules] : [];
    if (!inner.length) continue;
    const indented = inner.map(r => '  ' + r.replace(/\n/g, '\n  ').trimEnd()).join('\n\n');
    blocks.push(`@media (min-width: ${px}px) {\n${indented}\n}`);
  }

  return {
    css: blocks.join('\n\n'),
    config,
    classes: tokens.filter(t => known.has(t)),
    unknown: tokens.filter(t => !known.has(t)).map(cls => ({ cls, reason: diagnoseClass(cls, config) })),
  };
}

// What a class sets, from its compiled CSS: the properties, plus the breakpoint
// and the child selector if any ('768 grid-template-columns', '> margin-top').
// Two classes with the same key fight over the same thing. null if unknown.
const keyCache = new Map();
function propKey(cls) {
  if (!keyCache.has(cls)) {
    const { css, classes } = compile(cls, DEFAULT_RANGE);
    const media = /@media \(min-width: (\d+)px\)/.exec(css);
    const props = [...css.matchAll(/^ *([a-z-]+):/gm)].map(m => m[1]).sort().join(' ');
    keyCache.set(cls, classes.length ? `${media ? media[1] + ' ' : ''}${css.includes('> *') ? '> ' : ''}${props}` : null);
  }
  return keyCache.get(cls);
}

// Same property and same spelling apart from the numbers: fs-20-60 is a Size
// like fs-16-48, but flex is not grid (both set display) and fw-bold is not fw-900.
const family = cls => cls.replace(/n?\d.*$/, '');
const sameKind = (a, b) => propKey(a) !== null && propKey(a) === propKey(b) && family(a) === family(b);

// ['padding-left', 'padding-right'] → 'padding-x'
function label(props) {
  if (props.length === 1) return props[0];
  return props[0].replace(/-(left|top)$/, (_, side) => (side === 'left' ? '-x' : '-y'));
}

/**
 * Pixel-valued classes (fixed or fluid, no unitless/em prefixes), with what the
 * readout and the curve need. Breakpoint classes are dropped below their
 * breakpoint (`w` = preview width); pass w = Infinity to keep them all.
 */
function pixelValues(classes, config, w) {
  const out = [];
  for (const cls of classes) {
    const d = parseClass(cls, config);
    if (!d || (d.mode !== 'fixed' && d.mode !== 'fluid')) continue;
    const p = PREFIX_MAP[d.prefix];
    if (p.unitless || p.divisor) continue;
    const bp = d.breakpoint ? config.breakpoints[d.breakpoint] : 0;
    if (w < bp) continue;
    const vp = d.mode === 'fluid' ? resolveViewport(d, config) : null;
    out.push({
      cls,
      label: p.childCombinator ? d.prefix : label(p.props), // stack sets margin-top on the children
      breakpoint: d.breakpoint,
      min: d.minPx,
      max: d.maxPx ?? d.minPx,
      vpMin: vp ? vp.vpMin : 0,
      vpMax: vp ? vp.vpMax : 1,
    });
  }
  return out;
}

function valueAt(v, w) {
  const t = Math.min(1, Math.max(0, (w - v.vpMin) / (v.vpMax - v.vpMin)));
  return v.min + (v.max - v.min) * t;
}

// Column count from explicit cols classes at width w (the highest active
// breakpoint wins, as in the CSS). cols-fit/fill depend on layout: null.
function columnsAt(classes, config, w) {
  let best = null;
  for (const cls of classes) {
    const d = parseClass(cls, config);
    if (!d || d.prefix !== 'cols') continue;
    const bp = d.breakpoint ? config.breakpoints[d.breakpoint] : 0;
    if (w < bp || (best && best.bp > bp)) continue;
    best = { bp, d };
  }
  if (!best || !best.d.gridValue) return null;
  const v = best.d.gridValue;
  return v.includes('.') ? v.split('.').length : parseInt(v, 10);
}

// #c=fs-16-48+p-24&w=880&r=320-1440 ⇄ { classes, w, range }
function parseHash(hash) {
  const q = new URLSearchParams(String(hash).replace(/^#/, ''));
  const out = {};
  if (q.has('c')) out.classes = q.get('c').slice(0, MAX_INPUT);
  const w = parseInt(q.get('w'), 10);
  if (w > 0) out.w = w;
  const r = /^(\d+)-(\d+)$/.exec(q.get('r') || '');
  if (r && +r[1] > 0 && +r[1] < +r[2]) out.range = { min: +r[1], max: +r[2] };
  return out;
}

function buildHash({ classes, w, range }) {
  return '#' + new URLSearchParams({ c: classes, w: String(w), r: `${range.min}-${range.max}` }).toString();
}

module.exports = {
  MAX_INPUT, DEFAULT_RANGE, compile, propKey, sameKind, pixelValues, valueAt, columnsAt, parseHash, buildHash,
};
