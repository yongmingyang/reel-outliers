'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { formatCount, formatMultiple, reelUrl, toCsv, toClipboardText } = require('../../src/lib/format.js');
const { analyze } = require('../../src/lib/stats.js');

const DASH = '–';
const reel = (code, views, extra) => ({
  code, views, likes: null, comments: null, pinned: false, ownerId: null, exact: true, ...extra,
});

test('attaches to globalThis.ReelOutliers', () => {
  assert.equal(globalThis.ReelOutliers.formatCount, formatCount);
  assert.equal(globalThis.ReelOutliers.toCsv, toCsv);
});

test('formatCount', () => {
  const cases = [
    [0, '0'], [7, '7'], [999, '999'], [1000, '1,000'], [6079, '6,079'], [9999, '9,999'],
    [10000, '10K'], [12345, '12.3K'], [12950, '13K'], [99949, '99.9K'], [99999, '100K'],
    [413074, '413K'], [100049, '100K'], [999499, '999K'], [999500, '1M'], [999999, '1M'],
    [1000000, '1M'], [1049999, '1M'], [1050000, '1.1M'], [44595845, '44.6M'], [123456789, '123M'],
    [999999999, '1B'], [1.2e9, '1.2B'], [1234567890123, '1,235B'], [6079.4, '6,079'],
  ];
  for (const [n, s] of cases) assert.equal(formatCount(n), s, String(n));
  for (const n of [null, undefined, NaN, Infinity, '12', {}]) assert.equal(formatCount(n), DASH, String(n));
  for (let n = 10000; n < 2e10; n = Math.ceil(n * 1.0007)) {
    assert.doesNotMatch(formatCount(n), /^1000[KMB]$/, String(n));
  }
});

test('formatMultiple', () => {
  assert.equal(formatMultiple(12.44), '12.4x');
  assert.equal(formatMultiple(123.4), '123x');
  assert.equal(formatMultiple(10), '10x');
  assert.equal(formatMultiple(1), '1x');
  assert.equal(formatMultiple(0.25), '0.3x');
  assert.equal(formatMultiple(99.96), '100x');
  assert.equal(formatMultiple(null), DASH);
  assert.equal(formatMultiple(NaN), DASH);
});

test('reelUrl', () => {
  assert.equal(reelUrl('DgvENhohMuK'), 'https://www.instagram.com/reel/DgvENhohMuK/');
});

test('toCsv: header, sort, quoting, CRLF', () => {
  const rows = [
    { ...reel('AAAAA', 100, { likes: 5, comments: 1 }), multiple: 1, tier: 'normal' },
    { ...reel('B-B_B', 4123456, { pinned: true, likes: 1000 }), multiple: 41.23456, tier: 'viral' },
    { ...reel('CCCCC', 350), multiple: null, tier: 'notable' },
  ];
  const csv = toCsv(rows, '@nat,geo');
  const lines = csv.split('\r\n');
  assert.equal(lines[0], 'rank,username,code,url,views,multiple,tier,likes,comments,pinned');
  assert.equal(lines[1], '1,"nat,geo",B-B_B,https://www.instagram.com/reel/B-B_B/,4123456,41.23,viral,1000,,true');
  assert.equal(lines[2], '2,"nat,geo",CCCCC,https://www.instagram.com/reel/CCCCC/,350,,notable,,,false');
  assert.equal(lines[3], '3,"nat,geo",AAAAA,https://www.instagram.com/reel/AAAAA/,100,1.00,normal,5,1,false');
  assert.ok(!/(^|[^\r])\n/.test(csv), 'only CRLF line endings');
  assert.equal(rows[0].code, 'AAAAA', 'input not reordered');
});

test('toCsv: quotes embedded quotes and newlines; plain username', () => {
  const rows = [{ ...reel('AAAAA', 1), multiple: 1, tier: 'normal' }];
  assert.equal(toCsv(rows, 'say "hi"\nthere').split('\r\n')[1].split(',')[1], '"say ""hi""\nthere"');
  assert.equal(toCsv(rows, 'natgeo').split('\r\n')[1].split(',')[1], 'natgeo');
});

test('toCsv: empty rows still has a header', () => {
  for (const rows of [[], null, undefined]) {
    assert.equal(toCsv(rows, 'natgeo').split('\r\n')[0], 'rank,username,code,url,views,multiple,tier,likes,comments,pinned');
  }
});

function sampleAnalysis() {
  // 60 reels, median 412K, two viral, one notable
  const reels = [];
  for (let i = 0; i < 57; i++) reels.push(reel('Norm' + String(i).padStart(4, '0'), 412000));
  reels.push(reel('NOTAB', 1300000));
  reels.push(reel('ABCDE', 16974400));
  reels.push(reel('DEFGH', 5108800));
  return analyze(reels, {});
}

test('toClipboardText: summary and ranked list', () => {
  const a = sampleAnalysis();
  const text = toClipboardText(a, '@natgeo');
  const lines = text.split('\n');
  assert.equal(lines[0], '@natgeo reel outliers');
  assert.match(lines[1], /^60 reels scanned\. Typical 412K views, average [\d.]+[KM]\. Viral = 10x typical \(4\.1M\+\)\.$/);
  assert.equal(lines[2], '');
  assert.equal(lines[3], '1. 41.2x  17M views  https://www.instagram.com/reel/ABCDE/');
  assert.equal(lines[4], '2. 12.4x  5.1M views  https://www.instagram.com/reel/DEFGH/');
  assert.equal(lines[5], '3. 3.2x  1.3M views  https://www.instagram.com/reel/NOTAB/ (notable)');
});

test('toClipboardText: viral rows come before notable even when notable has more views', () => {
  const a = {
    count: 6, sufficient: true, mean: 10, median: 10, max: 100, viralThreshold: 100, notableThreshold: 30,
    rows: [], byCode: new Map(),
    outliers: [
      { ...reel('NOTAB', 200), multiple: 20, tier: 'notable' },
      { ...reel('VIRAL', 150), multiple: 15, tier: 'viral' },
    ],
  };
  const lines = toClipboardText(a, 'x').split('\n');
  assert.match(lines[3], /VIRAL/);
  assert.match(lines[4], /NOTAB.*\(notable\)$/);
});

test('toClipboardText: no outliers, insufficient sample, null analysis', () => {
  const none = analyze([reel('AAAAA', 1), reel('BBBBB', 1), reel('CCCCC', 1), reel('DDDDD', 1), reel('EEEEE', 1)], {});
  const t1 = toClipboardText(none, 'natgeo');
  assert.match(t1, /^@natgeo reel outliers\n5 reels scanned\./);
  assert.match(t1, /No outliers/);

  const few = analyze([reel('AAAAA', 1), reel('BBBBB', 100)], {});
  assert.match(toClipboardText(few, 'natgeo'), /2 reels scanned/);

  const one = analyze([reel('AAAAA', 1)], {});
  assert.match(toClipboardText(one, 'natgeo'), /1 reel scanned/);

  assert.doesNotThrow(() => toClipboardText(null, ''));
  assert.doesNotThrow(() => toClipboardText(analyze([], {}), undefined));
});
