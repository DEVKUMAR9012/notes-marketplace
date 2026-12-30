'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  escapeRegex,
  isValidObjectId,
  normalizeEmail,
  isValidEmail,
  escapeHtml,
  clampInt,
  isSafeRemoteUrl,
} = require('../utils/validators');

describe('validators', () => {
  it('escapeRegex escapes regex metacharacters safely', () => {
    const raw = 'C++ [Sem 1] (a.*b)?$^\\|';
    const escaped = escapeRegex(raw);
    assert.doesNotThrow(() => new RegExp(escaped, 'i'));
    assert.equal(new RegExp(escaped).test(raw), true);
    assert.equal(new RegExp(escaped).test('C++ XSem 1X'), false);
    assert.equal(escapeRegex(null), '');
  });

  it('isValidObjectId accepts only 24-hex ObjectIds', () => {
    assert.equal(isValidObjectId('507f1f77bcf86cd799439011'), true);
    assert.equal(isValidObjectId('notanid'), false);
    assert.equal(isValidObjectId('507f1f77bcf86cd79943901z'), false);
    assert.equal(isValidObjectId('guest_abc12345'), false);
    assert.equal(isValidObjectId(''), false);
    assert.equal(isValidObjectId(null), false);
  });

  it('normalizeEmail and isValidEmail handle modern TLDs and plus addressing', () => {
    assert.equal(normalizeEmail('  User+Tag@NotesHere.SITE '), 'user+tag@noteshere.site');
    assert.equal(isValidEmail('student+1@university.edu.in'), true);
    assert.equal(isValidEmail('dev@noteshere.site'), true);
    assert.equal(isValidEmail('not-an-email'), false);
    assert.equal(isValidEmail('a@b'), false);
    assert.equal(isValidEmail(''), false);
  });

  it('escapeHtml neutralizes XSS characters', () => {
    const out = escapeHtml('<script>alert("xss" & \'1\')</script>');
    assert.equal(out.includes('<script>'), false);
    assert.equal(out, '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;');
  });

  it('clampInt enforces min, max, and fallback', () => {
    assert.equal(clampInt('25', 12, 1, 50), 25);
    assert.equal(clampInt('999', 12, 1, 50), 50);
    assert.equal(clampInt('-5', 12, 1, 50), 1);
    assert.equal(clampInt('abc', 12, 1, 50), 12);
    assert.equal(clampInt(undefined, 12, 1, 50), 12);
  });

  it('isSafeRemoteUrl blocks private networks and non-http protocols', () => {
    assert.equal(isSafeRemoteUrl('https://res.cloudinary.com/demo/sample.pdf'), true);
    assert.equal(isSafeRemoteUrl('http://127.0.0.1:5000/api/health'), false);
    assert.equal(isSafeRemoteUrl('http://localhost/secret'), false);
    assert.equal(isSafeRemoteUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafeRemoteUrl('http://10.0.0.5/internal'), false);
    assert.equal(isSafeRemoteUrl('http://192.168.1.1/router'), false);
    assert.equal(isSafeRemoteUrl('file:///etc/passwd'), false);
    assert.equal(isSafeRemoteUrl('javascript:alert(1)'), false);
  });
});
