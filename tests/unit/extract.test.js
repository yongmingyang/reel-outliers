'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { extractReels, extractReelsFromText } = require('../../src/lib/extract.js');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('attaches to globalThis.ReelOutliers', () => {
  assert.equal(globalThis.ReelOutliers.extractReels, extractReels);
  assert.equal(globalThis.ReelOutliers.extractReelsFromText, extractReelsFromText);
});

test('extracts reels from the current Relay/ScheduledServerJS nesting', () => {
  const reels = extractReelsFromText(fixture('relay-clips.json'));
  assert.deepEqual(reels, [
    { code: 'DgvENhohMuK', views: 44595845, likes: 413074, comments: 6079, pinned: true, ownerId: '25025320', exact: true },
    { code: 'DgABCdefGh1', views: 412000, likes: 20311, comments: 512, pinned: false, ownerId: '25025320', exact: true },
    { code: 'Dg_x-YZ1234', views: 398765, likes: null, comments: null, pinned: false, ownerId: '25025320', exact: true },
    { code: 'DgIGPlay123', views: 15000, likes: 10, comments: 3, pinned: false, ownerId: '25025320', exact: true },
  ]);
});

test('extracts reels from the legacy items[].media shape', () => {
  const reels = extractReels(JSON.parse(fixture('legacy-clips.json')));
  assert.deepEqual(reels, [
    { code: 'CxLegacy001', views: 120000, likes: 5400, comments: 88, pinned: false, ownerId: '1234567', exact: true },
    { code: 'CxLegacy002', views: 0, likes: 1, comments: 0, pinned: false, ownerId: '1234567', exact: true },
    { code: 'CxLegacy003', views: 777, likes: null, comments: null, pinned: false, ownerId: '999', exact: true },
  ]);
});

test('views field preference: play_count > ig_play_count > view_count > video_view_count', () => {
  const [r] = extractReels({ code: 'AAAAA', video_view_count: 4, view_count: 3, ig_play_count: 2, play_count: 1 });
  assert.equal(r.views, 1);
  assert.equal(extractReels({ code: 'AAAAA', video_view_count: 4, view_count: 3, ig_play_count: 2 })[0].views, 2);
  assert.equal(extractReels({ code: 'AAAAA', video_view_count: 4, view_count: 3 })[0].views, 3);
  assert.equal(extractReels({ code: 'AAAAA', video_view_count: 4 })[0].views, 4);
  // invalid preferred field falls through to the next valid one
  assert.equal(extractReels({ code: 'AAAAA', play_count: '9', view_count: 3 })[0].views, 3);
});

test('rejects objects without a numeric, finite, non-negative views field', () => {
  const bad = [
    { code: 'AAAAA' },
    { code: 'AAAAA', play_count: '100' },
    { code: 'AAAAA', play_count: null },
    { code: 'AAAAA', play_count: -1 },
    { code: 'AAAAA', play_count: Infinity },
    { code: 'AAAAA', play_count: NaN },
    { code: 'AAAAA', play_count: true },
  ];
  for (const o of bad) assert.deepEqual(extractReels(o), [], JSON.stringify(o));
});

test('rejects hostile or malformed codes', () => {
  const bad = [12345, 'abcd', '<script>alert(1)</script>', 'abc de', 'abc/def', 'abcde\n', '', null, ['AAAAA'], { x: 1 }];
  for (const code of bad) {
    assert.deepEqual(extractReels({ code, play_count: 10 }), [], JSON.stringify(code));
  }
});

test('like_and_view_counts_disabled still returns a record when play_count is numeric', () => {
  const reels = extractReels({ code: 'Hidden1', like_and_view_counts_disabled: true, play_count: 50 });
  assert.equal(reels.length, 1);
  assert.equal(reels[0].views, 50);
  assert.equal(reels[0].likes, null);
});

