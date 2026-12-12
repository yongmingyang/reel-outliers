// Pip: the extension's own little creature, drawn from scratch as inline SVG.
// A rounded play-button wedge with two lit eyes and two feet, facing the way
// a scan travels. One silhouette, a dark shell lit along its edge, in three
// coats, one per rank:
//   plain  pale edge, the typical reel (the pack)
//   sky    cyan edge, a notable reel
//   gold   magenta edge with a small cyan crown, a viral reel
// Each animation is a horizontal strip of 24 x 30 frames (the top 6 px is
// headroom for the hop and the crown); CSS steps through it with
// background-position, so the motion is a few held poses, not a tween.
// Pure string building: no DOM, no network, nothing read from the page.
// skins/skins.js can name the user's own image for each coat instead.
(() => {
  const RO = (globalThis.ReelOutliers = globalThis.ReelOutliers || {});

  const W = 24;
  const H = 30;
  const HEAD = 6; // headroom above the drawing's own 24 px box
  const GROUND = 22; // y of the floor line, in the drawing's coordinates

  const COATS = Object.freeze({
    plain: { hi: '#3A4266', mid: '#1B2036', lo: '#0E111E', edge: '#C3CCEA', eye: '#F2F5FF', foot: '#1B2036', blush: '#8A5CFF', shine: '#C3CCEA', crown: '' },
    sky: { hi: '#1F5870', mid: '#10283A', lo: '#0A1420', edge: '#35E6FF', eye: '#B8F6FF', foot: '#10283A', blush: '#35E6FF', shine: '#B8F6FF', crown: '' },
    gold: { hi: '#7A1F4C', mid: '#3A1030', lo: '#1C0A1C', edge: '#FF2E88', eye: '#FFD5E7', foot: '#3A1030', blush: '#FF2E88', shine: '#FFD5E7', crown: '#35E6FF' },
  });

  // A pose: how far off the floor, how squashed, what the eyes are doing.
  //   lift   px above the floor
  //   sx sy  squash and stretch about the feet
  //   eyes   'open' | 'shut' | 'wide'
  //   feet   'stand' | 'tuck' | 'split'
  //   z      0 | 1 | 2, a sleeping "z" at one of two heights
  const POSES = Object.freeze({
    stand: { lift: 0, sx: 1, sy: 1, eyes: 'open', feet: 'stand' },
    breathe: { lift: 0, sx: 1.04, sy: 0.94, eyes: 'open', feet: 'stand' },
    blink: { lift: 0, sx: 1, sy: 1, eyes: 'shut', feet: 'stand' },
    crouch: { lift: 0, sx: 1.12, sy: 0.82, eyes: 'open', feet: 'stand' },
    launch: { lift: 2.5, sx: 0.9, sy: 1.1, eyes: 'wide', feet: 'split' },
    apex: { lift: 5, sx: 1, sy: 1, eyes: 'wide', feet: 'tuck' },
    fall: { lift: 2, sx: 0.96, sy: 1.04, eyes: 'open', feet: 'split' },
    doze: { lift: 0, sx: 1.08, sy: 0.86, eyes: 'shut', feet: 'stand', z: 1 },
    snore: { lift: 0, sx: 1.03, sy: 0.92, eyes: 'shut', feet: 'stand', z: 2 },
  });

  // Animations: the poses in order. Held poses repeat to set the rhythm.
  const ANIMS = Object.freeze({
    still: ['stand'],
    idle: ['stand', 'stand', 'breathe', 'stand', 'stand', 'blink'],
    hop: ['crouch', 'launch', 'apex', 'fall'],
    sleep: ['doze', 'doze', 'snore', 'snore'],
  });

  const r1 = (n) => Math.round(n * 10) / 10;

  function frame(coatName, poseName, ox) {
    const c = COATS[coatName] || COATS.plain;
    const p = POSES[poseName] || POSES.stand;
    const id = coatName + '-' + poseName + '-' + ox;
    const out = [];

    // Shadow on the floor: smaller the higher the hop.
    const sh = 1 - p.lift / 9;
    out.push('<ellipse cx="' + r1(ox + 11.5) + '" cy="' + (GROUND + 0.6) + '" rx="' + r1(6.6 * sh) + '" ry="' + r1(1.3 * sh) + '" fill="' + c.edge + '" fill-opacity="0.28"/>');

    // Feet, drawn before the body so the body overlaps their tops.
    const fy = GROUND - p.lift;
    const feet = p.feet === 'tuck' ? [[8.2, -0.9, 0], [12.6, -0.9, 0]] : p.feet === 'split' ? [[7.2, -0.2, -18], [13.6, -0.6, 22]] : [[8, 0, 0], [12.8, 0, 0]];
    for (const [fx, dy, rot] of feet) {
      const cx = r1(ox + fx), cy = r1(fy - 1.1 + dy);
      out.push('<ellipse cx="' + cx + '" cy="' + cy + '" rx="2.2" ry="1.5" fill="' + c.foot + '" stroke="' + c.edge + '" stroke-width="1.3"' + (rot ? ' transform="rotate(' + rot + ' ' + cx + ' ' + cy + ')"' : '') + '/>');
    }

    // Body: the wedge, squashed about the point between the feet.
    const px = ox + 10.5, py = GROUND - 1.6;
    const tf = 'translate(0 ' + r1(-p.lift) + ') translate(' + r1(px) + ' ' + py + ') scale(' + p.sx + ' ' + p.sy + ') translate(' + r1(-px) + ' ' + -py + ')';
    const pts = [[5.6, 5.4], [19, 12.6], [5.4, 18.6]].map(([x, y]) => r1(ox + x) + ',' + y).join(' ');
    out.push('<g transform="' + tf + '">');
    out.push('<polygon points="' + pts + '" fill="' + c.edge + '" stroke="' + c.edge + '" stroke-width="5.6" stroke-linejoin="round"/>');
    out.push('<polygon points="' + pts + '" fill="url(#b' + id + ')" stroke="url(#b' + id + ')" stroke-width="3.8" stroke-linejoin="round"/>');
    // A soft shine along the top edge.
    out.push('<path d="M' + r1(ox + 5.6) + ' 6.2Q' + r1(ox + 8.4) + ' 6.2 ' + r1(ox + 11.4) + ' 8" fill="none" stroke="' + c.shine + '" stroke-opacity="0.7" stroke-width="1.2" stroke-linecap="round"/>');

    // Face, set toward the nose so it reads as looking ahead.
    const ex = [ox + 9.3, ox + 13.5];
    const ey = 11.6;
    if (p.eyes === 'shut') {
      for (const x of ex) out.push('<path d="M' + r1(x - 1.3) + ' ' + (ey + 0.4) + 'Q' + r1(x) + ' ' + (ey + 1.6) + ' ' + r1(x + 1.3) + ' ' + (ey + 0.4) + '" fill="none" stroke="' + c.eye + '" stroke-width="1.3" stroke-linecap="round"/>');
    } else {
      const ry = p.eyes === 'wide' ? 2 : 1.75;
      for (const x of ex) {
        // Lit eyes: a soft halo in the coat's colour under a bright core.
        out.push('<ellipse cx="' + r1(x) + '" cy="' + ey + '" rx="2.1" ry="' + (ry + 0.8) + '" fill="' + c.edge + '" fill-opacity="0.35"/>');
        out.push('<ellipse cx="' + r1(x) + '" cy="' + ey + '" rx="1.2" ry="' + ry + '" fill="' + c.eye + '"/>');
      }
    }
    out.push('<ellipse cx="' + r1(ox + 6.6) + '" cy="14.4" rx="1.5" ry="0.9" fill="' + c.blush + '" fill-opacity="0.7"/>');

    // The viral coat wears a small crown, tipped back on the head.
    if (c.crown) {
      const k = ox + 4.2;
      out.push('<path transform="rotate(-16 ' + r1(k + 3) + ' 4)" d="M' + r1(k) + ' 5.4L' + r1(k) + ' 1.2L' + r1(k + 1.9) + ' 3L' + r1(k + 3.2) + ' 0.4L' + r1(k + 4.5) + ' 3L' + r1(k + 6.4) + ' 1.2L' + r1(k + 6.4) + ' 5.4Z" fill="' + c.crown + '" stroke="#062A33" stroke-width="1" stroke-linejoin="round"/>');
    }
    out.push('</g>');

    if (p.z) {
      const zx = ox + 17.2 + (p.z === 2 ? 1.4 : 0), zy = p.z === 2 ? 3.4 : 6.2, s = p.z === 2 ? 3.6 : 2.6;
      const d = 'M' + r1(zx) + ' ' + zy + 'h' + s + 'l' + -s + ' ' + s + 'h' + s;
      out.push('<path d="' + d + '" fill="none" stroke="#090A12" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>');
      out.push('<path d="' + d + '" fill="none" stroke="' + c.edge + '" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round"/>');
    }

    // Cel shading: light on top, one hard step to the shade near the floor.
    const grad = '<linearGradient id="b' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + c.hi + '"/><stop offset="0.3" stop-color="' + c.mid + '"/><stop offset="0.74" stop-color="' + c.mid + '"/><stop offset="0.76" stop-color="' + c.lo + '"/><stop offset="1" stop-color="' + c.lo + '"/></linearGradient>';
    return { defs: grad, body: out.join('') };
  }

  // The SVG source of one strip.
  function svg(coat, anim) {
    const poses = ANIMS[anim] || ANIMS.still;
    const coatName = COATS[coat] ? coat : 'plain';
    let defs = '';
    let body = '';
    poses.forEach((pose, i) => {
      const f = frame(coatName, pose, i * W);
      defs += f.defs;
      body += f.body;
    });
    const w = poses.length * W;
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + H + '" viewBox="0 ' + -HEAD + ' ' + w + ' ' + H + '"><defs>' + defs + '</defs>' + body + '</svg>';
  }

  const cache = new Map();

  // A CSS url() value for one strip, built once.
  function url(coat, anim) {
    const key = coat + '/' + anim;
    let v = cache.get(key);
    if (!v) {
      v = 'url("data:image/svg+xml,' + encodeURIComponent(svg(coat, anim)).replace(/'/g, '%27').replace(/\(/g, '%28').replace(/\)/g, '%29') + '")';
      cache.set(key, v);
    }
    return v;
  }

  // ---------- skins: the user's own images in place of Pip ----------

  // One file name inside skins/: no folders, no dots-only tricks, images only.
  const SKIN_FILE = /^[A-Za-z0-9][A-Za-z0-9 _.-]*\.(gif|png|webp|apng|svg|jpe?g)$/i;
  const SLOTS = Object.freeze({ plain: 'typical', sky: 'notable', gold: 'viral' });

  // A slot in skins/skins.js is one of:
  //   'file.gif'                                  one image for every pose
  //   { file: 'walk.png', frames: 4, ms: 480 }    one strip of equal frames
  //   { idle: ..., hop: ..., sleep: ... }         one of the above per pose
  // A missing pose falls back to idle, then to whichever pose is there.
  function pick(entry, anim) {
    if (typeof entry === 'string') return { file: entry };
    if (!entry || typeof entry !== 'object') return null;
    if (typeof entry.file === 'string') return entry;
    let v = entry[anim];
    for (const k of ['idle', 'hop', 'sleep']) if (v == null || v === '') v = entry[k];
    if (typeof v === 'string') return { file: v };
    return v && typeof v === 'object' && typeof v.file === 'string' ? v : null;
  }

  // The user's image for this coat's slot and pose, or null when the slot is
  // empty, misnamed, or we are not in an extension.
  //   { src, url, frames, ms, motion, faces }
  // frames > 1 is a strip stepped by CSS. motion asks the CSS to move a still
  // image itself (squash, hop, doze); files that usually animate on their own
  // (GIF, APNG, WebP) are left alone unless the entry says motion: true.
  function skin(coat, anim) {
    const cfg = RO.skins;
    const slot = SLOTS[coat];
    if (!slot || !cfg || typeof cfg !== 'object') return null;
    const e = pick(cfg[slot], anim === 'still' || !anim ? 'idle' : anim);
    if (!e) return null;
    const name = e.file;
    if (typeof name !== 'string' || !SKIN_FILE.test(name) || name.indexOf('..') !== -1) return null;
    const rt = globalThis.chrome && globalThis.chrome.runtime;
    if (!rt || typeof rt.getURL !== 'function') return null;
    let src;
    try {
      src = String(rt.getURL('skins/' + encodeURIComponent(name)));
    } catch (err) {
      return null; // the extension was reloaded under this page
    }
    if (/["\\\s()]/.test(src)) return null;
    const n = Math.floor(Number(e.frames));
    const frames = n >= 2 && n <= 64 ? n : 1;
    const t = Number(e.ms);
    const ms = t >= 60 && t <= 20000 ? Math.round(t) : frames * 120;
    const motion = typeof e.motion === 'boolean' ? e.motion : frames === 1 && !/\.(gif|apng|webp)$/i.test(name);
    return { src, url: 'url("' + src + '")', frames, ms, motion, faces: skinFaces() };
  }

  // Width over height of one frame of a strip, once the image has loaded.
  // Only strips need it: a single image is simply fitted whole.
  const ratios = new Map();
  function frameRatio(sk, done) {
    if (!sk || typeof done !== 'function') return;
    const key = sk.src + '|' + sk.frames;
    if (ratios.has(key)) return done(ratios.get(key));
    if (typeof Image !== 'function') return;
    const img = new Image();
    img.onload = () => {
      if (!(img.naturalWidth > 0 && img.naturalHeight > 0)) return;
      const r = Math.round((img.naturalWidth / sk.frames / img.naturalHeight) * 1000) / 1000;
      ratios.set(key, r);
      done(r);
    };
    img.src = sk.src;
  }

  // Which way the user's art looks; Pip itself looks right.
  function skinFaces() {
    return RO.skins && RO.skins.faces === 'right' ? 'right' : 'left';
  }

  function frames(anim) {
    return (ANIMS[anim] || ANIMS.still).length;
  }

  RO.sprites = { svg, url, frames, skin, skinFaces, frameRatio, W, H, COATS, ANIMS };
  if (typeof module === 'object' && module.exports) module.exports = { sprites: RO.sprites };
})();
