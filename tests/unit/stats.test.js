'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { DEFAULT_SETTINGS, normalizeSettings, mean, median, analyze } = require('../../src/lib/stats.js');

const reel = (code, views, extra) => ({
  code, views, likes: null, comments: null, pinned: false, ownerId: null, exact: true, ...extra,
});

test('attaches to globalThis.ReelOutliers', () => {
  assert.equal(globalThis.ReelOutliers.analyze, analyze);
  assert.equal(globalThis.ReelOutliers.DEFAULT_SETTINGS, DEFAULT_SETTINGS);
});

test('DEFAULT_SETTINGS matches the contract and is frozen', () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, {
    viralMultiple: 10, notableMultiple: 3, scanTarget: 60, dimOthers: false, minSample: 5, panelCollapsed: false, showAll: false,
  });
  assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
});

test('mean and median', () => {
  assert.equal(mean([]), null);
  assert.equal(median([]), null);
  assert.equal(mean([1, 2, 3, 6]), 3);
  assert.equal(median([5]), 5);
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  const input = [3, 1, 2];
  median(input);
  assert.deepEqual(input, [3, 1, 2], 'median does not sort in place');
});

test('analyze flags viral and notable tiers and orders outliers by views', () => {
  const reels = [
    reel('AAAAA', 100), reel('BBBBB', 1000), reel('CCCCC', 100), reel('DDDDD', 300),
    reel('EEEEE', 100), reel('FFFFF', 100), reel('GGGGG', 5000), reel('HHHHH', 299), reel('IIIII', 100),
  ];
  const a = analyze(reels, DEFAULT_SETTINGS);
  assert.equal(a.count, 9);
  assert.equal(a.sufficient, true);
  assert.equal(a.median, 100);
  assert.equal(a.mean, (100 * 5 + 1000 + 300 + 5000 + 299) / 9);
  assert.equal(a.max, 5000);
  assert.equal(a.viralThreshold, 1000);
  assert.equal(a.notableThreshold, 300);
  assert.deepEqual(a.rows.map((r) => r.code), reels.map((r) => r.code), 'rows keep input order');
  const tier = Object.fromEntries(a.rows.map((r) => [r.code, r.tier]));
  assert.equal(tier.BBBBB, 'viral', 'tie at viral threshold is viral');
  assert.equal(tier.GGGGG, 'viral');
  assert.equal(tier.DDDDD, 'notable', 'tie at notable threshold is notable');
  assert.equal(tier.HHHHH, 'normal');
  assert.equal(tier.AAAAA, 'normal');
  assert.deepEqual(a.outliers.map((r) => r.code), ['GGGGG', 'BBBBB', 'DDDDD']);
  assert.equal(a.byCode.get('GGGGG').multiple, 50);
  assert.ok(a.byCode instanceof Map);
  assert.equal(a.byCode.size, 9);
});

test('analyze does not mutate input records and rows are copies', () => {
  const reels = [reel('AAAAA', 1), reel('BBBBB', 1), reel('CCCCC', 1), reel('DDDDD', 1), reel('EEEEE', 50)];
  const snapshot = JSON.parse(JSON.stringify(reels));
  const a = analyze(reels, DEFAULT_SETTINGS);
  assert.deepEqual(reels, snapshot);
  assert.notEqual(a.rows[0], reels[0]);
  assert.equal(a.rows[4].tier, 'viral');
  assert.equal(a.rows[4].ownerId, null);
  assert.equal(a.rows[4].exact, true);
});

test('ignores reels without finite numeric views', () => {
  const reels = [
    reel('AAAAA', null), reel('BBBBB', NaN), reel('CCCCC', '100'), reel('DDDDD', Infinity),
    reel('EEEEE', 10), null, undefined,
  ];
  const a = analyze(reels, DEFAULT_SETTINGS);
  assert.equal(a.count, 1);
  assert.deepEqual(a.rows.map((r) => r.code), ['EEEEE']);
});

test('empty input', () => {
  for (const input of [[], undefined, null]) {
    const a = analyze(input, DEFAULT_SETTINGS);
    assert.equal(a.count, 0);
    assert.equal(a.sufficient, false);
    assert.equal(a.mean, null);
    assert.equal(a.median, null);
    assert.equal(a.max, null);
    assert.equal(a.viralThreshold, null);
    assert.equal(a.notableThreshold, null);
    assert.deepEqual(a.rows, []);
    assert.deepEqual(a.outliers, []);
    assert.equal(a.byCode.size, 0);
  }
});

test('single reel: stats computed, insufficient, nothing flagged', () => {
  const a = analyze([reel('AAAAA', 1234)], DEFAULT_SETTINGS);
  assert.equal(a.count, 1);
  assert.equal(a.sufficient, false);
  assert.equal(a.median, 1234);
  assert.equal(a.mean, 1234);
  assert.equal(a.rows[0].tier, 'normal');
  assert.equal(a.rows[0].multiple, 1);
  assert.deepEqual(a.outliers, []);
});

