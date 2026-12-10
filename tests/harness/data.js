// Harness: deterministic fake reels per username (seeded PRNG).
'use strict';

const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

function hash(str) {
  let h = 0x811c9dc5; // FNV-1a
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normal(rand) {
  const u = Math.max(rand(), 1e-12);
  const v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function median(nums) {
  const s = nums.slice().sort((a, b) => a - b);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

function pickDistinct(rand, from, to, n, taken) {
  const out = [];
  let guard = 0;
  while (out.length < n && guard++ < 10000) {
    const i = from + Math.floor(rand() * (to - from));
    if (i >= to || taken.has(i)) continue;
    taken.add(i);
    out.push(i);
  }
  return out;
}

/**
 * generate(username, { total = 90, viral = true })
 * -> { username, userPk, baseMedian, median, mean, reels: [node + meta] }
 * Reels are newest first. Each reel is an Instagram-shaped node plus a
 * non-Instagram `planted` field ('viral' | 'notable' | null) used by the debug API.
 */
function generate(username, opts) {
  const total = Math.max(0, Math.min(1000, Math.floor((opts && opts.total) != null ? opts.total : 90)));
  const viral = !(opts && opts.viral === false);
  const rand = mulberry32(hash('reels:' + username.toLowerCase()));
  const userPk = String(1000000 + (hash('pk:' + username.toLowerCase()) % 90000000));

  // Typical views between ~8k and ~2.5M depending on the username.
  const baseMedian = Math.round(Math.pow(10, 3.9 + rand() * 2.5));

  const codes = new Set();
  const newCode = () => {
    for (;;) {
      let s = 'D';
      for (let i = 0; i < 10; i++) s += CODE_ALPHABET[Math.floor(rand() * 64)];
      if (!codes.has(s)) { codes.add(s); return s; }
    }
  };

  // Ordinary reels: log-normal around the base median, clamped below 2.8x so
  // nothing unplanted accidentally crosses the 3x notable line.
  const views = [];
  for (let i = 0; i < total; i++) {
    const f = Math.exp(0.45 * normal(rand));
    views.push(Math.max(0.25, Math.min(2.8, f)) * baseMedian);
  }

  // Planted outliers.
  const plantedAt = new Map();
  if (viral && total > 0) {
    const taken = new Set();
    const pinnedViral = total >= 2 ? (rand() < 0.5 ? 0 : 1) : 0;
    taken.add(pinnedViral);
    if (total >= 2) taken.add(pinnedViral === 0 ? 1 : 0); // keep the other pinned one ordinary
    plantedAt.set(pinnedViral, ['viral', 12 + rand() * 33]);
    const nViral = Math.max(1, Math.round((total * 3) / 90));
    const nNotable = total >= 10 ? Math.max(1, Math.round((total * 5) / 90)) : 0;
    const start = Math.min(2, total);
    for (const i of pickDistinct(rand, start, total, nViral - 1, taken)) plantedAt.set(i, ['viral', 12 + rand() * 33]);
    for (const i of pickDistinct(rand, start, total, nNotable, taken)) plantedAt.set(i, ['notable', 3.5 + rand() * 4.5]);
  }

  // Planted values sit above every ordinary one, so the median can be fixed
  // first and the planted reels scaled against the real median.
  const placeholder = views.map((v, i) => (plantedAt.has(i) ? Infinity : v));
  const finalMedianGuess = median(placeholder.map((v) => Math.round(v)));
  for (const [i, [, factor]] of plantedAt) views[i] = finalMedianGuess * factor;

  const reels = views.map((v, i) => {
    const play = Math.max(1, Math.round(v));
    const likes = Math.round(play * (0.015 + rand() * 0.07));
    const comments = Math.round(likes * (0.004 + rand() * 0.03));
    const pk = String(3500000000000000000n + BigInt(hash(username + ':' + i)) * 1000n + BigInt(i));
    const code = newCode();
    return {
      pk,
      id: pk + '_' + userPk,
      user: { pk: userPk, id: userPk },
      product_type: 'clips',
      media_type: 2,
      like_and_view_counts_disabled: false,
      comment_count: comments,
      like_count: likes,
      play_count: play,
      clips_tab_pinned_user_ids: i < 2 ? [userPk] : [],
      code,
      planted: plantedAt.has(i) ? plantedAt.get(i)[0] : null,
    };
  });

  const plays = reels.map((r) => r.play_count);
  const med = median(plays);
  const mean = plays.length ? plays.reduce((a, b) => a + b, 0) / plays.length : null;
  return { username, userPk, total, viral, baseMedian, median: med, mean, reels };
}

// Instagram node shape only (drops the harness-only `planted` field).
function toNode(reel) {
  const { planted, ...node } = reel; // eslint-disable-line no-unused-vars
  return node;
}

function connection(data, offset, first) {
  const slice = data.reels.slice(offset, offset + first);
  const end = offset + slice.length;
  const hasNext = end < data.reels.length;
  return {
    edges: slice.map((r) => ({ node: toNode(r), cursor: Buffer.from('c:' + (data.reels.indexOf(r) + 1)).toString('base64') })),
    page_info: {
      has_next_page: hasNext,
      end_cursor: hasNext ? Buffer.from('c:' + end).toString('base64') : null,
    },
  };
}

function decodeCursor(cursor) {
  if (!cursor) return 0;
  try {
    const m = /^c:(\d+)$/.exec(Buffer.from(String(cursor), 'base64').toString('utf8'));
    return m ? Number(m[1]) : 0;
  } catch (_) {
    return 0;
  }
}

module.exports = { generate, connection, decodeCursor, toNode, median, hash };
