'use strict';

// Browser UI for docs/playground.html, bundled into docs/playground.js by
// scripts/build-playground.js (node scripts/build-playground.js).
//
// The preview is a sandboxed iframe (no scripts, opaque origin) that is really
// W px wide, so vw and @media resolve natively; it is scaled down to fit the
// stage, at one fixed scale so the frame visibly grows with the slider.
// Everything user-typed reaches the page through textContent or an escaped
// attribute, never innerHTML.

const {
  MAX_INPUT, DEFAULT_RANGE, compile, propKey, sameKind, pixelValues, valueAt, columnsAt, parseHash, buildHash,
} = require('./compile');

const $ = id => document.getElementById(id);
const ui = {
  input: $('pg-classes'), share: $('pg-share'),
  unknown: $('pg-unknown'), unknownTitle: $('pg-unknown-title'), unknownHint: $('pg-unknown-hint'),
  readoutW: $('pg-readout-w'), readoutV: $('pg-readout-v'),
  dim: $('pg-dim'), dimLabel: $('pg-dim-label'), area: $('pg-area'), viewport: $('pg-viewport'), frame: $('pg-frame'),
  slider: $('pg-slider'), width: $('pg-width'), ticks: $('pg-ticks'),
  vpMin: $('pg-vpmin'), vpMax: $('pg-vpmax'), reset: $('pg-reset'),
  css: $('pg-css'), copyCss: $('pg-copy-css'), curve: $('pg-curve'), curveNote: $('pg-curve-note'),
};
const examples = [...document.querySelectorAll('[data-classes]')];
const devices  = document.querySelectorAll('[data-width]');
const tokensOf = s => s.split(/\s+/).filter(Boolean);
// A chip is on when the line sets each of its properties, whatever the value
// (an edited fs-20-60 still counts as Size).
const isOn     = (chip, tokens) => tokensOf(chip.dataset.classes).every(c => tokens.some(t => sameKind(t, c)));
const keysOf   = chip => tokensOf(chip.dataset.classes).map(propKey);

const NB  = ' ';
const SVG = 'http://www.w3.org/2000/svg';

// Scaffold inside the preview, before the compiled CSS so the classes win.
// display:grid + gap 8px make gap-* and cols-* visible without typing `grid`.
const PREVIEW_CSS = [
  '*,*::before,*::after{box-sizing:border-box}',
  'html{overflow-x:hidden}', // taller content scrolls inside the frame
  'body{margin:0;padding:16px;font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#0f0f0f;background:#fff}',
  '.pg-sample{display:grid;gap:8px;background:#f4f4f2;border:2px solid #0f0f0f;border-radius:12px}',
  // Boxes inherit font and line height from .pg-sample, so fw-*/lh-* classes show.
  '.pg-sample>div{padding:.35em .5em;border:2px solid #0f0f0f;border-radius:8px}',
  '.pg-sample>:nth-child(1){background:#7dd3fc}.pg-sample>:nth-child(2){background:#fdba74}.pg-sample>:nth-child(3){background:#f9a8d4}',
].join('\n');

const state = { range: { ...DEFAULT_RANGE }, w: 880, result: null };

// The slider spans the default 320–1440, stretched to cover a custom range.
const domain = () => ({ min: Math.min(320, state.range.min), max: Math.max(1440, state.range.max) });
const clampW = w => Math.min(domain().max, Math.max(domain().min, Math.round(w) || 0));
const escAttr = s => s.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const short = s => (s.length > 40 ? s.slice(0, 40) + '…' : s);

function debounce(fn, ms) {
  let t;
  return () => { clearTimeout(t); t = setTimeout(fn, ms); };
}