test('below minSample: stats computed, every tier normal', () => {
  const reels = [reel('AAAAA', 1), reel('BBBBB', 1), reel('CCCCC', 1), reel('DDDDD', 1000)];
  const a = analyze(reels, DEFAULT_SETTINGS);
  assert.equal(a.sufficient, false);
  assert.equal(a.median, 1);
  assert.equal(a.viralThreshold, 10);
  assert.ok(a.rows.every((r) => r.tier === 'normal'));
  assert.deepEqual(a.outliers, []);
  assert.equal(analyze(reels, { minSample: 4 }).sufficient, true);
  assert.equal(analyze(reels, { minSample: 4 }).outliers.length, 1);
});

test('median 0: multiple null, all normal', () => {
  const reels = [reel('AAAAA', 0), reel('BBBBB', 0), reel('CCCCC', 0), reel('DDDDD', 5), reel('EEEEE', 99999)];
  const a = analyze(reels, DEFAULT_SETTINGS);
  assert.equal(a.median, 0);
  assert.ok(a.rows.every((r) => r.multiple === null && r.tier === 'normal'));
  assert.deepEqual(a.outliers, []);
});

test('notableMultiple 0 disables the notable tier', () => {
  const reels = [reel('AAAAA', 10), reel('BBBBB', 10), reel('CCCCC', 10), reel('DDDDD', 50), reel('EEEEE', 100)];
  const a = analyze(reels, { notableMultiple: 0 });
  assert.equal(a.notableThreshold, null);
  assert.deepEqual(a.outliers.map((r) => [r.code, r.tier]), [['EEEEE', 'viral']]);
});

test('notableMultiple >= viralMultiple never triggers notable', () => {
  const reels = [reel('AAAAA', 10), reel('BBBBB', 10), reel('CCCCC', 10), reel('DDDDD', 10), reel('EEEEE', 100), reel('FFFFF', 150)];
  const a = analyze(reels, { viralMultiple: 10, notableMultiple: 15 });
  assert.equal(a.median, 10);
  assert.ok(a.rows.every((r) => r.tier !== 'notable'));
  assert.deepEqual(a.outliers.map((r) => r.code), ['FFFFF', 'EEEEE']);
  assert.equal(a.notableThreshold, null);
});

test('partial or invalid settings fall back to defaults', () => {
  const reels = [reel('AAAAA', 10), reel('BBBBB', 10), reel('CCCCC', 10), reel('DDDDD', 30), reel('EEEEE', 100)];
  for (const s of [undefined, null, {}, { viralMultiple: 'x', notableMultiple: NaN, minSample: -1 }, { viralMultiple: 0 }]) {
    const a = analyze(reels, s);
    assert.equal(a.sufficient, true, JSON.stringify(s));
    assert.equal(a.viralThreshold, 100, JSON.stringify(s));
    assert.equal(a.notableThreshold, 30, JSON.stringify(s));
    assert.deepEqual(a.outliers.map((r) => r.tier), ['viral', 'notable']);
  }
  const custom = analyze(reels, { viralMultiple: 3 });
  assert.equal(custom.viralThreshold, 30);
  assert.equal(custom.notableThreshold, null, 'notable (3) >= viral (3) is inactive');
  assert.deepEqual(custom.outliers.map((r) => r.tier), ['viral', 'viral']);
});

test('huge view counts', () => {
  const big = 9e15;
  const reels = [reel('AAAAA', 1e9), reel('BBBBB', 1e9), reel('CCCCC', 1e9), reel('DDDDD', 1e9), reel('EEEEE', big)];
  const a = analyze(reels, DEFAULT_SETTINGS);
  assert.equal(a.max, big);
  assert.equal(a.byCode.get('EEEEE').multiple, 9e6);
  assert.equal(a.byCode.get('EEEEE').tier, 'viral');
});

test('even-count median between two middle values feeds thresholds', () => {
  const reels = [reel('AAAAA', 10), reel('BBBBB', 20), reel('CCCCC', 30), reel('DDDDD', 40), reel('EEEEE', 50), reel('FFFFF', 250)];
  const a = analyze(reels, DEFAULT_SETTINGS);
  assert.equal(a.median, 35);
  assert.equal(a.viralThreshold, 350);
  assert.equal(a.notableThreshold, 105);
  assert.deepEqual(a.outliers.map((r) => [r.code, r.tier]), [['FFFFF', 'notable']]);
});

test('normalizeSettings keeps a boolean showAll and defaults anything else to false', () => {
  assert.equal(normalizeSettings({ showAll: true }).showAll, true);
  assert.equal(normalizeSettings({ showAll: 'yes' }).showAll, false);
  assert.equal(normalizeSettings(null).showAll, false);
  assert.deepEqual(normalizeSettings({}), { ...DEFAULT_SETTINGS });
});
