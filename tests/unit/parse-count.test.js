'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCount } = require('../../src/lib/parse-count.js');

test('attaches to globalThis.ReelOutliers', () => {
  assert.equal(globalThis.ReelOutliers.parseCount, parseCount);
});

test('examples from ARCHITECTURE.md', () => {
  const cases = {
    '44.5m': 44500000,
    '413k': 413000,
    '6,079': 6079,
    '1.2B': 1200000000,
    '12,3 K': 12300,
    '1 234': 1234,
    '1.2万': 12000,
    '3亿': 300000000,
    '1,2 Mio.': 1200000,
    '12 тыс.': 12000,
    '3,4 млн': 3400000,
  };
  for (const [input, expected] of Object.entries(cases)) {
    assert.equal(parseCount(input), expected, input);
  }
});

test('plain integers and thousands separators', () => {
  assert.equal(parseCount('0'), 0);
  assert.equal(parseCount('7'), 7);
  assert.equal(parseCount('999'), 999);
  assert.equal(parseCount('123456'), 123456);
  assert.equal(parseCount('1.234.567'), 1234567);
  assert.equal(parseCount('1,234,567'), 1234567);
  assert.equal(parseCount('1 234 567'), 1234567);
});

test('suffixes are case-insensitive and take 1 to 2 decimals', () => {
  assert.equal(parseCount('44.5M'), 44500000);
  assert.equal(parseCount('413K'), 413000);
  assert.equal(parseCount('1.25k'), 1250);
  assert.equal(parseCount('2b'), 2000000000);
  assert.equal(parseCount('3 thousand'), 3000);
  assert.equal(parseCount('1.5 Million'), 1500000);
  assert.equal(parseCount('2 BILLION'), 2000000000);
  assert.equal(parseCount('4 Mrd.'), 4000000000);
  assert.equal(parseCount('2 mio'), 2000000);
  assert.equal(parseCount('1,5 млрд'), 1500000000);
  assert.equal(parseCount('5千'), 5000);
});

test('rounds to an integer', () => {
  assert.equal(parseCount('1.23k'), 1230);
  assert.equal(parseCount('1.2b'), 1200000000);
  assert.ok(Number.isInteger(parseCount('4.47m')));
});

test('strips non-breaking, narrow and thin spaces and trims', () => {
  assert.equal(parseCount('  44.5m \n'), 44500000);
  assert.equal(parseCount('12,3 K'), 12300);
  assert.equal(parseCount('1 234'), 1234);
  assert.equal(parseCount('1 234 567'), 1234567);
});

test('returns null for things that are not counts', () => {
  const bad = [
    '', '   ', 'k', 'abc', '-5', '-1.2k', '0:34', '1:02:03', '413k likes',
    'views 12', '12 mil', '1.5', '1,2', '12.345K', '1,23,456', '1,234.567',
    '1,234 567', '12kk', '1.2.3k', '+5', '5%', '1e6', 'NaN', 'Infinity',
    '12,3456', '1..2k', '.5k', '5.k',
  ];
  for (const input of bad) assert.equal(parseCount(input), null, JSON.stringify(input));
});

test('returns null for non-string, non-number input', () => {
  for (const input of [null, undefined, {}, [], true, NaN, -1, Infinity]) {
    assert.equal(parseCount(input), null, String(input));
  }
});

test('accepts finite non-negative numbers as-is (rounded)', () => {
  assert.equal(parseCount(42), 42);
  assert.equal(parseCount(41.6), 42);
});

test('huge numbers: beyond safe integer range is null', () => {
  assert.equal(parseCount('9,007,199,254,740,991'), Number.MAX_SAFE_INTEGER);
  assert.equal(parseCount('99999999999999999999'), null);
  assert.equal(parseCount('999999999b'), null);
  assert.equal(parseCount('999b'), 999000000000);
});
