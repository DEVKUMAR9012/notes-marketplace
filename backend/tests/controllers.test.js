'use strict';

const { describe, it, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const express = require('express');
const jwt = require('jsonwebtoken');

// Configure isolated test environment (NEVER connects to real DB, SMTP, or Razorpay)
process.env.JWT_SECRET = 'isolated-test-jwt-secret-key-at-least-32-chars-long';
process.env.RAZORPAY_KEY_ID = 'rzp_test_mock_key';
process.env.RAZORPAY_SECRET = 'rzp_test_mock_secret_value';

const User = require('../models/User');
const Note = require('../models/Note');
const PendingPayment = require('../models/PendingPayment');
const Setting = require('../models/Setting');
const Order = require('../models/Order');
const Transaction = require('../models/Transaction');
const Bundle = require('../models/Bundle');
const { userCache, publicCache } = require('../utils/fastCache');

const authController = require('../controllers/authController');
const noteController = require('../controllers/noteController');
const paymentController = require('../controllers/paymentController');
const chatRoutes = require('../routes/chatRoutes');
const { protect, admin } = require('../middleware/authMiddleware');

function mockRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    set(k, v) { this.headers[k] = v; return this; },
    status(c) { this.statusCode = c; return this; },
    json(data) { this.body = data; return this; },
  };
}

function makeToken(id) {
  return jwt.sign({ id }, process.env.JWT_SECRET, { expiresIn: '10m' });
}