function el(tag, attrs = {}, text) {
  const e = tag.ns ? document.createElementNS(SVG, tag.ns) : document.createElement(tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (text != null) e.textContent = text;
  return e;
}

// ── Class input → CSS, preview document, unknown message ───────────────────

function recompile() {
  state.result = compile(ui.input.value, state.range);
  const { css, classes, unknown } = state.result;

  ui.unknown.hidden = unknown.length === 0;
  if (unknown.length) {
    const names = unknown.slice(0, 5).map(u => short(u.cls)).join(', ');
    const more = unknown.length > 5 ? ` and ${unknown.length - 5} more` : '';
    ui.unknownTitle.textContent = `Unknown class${unknown.length > 1 ? 'es' : ''}: ${names}${more}`;
    const reasons = unknown.filter(u => u.reason).slice(0, 5)
      .map(u => (unknown.length === 1 ? u.reason : `${short(u.cls)}: ${u.reason}`));
    ui.unknownHint.replaceChildren(...(reasons.length ? reasons : ['Skipped. The other classes still compile.'])
      .map(text => el('p', {}, text)));
  }

  ui.css.replaceChildren(...(css ? css.split('\n') : ['/* nothing to compile yet */']).map(cssLine));
  ui.copyCss.dataset.copy = css;

  ui.frame.srcdoc = '<!doctype html><meta charset="utf-8">'
    + `<style>${PREVIEW_CSS}\n${css}</style>`
    + `<div class="pg-sample ${escAttr(classes.join(' '))}"><div>Write pixels,<br>get fluid CSS</div><div>One class,<br>every screen</div><div>Type that<br>scales smoothly</div></div>`;

  const typed = tokensOf(ui.input.value);
  examples.forEach(b => b.setAttribute('aria-pressed', String(isOn(b, typed))));
  render();
}

// One block per line; wrapped lines hang under their own indent.
function cssLine(text) {
  const indent = text.length - text.trimStart().length;
  const kind = text.startsWith('/*') ? ' pg-line--comment' : /[{}]$/.test(text) ? ' pg-line--rule' : '';
  const line = el('span', { class: 'pg-line' + kind }, text.trim() || '​');
  line.style.setProperty('--i', indent);
  return line;
}

// ── Width → frame, slider, readout, curve, share link ───────────────────────

function render() {
  const d = domain();
  const W = state.w;
  const S = ui.area.clientWidth;
  const k = S / d.max;
  const H = Math.round(Math.min(440, Math.max(170, S * 0.38)));

  ui.area.style.height = `${H}px`;
  ui.viewport.style.width = ui.dim.style.width = `${W * k}px`;
  Object.assign(ui.frame.style, { width: `${W}px`, height: `${H / k}px`, transform: `scale(${k})` });
  ui.dimLabel.textContent = `${W}px`;

  ui.slider.style.setProperty('--x0', d.min / d.max);
  ui.slider.style.setProperty('--fill', `${((W - d.min) / (d.max - d.min)) * 100}%`);
  Object.assign(ui.width, { min: d.min, max: d.max, value: W });
  ui.width.setAttribute('aria-valuetext', `${W}px`);
  drawTicks(S * (1 - d.min / d.max), d);

  const { classes, config } = state.result;
  const values = pixelValues(classes, config, W).map(v => `${v.label}${NB}${Math.round(valueAt(v, W))}px`);
  const cols = columnsAt(classes, config, W);
  if (cols) values.push(`columns${NB}${cols}`);
  ui.readoutW.textContent = `${W}px`;
  ui.readoutV.textContent = values.join(' · ') || 'add a class to see it scale';

  devices.forEach(b => b.setAttribute('aria-pressed', String(+b.dataset.width === W)));
  ui.share.dataset.copy = location.href.split('#')[0]
    + buildHash({ classes: ui.input.value.trim(), w: W, range: state.range });
  drawCurve();
}

// Range ends in bold, breakpoints in between when there's room.
function drawTicks(trackPx, d) {
  const { min, max } = state.range;
  const px = q => ((q - d.min) / (d.max - d.min)) * trackPx;
  const room = (a, b) => Math.abs(px(a) - px(b)) >= 44; // two labels side by side, e.g. "xxl" + "1440"
  const ticks = [[min, String(min), true], [max, String(max), true]];
  if (d.min !== min && room(d.min, min)) ticks.push([d.min, String(d.min), false]);
  if (d.max !== max && room(d.max, max)) ticks.push([d.max, String(d.max), false]);
  for (const [name, q] of Object.entries(state.result.config.breakpoints)) {
    if (q > d.min && q < d.max && ticks.every(([t]) => room(q, t))) ticks.push([q, name, false]);
  }
  ui.ticks.replaceChildren(...ticks.map(([q, text, strong]) => {
    const t = el('span', { class: `pg-tick${strong ? ' is-range' : ''}${q === d.max ? ' is-end' : ''}` }, text);
    t.style.setProperty('--p', (q - d.min) / (d.max - d.min));
    return t;
  }));
}

// Value vs screen width for each pixel class without a breakpoint (max 4).
function drawCurve() {
  const CW = ui.curve.clientWidth;
  if (!CW) return;
  const CH = 190;
  const W = state.w;
  const { min, max } = state.range;
  const { classes, config } = state.result;
  const series = pixelValues(classes, config, Infinity).filter(v => !v.breakpoint).slice(0, 4);

  const d = domain();
  const pad = 0.14 * (d.max - d.min);
  const X = q => ((q - (d.min - pad)) / (d.max - d.min + 2 * pad)) * CW;
  const top = Math.max(16, ...series.map(v => Math.max(v.min, v.max))) * 1.2;
  const bottom = Math.min(0, ...series.map(v => Math.min(v.min, v.max)));
  const Y = v => CH - ((v - bottom) / (top - bottom)) * CH;
  const svg = (tag, attrs, text) => el({ ns: tag }, attrs, text);

  const nodes = [
    svg('rect', { class: 'pg-curve__band', x: X(min), y: 0, width: X(max) - X(min), height: CH }),
    svg('line', { class: 'pg-curve__axis', x1: 0, x2: CW, y1: CH, y2: CH }),
  ];
  const labels = [];
  series.forEach((v, i) => {
    const points = v.min === v.max
      ? `0,${Y(v.min)} ${CW},${Y(v.min)}`
      : `0,${Y(v.min)} ${X(v.vpMin)},${Y(v.min)} ${X(v.vpMax)},${Y(v.max)} ${CW},${Y(v.max)}`;
    nodes.push(svg('polyline', { class: `pg-curve__line${i ? ' is-dashed' : ''}`, points }));
    labels.push({ text: v.label, y: Y(v.max) - 7 });
  });
  labels.sort((a, b) => a.y - b.y).forEach((l, i, all) => {
    l.y = Math.max(l.y, 12, i ? all[i - 1].y + 14 : 0);
    nodes.push(svg('text', { class: 'pg-curve__label', x: CW, y: l.y, 'text-anchor': 'end' }, l.text));
  });
  nodes.push(svg('line', { class: 'pg-curve__marker', x1: X(W), x2: X(W), y1: 0, y2: CH }));
  series.forEach(v => nodes.push(svg('circle', { class: 'pg-curve__dot', cx: X(W), cy: Y(valueAt(v, W)), r: 6 })));
  nodes.push(
    svg('text', { class: 'pg-curve__tick', x: X(min), y: CH + 17, 'text-anchor': 'middle' }, String(min)),
    svg('text', { class: 'pg-curve__tick', x: X(max), y: CH + 17, 'text-anchor': 'middle' }, String(max)),
    svg('text', { class: 'pg-curve__note', x: (X(min) + X(max)) / 2, y: CH + 17, 'text-anchor': 'middle' }, 'clamp() range'),
  );

  ui.curve.setAttribute('viewBox', `0 0 ${CW} ${CH + 24}`);
  ui.curve.setAttribute('aria-label', series.length
    ? series.map(v => `${v.label} ${v.min}px at ${v.vpMin}px to ${v.max}px at ${v.vpMax}px`).join('; ')
    : 'No values to plot');
  ui.curve.replaceChildren(...nodes);
  ui.curveNote.textContent = series.length
    ? `Flat outside ${min}–${max}px: the clamp() keeps each value between the min and max in the class name.`
    : 'Add a fluid class like fs-16-48 to plot it.';
}

// ── Clamp range ─────────────────────────────────────────────────────────────

function setRange(range) {
  state.range = range;
  const custom = range.min !== DEFAULT_RANGE.min || range.max !== DEFAULT_RANGE.max;
  for (const input of [ui.vpMin, ui.vpMax]) {
    input.classList.toggle('is-custom', custom);
    input.removeAttribute('aria-invalid');
  }
  ui.reset.hidden = !custom;
  state.w = clampW(state.w);
  recompile();
}

// Typing in a range field: keep the last valid range until both numbers make sense.
function readRange() {
  const min = parseInt(ui.vpMin.value, 10);
  const max = parseInt(ui.vpMax.value, 10);
  if (min > 0 && max > min && max <= 10000) return setRange({ min, max });
  ui.vpMin.setAttribute('aria-invalid', 'true');
  ui.vpMax.setAttribute('aria-invalid', 'true');
}

function autosize() {
  ui.input.style.height = 'auto';
  ui.input.style.height = `${ui.input.scrollHeight}px`;
}

// ── Wiring ──────────────────────────────────────────────────────────────────

const recompileSoon = debounce(recompile, 150);
const readRangeSoon = debounce(readRange, 150);

ui.input.maxLength = MAX_INPUT;
ui.input.addEventListener('input', () => { autosize(); recompileSoon(); });
ui.width.addEventListener('input', () => { state.w = clampW(+ui.width.value); render(); });
ui.vpMin.addEventListener('input', readRangeSoon);
ui.vpMax.addEventListener('input', readRangeSoon);
ui.reset.addEventListener('click', () => {
  ui.vpMin.value = DEFAULT_RANGE.min;
  ui.vpMax.value = DEFAULT_RANGE.max;
  setRange({ ...DEFAULT_RANGE });
});
devices.forEach(b => b.addEventListener('click', () => { state.w = clampW(+b.dataset.width); render(); }));
// Example chips switch a property on or off, matched by what classes set
// (propKey), never by exact name, so a class is never doubled.
// Off: drop whatever sets the chip's properties (an edited value too), except
// what another active chip needs (`grid`). On: the other chips of its group
// (the layouts) go, and each chip class replaces what sets the same thing,
// unless the line already has one (an edited value stays).
examples.forEach(b => b.addEventListener('click', () => {
  let next = tokensOf(ui.input.value);
  const drop = keys => { next = next.filter(t => !keys.includes(propKey(t))); };
  const own = keysOf(b);
  if (isOn(b, next)) {
    const kept = examples.filter(o => o !== b && isOn(o, next)).flatMap(keysOf);
    drop(own.filter(k => !kept.includes(k)));
  } else {
    const rivals = examples.filter(o => o !== b && o.dataset.group && o.dataset.group === b.dataset.group);
    drop(rivals.flatMap(keysOf).filter(k => !own.includes(k)));
    for (const c of tokensOf(b.dataset.classes)) {
      if (next.some(t => sameKind(t, c))) continue;
      drop([propKey(c)]);
      next.push(c);
    }
  }
  ui.input.value = next.join(' ');
  autosize();
  recompile();
}));
window.addEventListener('resize', debounce(() => { autosize(); render(); }, 100));

// A shared link (#c=…&w=…&r=…) restores classes, width and range.
const shared = parseHash(location.hash);
if (shared.classes != null) ui.input.value = shared.classes;
if (shared.w) state.w = shared.w;
const startRange = shared.range || DEFAULT_RANGE;
ui.vpMin.value = startRange.min;
ui.vpMax.value = startRange.max;
autosize();
setRange({ ...startRange });
