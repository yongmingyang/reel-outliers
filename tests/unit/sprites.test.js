'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { sprites } = require('../../src/content/sprites.js');

test('every coat and strip is one well-formed SVG of the right size', () => {
  for (const coat of Object.keys(sprites.COATS)) {
    for (const anim of Object.keys(sprites.ANIMS)) {
      const svg = sprites.svg(coat, anim);
      const n = sprites.frames(anim);
      assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), coat + '/' + anim);
      assert.ok(svg.endsWith('</svg>'));
      assert.ok(svg.includes('width="' + n * sprites.W + '" height="' + sprites.H + '"'), coat + '/' + anim + ' size');
      assert.equal((svg.match(/<g /g) || []).length, n, 'one body per frame');
      assert.equal((svg.match(/<g /g) || []).length, (svg.match(/<\/g>/g) || []).length);
      assert.ok(!/NaN|undefined|Infinity/.test(svg), coat + '/' + anim + ' has a bad number');
    }
  }
});

test('strips load nothing from outside themselves', () => {
  for (const coat of Object.keys(sprites.COATS)) {
    for (const anim of Object.keys(sprites.ANIMS)) {
      const svg = sprites.svg(coat, anim).replace('xmlns="http://www.w3.org/2000/svg"', '');
      assert.ok(!/https?:|href|<image|<script|<foreignObject/i.test(svg), coat + '/' + anim);
      // Gradient ids are unique, so frames never share or shadow one another.
      const ids = svg.match(/id="[^"]+"/g) || [];
      assert.equal(new Set(ids).size, ids.length);
      for (const ref of svg.match(/url\(#[^)]+\)/g) || []) assert.ok(ids.includes('id="' + ref.slice(5, -1) + '"'), ref);
    }
  }
});

test('url() is a quoted data URI that is safe inside a stylesheet', () => {
  const v = sprites.url('gold', 'idle');
  assert.ok(v.startsWith('url("data:image/svg+xml,'));
  assert.ok(v.endsWith('")'));
  const body = v.slice('url("'.length, -2);
  assert.ok(!/["'()\s<>]/.test(body));
  assert.equal(decodeURIComponent(body.slice('data:image/svg+xml,'.length)), sprites.svg('gold', 'idle'));
  assert.equal(sprites.url('gold', 'idle'), v);
});

test('only the viral coat wears the crown', () => {
  const crown = /<path transform="rotate\(-16 /;
  assert.ok(crown.test(sprites.svg('gold', 'still')));
  assert.ok(!crown.test(sprites.svg('plain', 'still')));
  assert.ok(!crown.test(sprites.svg('sky', 'still')));
});

test('unknown names fall back instead of throwing', () => {
  assert.equal(sprites.svg('nope', 'idle'), sprites.svg('plain', 'idle'));
  assert.equal(sprites.svg('sky', 'nope'), sprites.svg('sky', 'still'));
  assert.equal(sprites.frames('nope'), 1);
  assert.equal(sprites.frames('idle'), 6);
  assert.equal(sprites.frames('hop'), 4);
});

test('skin() names the user\'s image for a slot, and only a plain file in skins/', () => {
  const RO = globalThis.ReelOutliers;
  const before = { skins: RO.skins, chrome: globalThis.chrome };
  try {
    globalThis.chrome = { runtime: { getURL: (p) => 'chrome-extension://abc/' + p } };
    RO.skins = undefined;
    assert.equal(sprites.skin('gold'), null);
    RO.skins = { typical: 'my scout.gif', notable: '', viral: 'boss.PNG', faces: 'right' };
    assert.equal(sprites.skin('plain').url, 'url("chrome-extension://abc/skins/my%20scout.gif")');
    assert.equal(sprites.skin('sky'), null);
    assert.equal(sprites.skin('gold').url, 'url("chrome-extension://abc/skins/boss.PNG")');
    assert.equal(sprites.skin('gold').faces, 'right');
    assert.equal(sprites.skin('nope'), null);
    assert.equal(sprites.skinFaces(), 'right');
    for (const bad of ['../x.png', 'a/b.png', 'https://example.com/x.png', 'x.js', '.hidden.png', 'a..png', 'x.png")', 7, null]) {
      RO.skins = { viral: bad };
      assert.equal(sprites.skin('gold'), null, String(bad));
    }
    assert.equal(sprites.skinFaces(), 'left');
    // Outside an extension there is nowhere to load it from.
    RO.skins = { viral: 'boss.png' };
    globalThis.chrome = undefined;
    assert.equal(sprites.skin('gold'), null);
  } finally {
    RO.skins = before.skins;
    globalThis.chrome = before.chrome;
  }
});

test('skin() reads stills, strips and one image per pose', () => {
  const RO = globalThis.ReelOutliers;
  const before = { skins: RO.skins, chrome: globalThis.chrome };
  try {
    globalThis.chrome = { runtime: { getURL: (p) => 'x://e/' + p } };
    RO.skins = {
      typical: { idle: 'stand.png', hop: { file: 'jump.png', frames: 4, ms: 480 } },
      notable: 'mark.gif',
      viral: { file: 'boss.png', frames: 6 },
    };
    // A still PNG is moved in code; a strip and a GIF bring their own motion.
    const idle = sprites.skin('plain', 'idle');
    assert.deepEqual([idle.src, idle.frames, idle.motion], ['x://e/skins/stand.png', 1, true]);
    const hop = sprites.skin('plain', 'hop');
    assert.deepEqual([hop.src, hop.frames, hop.ms, hop.motion], ['x://e/skins/jump.png', 4, 480, false]);
    // A pose with no image of its own uses idle.
    assert.equal(sprites.skin('plain', 'sleep').src, 'x://e/skins/stand.png');
    assert.equal(sprites.skin('plain', 'still').src, 'x://e/skins/stand.png');
    assert.equal(sprites.skin('sky', 'still').motion, false);
    const boss = sprites.skin('gold', 'idle');
    assert.deepEqual([boss.frames, boss.ms], [6, 720]);
    // motion can be forced either way; silly frame counts and timings are ignored.
    RO.skins = { viral: { file: 'boss.gif', motion: true, frames: 999, ms: 1 } };
    const forced = sprites.skin('gold', 'idle');
    assert.deepEqual([forced.motion, forced.frames, forced.ms], [true, 1, 120]);
    RO.skins = { viral: { file: 'boss.png', motion: false } };
    assert.equal(sprites.skin('gold', 'idle').motion, false);
    RO.skins = { viral: { idle: { file: '../x.png' } } };
    assert.equal(sprites.skin('gold', 'idle'), null);
  } finally {
    RO.skins = before.skins;
    globalThis.chrome = before.chrome;
  }
});
