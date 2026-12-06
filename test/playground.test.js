'use strict';

const { test }  = require('node:test');
const assert    = require('node:assert');
const fs        = require('fs');
const os        = require('os');
const path      = require('path');
const { execFileSync }       = require('child_process');
const { extractClassCounts } = require('../lib/parser');

const {
  compile, propKey, sameKind, pixelValues, valueAt, columnsAt, parseHash, buildHash,
} = require('../docs/src/compile');

const RANGE  = { min: 320, max: 1440 };
const CLI    = path.join(__dirname, '..', 'bin', 'dopamine.js');
const GOLDEN = path.join(__dirname, 'fixtures', 'golden.html');

// The CLI's CSS for golden.html. No viewport: no config file, so lib defaults.
function cliCss(viewport) {
  const dir    = fs.mkdtempSync(path.join(os.tmpdir(), 'dopamine-pg-'));
  const out    = path.join(dir, 'out.css');
  const config = path.join(dir, 'dopamine.config.json');
  if (viewport) fs.writeFileSync(config, JSON.stringify({ viewport }));
  execFileSync('node', [CLI, GOLDEN, '--ext', 'html', '--config', config, '--out', out, '--no-header', '--no-reset'], { stdio: 'pipe' });
  return fs.readFileSync(out, 'utf8');
}

// compile() copies the runner's rule loop and the lib defaults; this catches drift.
test('playground: CSS identical to the CLI for every golden class', () => {
  const classes = [...extractClassCounts(fs.readFileSync(GOLDEN, 'utf8')).keys()].join(' ');
  assert.strictEqual(compile(classes, RANGE).css, cliCss(null));
  assert.strictEqual(compile(classes, { min: 375, max: 1920 }).css, cliCss({ min: 375, max: 1920 }));
});

test('playground: same CSS shape as the CLI, unknown classes diagnosed', () => {
  const r = compile('fs-16-48 p-24 grid cols-md-3 xyz h-16-48 fs-16-48', RANGE);

  assert.match(r.css, /\.fs-16-48 \{\n {2}font-size: clamp\(1rem, calc\(2\.8571vw \+ 0\.4286rem\), 3rem\);\n\}/);
  assert.match(r.css, /\.p-24 \{\n {2}padding: 1\.5rem;\n\}/);
  assert.ok(r.css.indexOf('.grid') < r.css.indexOf('.fs-16-48'), 'grid rules come first');
  assert.match(r.css, /@media \(min-width: 768px\) \{\n {2}\.cols-md-3 \{/);
  assert.doesNotMatch(r.css, /\/\*/, 'no header, reset or comments');

  assert.deepStrictEqual(r.classes, ['fs-16-48', 'p-24', 'grid', 'cols-md-3']);
  assert.deepStrictEqual(r.unknown.map(u => u.cls), ['xyz', 'h-16-48']);
  assert.strictEqual(r.unknown[0].reason, null);
  assert.match(r.unknown[1].reason, /doesn't support fluid ranges/);
});

test('playground: custom clamp range changes the CSS and the values', () => {
  const r = compile('fs-16-48', { min: 375, max: 1920 });
  assert.match(r.css, /clamp\(1rem, calc\(2\.0712vw \+ 0\.5146rem\), 3rem\)/);

  const [fs] = pixelValues(r.classes, r.config, 1440);
  assert.strictEqual(Math.round(valueAt(fs, 1440)), 38);
  assert.strictEqual(valueAt(fs, 2400), 48);
  assert.strictEqual(valueAt(fs, 100), 16);
});

test('playground: readout helpers', () => {
  const r = compile('fs-16-48 p-24 px-16-48 lh-1.5 grid cols-md-3 fs-lg-20', RANGE);

  const at880 = pixelValues(r.classes, r.config, 880);
  assert.deepStrictEqual(at880.map(v => [v.label, Math.round(valueAt(v, 880))]),
    [['font-size', 32], ['padding', 24], ['padding-x', 32]]);
  assert.strictEqual(pixelValues(r.classes, r.config, 1200).length, 4, 'fs-lg-20 joins at lg');

  assert.strictEqual(columnsAt(r.classes, r.config, 700), null);
  assert.strictEqual(columnsAt(r.classes, r.config, 900), 3);
  assert.strictEqual(columnsAt(['cols-2', 'cols-lg-1.2.1'], r.config, 1000), 3);
});

test('playground: share link round-trips, junk ignored', () => {
  const state = { classes: 'fs-16-48 p-24', w: 880, range: { min: 375, max: 1920 } };
  assert.deepStrictEqual(parseHash(buildHash(state)), state);
  assert.deepStrictEqual(parseHash('#w=-5&r=900-300'), {});
});

// Chips match the line by property, so an edited value is replaced, not doubled.
test('playground: classes that set the same thing', () => {
  assert.strictEqual(propKey('cols-md-3'), '768 grid-template-columns');
  assert.strictEqual(propKey('stack-8-32'), '> margin-top');
  assert.strictEqual(propKey('xyz'), null);
  assert.ok(sameKind('fs-16-48', 'fs-20-60'));
  assert.ok(sameKind('cols-md-3', 'cols-md-4'));
  assert.ok(sameKind('ls-10', 'ls-n5'));
  assert.ok(!sameKind('cols-md-3', 'cols-3'), 'breakpoint differs');
  assert.ok(!sameKind('stack-8', 'mt-8'), 'children vs the element');
  assert.ok(!sameKind('grid', 'flex'), 'same property, different keyword');
  assert.ok(!sameKind('xyz', 'xyz'), 'unknown classes match nothing');
});
