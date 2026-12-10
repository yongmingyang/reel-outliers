const test = require('node:test');
const assert = require('node:assert/strict');
const { getPageContext, MESSAGE_SOURCE, findTiles, readEmbeddedPayloads } = require('../../src/content/dom.js');

const ctx = (pathname) => getPageContext({ pathname });
const OTHER = { kind: 'other', username: null };

test('MESSAGE_SOURCE', () => {
  assert.equal(MESSAGE_SOURCE, 'reel-outliers');
});

test('reels tab', () => {
  assert.deepEqual(ctx('/natgeo/reels/'), { kind: 'reels', username: 'natgeo' });
  assert.deepEqual(ctx('/natgeo/reels'), { kind: 'reels', username: 'natgeo' });
  assert.deepEqual(ctx('/some.user_1/reels/'), { kind: 'reels', username: 'some.user_1' });
});

test('profile and its other tabs', () => {
  assert.deepEqual(ctx('/natgeo/'), { kind: 'profile', username: 'natgeo' });
  assert.deepEqual(ctx('/natgeo'), { kind: 'profile', username: 'natgeo' });
  for (const tab of ['tagged', 'reposts', 'saved']) {
    assert.deepEqual(ctx(`/natgeo/${tab}/`), { kind: 'profile', username: 'natgeo' }, tab);
  }
});

test('single post overlays are other', () => {
  assert.deepEqual(ctx('/natgeo/reel/DgvENhohMuK/'), OTHER);
  assert.deepEqual(ctx('/natgeo/p/DgvENhohMuK/'), OTHER);
  assert.deepEqual(ctx('/natgeo/reels/extra/'), OTHER);
});

test('reserved first segments are other', () => {
  const reserved = [
    'explore', 'reels', 'reel', 'p', 'tv', 'direct', 'accounts', 'stories',
    'about', 'legal', 'developer', 'web', 'challenge', 'emails', 'graphql',
    'api', 'static', 'privacy', 'press', 'directory', 'lite', 'session',
    'oauth', 'ads', 'create', 'your_activity', 'archive', 'notifications',
  ];
  for (const seg of reserved) {
    assert.deepEqual(ctx(`/${seg}/`), OTHER, seg);
    assert.deepEqual(ctx(`/${seg}/reels/`), OTHER, `${seg}/reels`);
  }
  assert.deepEqual(ctx('/reel/DgvENhohMuK/'), OTHER);
  assert.deepEqual(ctx('/Explore/'), OTHER);
});

test('empty, invalid and odd input is other', () => {
  assert.deepEqual(ctx('/'), OTHER);
  assert.deepEqual(ctx(''), OTHER);
  assert.deepEqual(ctx('/bad-name/'), OTHER);
  assert.deepEqual(ctx('/a'.padEnd(33, 'x') + '/'), OTHER); // 32 chars
  assert.deepEqual(ctx('/%E2%9C%93/'), OTHER);
  assert.deepEqual(getPageContext({}), OTHER);
  assert.deepEqual(getPageContext(null), OTHER);
});

test('username length bound', () => {
  const thirty = 'a'.repeat(30);
  assert.deepEqual(ctx(`/${thirty}/reels/`), { kind: 'reels', username: thirty });
  assert.deepEqual(ctx(`/${thirty}a/reels/`), OTHER);
});

test('DOM readers do not throw without a DOM', () => {
  assert.deepEqual(findTiles(null), []);
  assert.deepEqual(readEmbeddedPayloads(null), []);
});
