const mongoose = require('mongoose');

/**
 * Server-side payment intent record created during POST /api/payments/create-order.
 * Prevents tampering with processedIds / note prices during POST /api/payments/verify.
 * Auto-expires after 24 hours via TTL index.
 */
const pendingPaymentSchema = new mongoose.Schema({
  razorpayOrderId: {
    type: String,
    required: true,
    unique: true,
    index: true,
  },
  buyer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  checkoutType: {
    type: String,
    enum: ['single', 'cart', 'bundle'],
    required: true,
  },
  noteIds: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Note',
    required: true,
  }],
  bundleId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Bundle',
    default: null,
  },
  expectedAmount: {
    type: Number,
    required: true,
    min: 0,
  },
  status: {
    type: String,
    enum: ['pending', 'verified'],
    default: 'pending',
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 60 * 60 * 24, // 24h TTL cleanup
  },
});

module.exports = mongoose.model('PendingPayment', pendingPaymentSchema);