test('ownerId falls back user.pk -> user.id -> owner.id and is a string', () => {
  assert.equal(extractReels({ code: 'AAAAA', play_count: 1, user: { pk: 5, id: 6 } })[0].ownerId, '5');
  assert.equal(extractReels({ code: 'AAAAA', play_count: 1, user: { id: '6' } })[0].ownerId, '6');
  assert.equal(extractReels({ code: 'AAAAA', play_count: 1, owner: { id: 7 } })[0].ownerId, '7');
  assert.equal(extractReels({ code: 'AAAAA', play_count: 1 })[0].ownerId, null);
  assert.equal(extractReels({ code: 'AAAAA', play_count: 1, user: { pk: {} } })[0].ownerId, null);
});

test('pinned only for a non-empty clips_tab_pinned_user_ids array', () => {
  const p = (v) => extractReels({ code: 'AAAAA', play_count: 1, clips_tab_pinned_user_ids: v })[0].pinned;
  assert.equal(p(['1']), true);
  assert.equal(p([]), false);
  assert.equal(p(null), false);
  assert.equal(p('1'), false);
});

test('de-duplicates by code, keeping the record with more non-null fields', () => {
  const reels = extractReels([
    { code: 'DupCode1', play_count: 100 },
    { code: 'Other001', play_count: 5 },
    { code: 'DupCode1', play_count: 101, like_count: 3, comment_count: 1, user: { pk: '9' } },
    { code: 'DupCode1', play_count: 102 },
  ]);
  assert.equal(reels.length, 2);
  assert.deepEqual(reels.map((r) => r.code), ['DupCode1', 'Other001']);
  assert.equal(reels[0].views, 101);
  assert.equal(reels[0].likes, 3);
});

test('empty and non-object inputs return []', () => {
  for (const v of [undefined, null, 0, 'x', true, [], {}]) assert.deepEqual(extractReels(v), []);
});

test('survives very deep nesting without throwing', () => {
  let deep = { code: 'DeepReel1', play_count: 1 };
  for (let i = 0; i < 100000; i++) deep = { a: deep };
  assert.doesNotThrow(() => extractReels(deep));
  let shallow = { code: 'Shallow01', play_count: 1 };
  for (let i = 0; i < 50; i++) shallow = { a: [shallow] };
  assert.equal(extractReels(shallow).length, 1);
});

test('handles a large payload quickly', () => {
  const edges = [];
  for (let i = 0; i < 5000; i++) {
    edges.push({ node: { code: 'Code' + String(i).padStart(6, '0'), play_count: i, user: { pk: '1' }, extra: { a: [1, 2, 3], b: { c: 'x' } } } });
  }
  const t0 = Date.now();
  const reels = extractReels({ data: { conn: { edges } } });
  assert.equal(reels.length, 5000);
  assert.ok(Date.now() - t0 < 1000);
});

test('extractReelsFromText strips for (;;); and tolerates junk', () => {
  const body = 'for (;;);' + JSON.stringify({ items: [{ media: { code: 'Prefix01', play_count: 3 } }] });
  assert.equal(extractReelsFromText(body).length, 1);
  assert.equal(extractReelsFromText('for(;;);' + JSON.stringify({ code: 'Prefix02', play_count: 3 })).length, 1);
});

test('extractReelsFromText returns [] on malformed JSON or non-string input', () => {
  for (const v of ['', '{', 'not json', '{"code":"AAAAA","play_count":', 'for (;;);', null, undefined, 42, {}]) {
    assert.deepEqual(extractReelsFromText(v), [], String(v));
  }
});

test('extractReelsFromText merges newline-separated JSON documents', () => {
  const text = [
    JSON.stringify({ data: { node: { code: 'Line0001', play_count: 1 } } }),
    '',
    JSON.stringify({ data: { node: { code: 'Line0002', play_count: 2 } } }),
    'garbage line',
    JSON.stringify({ data: { node: { code: 'Line0001', play_count: 1, like_count: 4 } } }),
  ].join('\n');
  const reels = extractReelsFromText(text);
  assert.deepEqual(reels.map((r) => r.code), ['Line0001', 'Line0002']);
  assert.equal(reels[0].likes, 4);
});
