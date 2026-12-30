'use strict';

const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

process.env.JWT_SECRET = 'test-secret-only-for-unit-tests-do-not-use-in-prod-123456';

const User = require('../models/User');
const { userCache } = require('../utils/fastCache');
const { protect, admin, requireSeller } = require('../middleware/authMiddleware');

function makeRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(data) { this.body = data; return this; },
  };
  return res;
}

describe('authMiddleware', () => {
  beforeEach(() => {
    userCache.clear();
  });

  it('rejects requests without Bearer token (401)', async () => {
    const req = { headers: {} };
    const res = makeRes();
    let nextCalled = false;
    await protect(req, res, () => { nextCalled = true; });
    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 401);
  });

  it('rejects invalid JWT tokens (401)', async () => {
    const req = { headers: { authorization: 'Bearer invalid.jwt.value' } };
    const res = makeRes();
    await protect(req, res, () => {});
    assert.equal(res.statusCode, 401);
  });

  it('rejects expired JWT tokens with clear message (401)', async () => {
    const token = jwt.sign({ id: '507f1f77bcf86cd799439011' }, process.env.JWT_SECRET, { expiresIn: -10 });
    const req = { headers: { authorization: `Bearer ${token}` } };
    const res = makeRes();
    await protect(req, res, () => {});
    assert.equal(res.statusCode, 401);
    assert.match(res.body.message, /expired/i);
  });

  it('attaches lean cached user and blocks isBlocked accounts (403)', async () => {
    const origFindById = User.findById;
    const uid = '507f1f77bcf86cd799439011';
    let dbCalls = 0;
    User.findById = () => ({
      select() { return this; },
      lean: async () => {
        dbCalls++;
        return { _id: uid, name: 'Test User', role: 'user', isBlocked: false };
      },
    });

    try {
      const token = jwt.sign({ id: uid }, process.env.JWT_SECRET, { expiresIn: '5m' });
      const req1 = { headers: { authorization: `Bearer ${token}` } };
      const res1 = makeRes();
      let passed1 = false;
      await protect(req1, res1, () => { passed1 = true; });
      assert.equal(passed1, true);
      assert.equal(req1.user._id, uid);

      // Second call hits userCache (0 extra DB queries)
      const req2 = { headers: { authorization: `Bearer ${token}` } };
      await protect(req2, makeRes(), () => {});
      assert.equal(dbCalls, 1);

      // Blocked user returns 403
      userCache.clear();
      User.findById = () => ({
        select() { return this; },
        lean: async () => ({ _id: uid, name: 'Blocked', role: 'user', isBlocked: true }),
      });
      const res3 = makeRes();
      let passed3 = false;
      await protect({ headers: { authorization: `Bearer ${token}` } }, res3, () => { passed3 = true; });
      assert.equal(passed3, false);
      assert.equal(res3.statusCode, 403);
    } finally {
      User.findById = origFindById;
    }
  });

  it('enforces admin and requireSeller RBAC guards', () => {
    const denied = makeRes();
    let ok = false;
    admin({ user: { role: 'user' } }, denied, () => { ok = true; });
    assert.equal(ok, false);
    assert.equal(denied.statusCode, 403);

    admin({ user: { role: 'admin' } }, makeRes(), () => { ok = true; });
    assert.equal(ok, true);

    const sellerDenied = makeRes();
    let sellerOk = false;
    requireSeller({ user: { role: 'user', sellerStatus: 'none' } }, sellerDenied, () => { sellerOk = true; });
    assert.equal(sellerOk, false);
    assert.equal(sellerDenied.statusCode, 403);
    assert.equal(sellerDenied.body.code, 'SELLER_REQUIRED');

    requireSeller({ user: { role: 'user', sellerStatus: 'active' } }, makeRes(), () => { sellerOk = true; });
    assert.equal(sellerOk, true);
  });
});