describe('authController (mocked DB)', () => {
  const origFindOne = User.findOne;
  beforeEach(() => {
    User.findOne = origFindOne;
    userCache.clear();
  });
  after(() => { User.findOne = origFindOne; });

  it('rejects missing fields, invalid email, and short passwords on register', async () => {
    const r1 = mockRes();
    await authController.register({ body: { name: '', email: '', password: '' } }, r1);
    assert.equal(r1.statusCode, 400);

    const r2 = mockRes();
    await authController.register({ body: { name: 'Ada', email: 'bad-email', password: 'password123' } }, r2);
    assert.equal(r2.statusCode, 400);

    const r3 = mockRes();
    await authController.register({ body: { name: 'Ada', email: 'ada@example.com', password: '123' } }, r3);
    assert.equal(r3.statusCode, 400);
  });

  it('rejects duplicate verified email on register', async () => {
    User.findOne = async () => ({ email: 'ada@example.com', isVerified: true });
    const res = mockRes();
    await authController.register(
      { body: { name: 'Ada Lovelace', email: 'ada@example.com', password: 'password123' } },
      res
    );
    assert.equal(res.statusCode, 400);
    assert.match(res.body.message, /already exists/i);
  });

  it('handles login validation, wrong password (401), and blocked user (403)', async () => {
    const rMissing = mockRes();
    await authController.login({ body: { email: '', password: '' } }, rMissing);
    assert.equal(rMissing.statusCode, 400);

    User.findOne = () => ({
      select: async () => ({
        _id: '507f1f77bcf86cd799439011',
        email: 'user@example.com',
        isBlocked: true,
        isVerified: true,
        comparePassword: async () => true,
      }),
    });
    const rBlocked = mockRes();
    await authController.login({ body: { email: 'user@example.com', password: 'password123' } }, rBlocked);
    assert.equal(rBlocked.statusCode, 403);

    User.findOne = () => ({
      select: async () => ({
        _id: '507f1f77bcf86cd799439011',
        email: 'user@example.com',
        isBlocked: false,
        isVerified: true,
        comparePassword: async () => false,
      }),
    });
    const rWrong = mockRes();
    await authController.login({ body: { email: 'user@example.com', password: 'wrong' } }, rWrong);
    assert.equal(rWrong.statusCode, 401);
  });

  it('returns uniform message on forgotPassword for unknown emails (anti-enumeration)', async () => {
    User.findOne = async () => null;
    const res = mockRes();
    await authController.forgotPassword({ body: { email: 'nobody@example.com' } }, res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.match(res.body.message, /If an account exists/i);
  });
});

describe('noteController search, filtering, and validation (mocked DB)', () => {
  const origFind = Note.find;
  const origCount = Note.countDocuments;
  const origFindById = Note.findById;

  beforeEach(() => {
    Note.find = origFind;
    Note.countDocuments = origCount;
    Note.findById = origFindById;
    publicCache.clear();
  });

  after(() => {
    Note.find = origFind;
    Note.countDocuments = origCount;
    Note.findById = origFindById;
  });

  it('escapes regex search, allow-lists sort, and clamps pagination', async () => {
    let capturedQuery = null;
    let capturedSort = null;
    let capturedLimit = null;

    Note.find = (q) => {
      capturedQuery = q;
      const chain = {
        select() { return this; },
        populate() { return this; },
        sort(s) { capturedSort = s; return this; },
        skip() { return this; },
        limit(l) { capturedLimit = l; return this; },
        lean: async () => [{ _id: '507f1f77bcf86cd799439012', title: 'DSA [Unit 1]', price: 0, uploadedBy: { name: 'Dev', isVerified: true } }],
      };
      return chain;
    };
    Note.countDocuments = async () => 1;

    const res = mockRes();
    await noteController.getNotes(
      { query: { search: '[Unit 1', sort: '__proto__', order: 'asc', limit: '999', page: '1' } },
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(capturedLimit, 50); // clamped from 999
    assert.deepEqual(capturedSort, { createdAt: 1, _id: -1 }); // __proto__ rejected -> createdAt
    assert.equal(capturedQuery.$or[0].title.$regex, '\\[Unit 1');
    assert.equal(res.body.notes[0].sellerName, 'Dev');
    assert.equal(res.body.notes[0].verified, true);
  });

  it('rejects invalid ObjectId on getNote (400) and invalid price on createNote (400)', async () => {
    const rBad = mockRes();
    await noteController.getNote({ params: { id: 'not-an-id' } }, rBad);
    assert.equal(rBad.statusCode, 400);

    const rPrice = mockRes();
    await noteController.createNote(
      {
        user: { _id: '507f1f77bcf86cd799439011' },
        body: { title: 'Test', subject: 'CS', price: '-50' },
        files: { pdf: [{ path: 'https://res.cloudinary.com/demo/test.pdf', size: 100 }] },
      },
      rPrice
    );
    assert.equal(rPrice.statusCode, 400);
  });
});

describe('paymentController signature verification & ownership (mocked)', () => {
  const originals = {
    pendingFindOne: PendingPayment.findOne,
    pendingUpdate: PendingPayment.findOneAndUpdate,
    noteFind: Note.find,
    noteUpdate: Note.findByIdAndUpdate,
    settingFindOne: Setting.findOne,
    userFindById: User.findById,
    userUpdate: User.findByIdAndUpdate,
    orderUpdate: Order.findOneAndUpdate,
    txInsert: Transaction.insertMany,
    bundleUpdate: Bundle.findByIdAndUpdate,
  };

  after(() => {
    PendingPayment.findOne = originals.pendingFindOne;
    PendingPayment.findOneAndUpdate = originals.pendingUpdate;
    Note.find = originals.noteFind;
    Note.findByIdAndUpdate = originals.noteUpdate;
    Setting.findOne = originals.settingFindOne;
    User.findById = originals.userFindById;
    User.findByIdAndUpdate = originals.userUpdate;
    Order.findOneAndUpdate = originals.orderUpdate;
    Transaction.insertMany = originals.txInsert;
    Bundle.findByIdAndUpdate = originals.bundleUpdate;
  });

  it('rejects missing fields (400) and tampered HMAC signature (400)', async () => {
    const r1 = mockRes();
    await paymentController.verifyPayment({ user: { _id: 'u1' }, body: {} }, r1);
    assert.equal(r1.statusCode, 400);

    const r2 = mockRes();
    await paymentController.verifyPayment(
      {
        user: { _id: 'u1' },
        body: {
          razorpay_order_id: 'order_123',
          razorpay_payment_id: 'pay_456',
          razorpay_signature: 'deadbeef',
        },
      },
      r2
    );
    assert.equal(r2.statusCode, 400);
    assert.match(r2.body.message, /verification failed/i);
  });

  it('rejects verifying an order belonging to another user (403)', async () => {
    const orderId = 'order_abc';
    const paymentId = 'pay_xyz';
    const sig = crypto
      .createHmac('sha256', process.env.RAZORPAY_SECRET)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    PendingPayment.findOne = async () => ({ _id: 'pp1', buyer: 'owner_user', noteIds: ['n1'], status: 'pending' });
    const res = mockRes();
    await paymentController.verifyPayment(
      {
        user: { _id: 'other_user' },
        body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig },
      },
      res
    );
    assert.equal(res.statusCode, 403);
  });

  it('accepts valid HMAC signature, unlocks note idempotently, and prevents double-crediting', async () => {
    const buyerId = '507f1f77bcf86cd799439011';
    const sellerId = '507f1f77bcf86cd799439022';
    const noteId = '507f1f77bcf86cd799439033';
    const orderId = 'order_valid';
    const paymentId = 'pay_valid';
    const sig = crypto
      .createHmac('sha256', process.env.RAZORPAY_SECRET)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    let claimedOnce = false;
    PendingPayment.findOne = async () => ({ _id: 'pp2', buyer: buyerId, noteIds: [noteId], status: 'pending' });
    PendingPayment.findOneAndUpdate = async () => {
      if (claimedOnce) return null;
      claimedOnce = true;
      return { _id: 'pp2', status: 'verified' };
    };
    Note.find = async () => [{ _id: noteId, title: 'OS Notes', price: 100, pdfUrl: 'https://res.cloudinary.com/demo/os.pdf', uploadedBy: sellerId, purchasedBy: [] }];
    Note.findByIdAndUpdate = async () => ({});
    Setting.findOne = () => ({ select() { return { lean: async () => ({ platformFee: 10 }) }; } });
    User.findById = () => ({ select: async () => ({ _id: buyerId, name: 'Buyer', email: '' }) });
    let sellerCredited = 0;
    User.findByIdAndUpdate = (id, update) => {
      if (String(id) === sellerId && update?.$inc?.walletBalance) {
        sellerCredited += update.$inc.walletBalance;
      }
      const doc = { _id: id, name: 'Seller', email: '' };
      return {
        select: async () => doc,
        then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject),
      };
    };
    Order.findOneAndUpdate = async () => ({});
    Transaction.insertMany = async () => [];

    const reqObj = {
      user: { _id: buyerId },
      body: { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: sig },
    };
    const rFirst = mockRes();
    await paymentController.verifyPayment(reqObj, rFirst);
    assert.equal(rFirst.statusCode, 200);
    assert.equal(rFirst.body.success, true);
    assert.equal(sellerCredited, 90); // 100 - 10% fee

    const rDup = mockRes();
    await paymentController.verifyPayment(reqObj, rDup);
    assert.equal(rDup.statusCode, 200);
    assert.match(rDup.body.message, /already verified/i);
    assert.equal(sellerCredited, 90); // NOT double-credited
  });
});

describe('HTTP integration: admin RBAC and SSRF proxy guard', () => {
  const app = express();
  app.use(express.json());
  app.get('/api/admin/dashboard', protect, admin, (req, res) => res.json({ success: true }));
  app.use('/api/chat', chatRoutes);

  const server = http.createServer(app);
  let baseUrl;
  const ready = new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });

  after(() => server.close());

  it('denies non-admin (403) and allows admin (200) on admin endpoint', async () => {
    await ready;
    const origFindById = User.findById;
    try {
      const uid = '507f1f77bcf86cd799439099';
      userCache.clear();
      User.findById = () => ({
        select() { return this; },
        lean: async () => ({ _id: uid, role: 'user', isBlocked: false }),
      });
      const rUser = await fetch(`${baseUrl}/api/admin/dashboard`, {
        headers: { Authorization: `Bearer ${makeToken(uid)}` },
      });
      assert.equal(rUser.status, 403);

      userCache.clear();
      User.findById = () => ({
        select() { return this; },
        lean: async () => ({ _id: uid, role: 'admin', isBlocked: false }),
      });
      const rAdmin = await fetch(`${baseUrl}/api/admin/dashboard`, {
        headers: { Authorization: `Bearer ${makeToken(uid)}` },
      });
      assert.equal(rAdmin.status, 200);
    } finally {
      User.findById = origFindById;
      userCache.clear();
    }
  });

  it('blocks SSRF bypass URLs on /api/chat/download-proxy', async () => {
    await ready;
    const rEvil = await fetch(
      `${baseUrl}/api/chat/download-proxy?url=${encodeURIComponent('https://res.cloudinary.com.evil.com/x.pdf')}`
    );
    const rLocal = await fetch(
      `${baseUrl}/api/chat/download-proxy?url=${encodeURIComponent('http://127.0.0.1:5000/api/health')}`
    );
    assert.equal(rEvil.status, 400);
    assert.equal(rLocal.status, 400);
  });
});
