const Razorpay = require('razorpay');
const crypto = require('crypto');
const Note = require('../models/Note');
const User = require('../models/User');
const Bundle = require('../models/Bundle');
const Order = require('../models/Order');
const Transaction = require('../models/Transaction');
const Withdrawal = require('../models/Withdrawal');
const PendingPayment = require('../models/PendingPayment');
const Setting = require('../models/Setting');
const sendEmail = require('../utils/sendEmail');
const templates = require('../utils/emailTemplates');
const { isValidObjectId } = require('../utils/validators');

const UPI_REGEX = /^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/;

const getRazorpayClient = () => {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_SECRET) {
    throw new Error('Razorpay credentials are not configured on server');
  }
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_SECRET,
  });
};

const timingSafeEqualHex = (a, b) => {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

// ── Create Razorpay Order ──────────────────────────────────────────────────────
exports.createOrder = async (req, res) => {
  try {
    const { noteId, noteIds, bundleId } = req.body;
    const userId = req.user._id;

    let itemsToProcess = [];
    let title = '';
    let amount = 0;
    let checkoutType = 'single';
    let validBundleId = null;

    if (bundleId) {
      if (!isValidObjectId(bundleId)) return res.status(400).json({ message: 'Invalid bundleId' });
      const bundle = await Bundle.findById(bundleId);
      if (!bundle) return res.status(404).json({ message: 'Bundle not found' });
      itemsToProcess = [...new Set(bundle.notes.map(String))];
      amount = Number(bundle.price);
      title = `Bundle: ${bundle.title}`;
      checkoutType = 'bundle';
      validBundleId = bundle._id;
    } else if (Array.isArray(noteIds) && noteIds.length > 0) {
      const uniqueIds = [...new Set(noteIds.map(String).filter(isValidObjectId))];
      if (!uniqueIds.length) return res.status(400).json({ message: 'No valid noteIds provided' });
      const notes = await Note.find({ _id: { $in: uniqueIds } });
      if (!notes.length) return res.status(404).json({ message: 'Notes not found' });
      itemsToProcess = notes.map((n) => n._id);
      amount = notes.reduce((sum, n) => sum + Math.max(0, Number(n.price) || 0), 0);
      title = `Cart Checkout (${notes.length} items)`;
      checkoutType = 'cart';
    } else if (noteId) {
      if (!isValidObjectId(noteId)) return res.status(400).json({ message: 'Invalid noteId' });
      const note = await Note.findById(noteId);
      if (!note) return res.status(404).json({ message: 'Note not found' });
      itemsToProcess = [note._id];
      amount = Math.max(0, Number(note.price) || 0);
      title = note.title;
      checkoutType = 'single';
    } else {
      return res.status(400).json({ message: 'Please provide noteId, noteIds, or bundleId' });
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      return res.status(400).json({ message: 'Total amount is free' });
    }

    const razorpay = getRazorpayClient();
    const amountPaise = Math.round(amount * 100);
    const options = {
      amount: amountPaise,
      currency: 'INR',
      receipt: `r_${userId.toString().slice(-8)}_${Date.now().toString(36)}`,
      notes: {
        userId: userId.toString(),
        checkoutType,
        itemCount: String(itemsToProcess.length),
        amount: String(amount),
      },
    };

    const order = await razorpay.orders.create(options);

    // Persist trusted server-side intent so verifyPayment NEVER trusts client processedIds
    await PendingPayment.create({
      razorpayOrderId: order.id,
      buyer: userId,
      checkoutType,
      noteIds: itemsToProcess,
      bundleId: validBundleId,
      expectedAmount: amount,
      status: 'pending',
    });

    res.json({
      orderId: order.id,
      amount: order.amount,
      currency: order.currency,
      key: process.env.RAZORPAY_KEY_ID,
      title,
      processedIds: itemsToProcess,
    });
  } catch (err) {
    console.error('Create order error:', err.message);
    res.status(500).json({ message: 'Payment initiation failed' });
  }
};

// ── Verify Payment & Unlock Note(s) ──────────────────────────────────────────────
exports.verifyPayment = async (req, res) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
    const userId = req.user._id;

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
      return res.status(400).json({ message: 'Missing payment details' });
    }
    if (!process.env.RAZORPAY_SECRET) {
      return res.status(500).json({ message: 'Payment configuration error' });
    }

    const body = `${razorpay_order_id}|${razorpay_payment_id}`;
    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_SECRET)
      .update(body)
      .digest('hex');

    if (!timingSafeEqualHex(expectedSignature, razorpay_signature)) {
      return res.status(400).json({ message: 'Payment verification failed' });
    }

    // Look up trusted server-side payment intent
    const pending = await PendingPayment.findOne({ razorpayOrderId: razorpay_order_id });
    if (!pending) {
      return res.status(404).json({ message: 'Payment order record not found. Contact support.' });
    }
    if (String(pending.buyer) !== String(userId)) {
      return res.status(403).json({ message: 'Order does not belong to this user' });
    }

    // Atomic transition from pending -> verified to prevent concurrent double-crediting
    const claimed = await PendingPayment.findOneAndUpdate(
      { _id: pending._id, status: 'pending' },
      { $set: { status: 'verified' } },
      { new: true }
    );

    const noteIds = pending.noteIds;
    const notes = await Note.find({ _id: { $in: noteIds } });
    if (!notes.length) return res.status(404).json({ message: 'Notes not found' });

    if (!claimed) {
      const pdfUrls = notes.map((n) => n.pdfUrl);
      return res.json({
        success: true,
        message: 'Payment already verified',
        pdfUrls,
        pdfUrl: pdfUrls[0] || null,
      });
    }

    const settings = await Setting.findOne().select('platformFee').lean();
    const feePercent = settings?.platformFee ?? 10;

    const buyer = await User.findById(userId).select('name email _id');
    const pdfUrls = [];

    for (const note of notes) {
      pdfUrls.push(note.pdfUrl);
      if (note.purchasedBy?.some((id) => id.toString() === userId.toString())) {
        continue;
      }

      const grossAmount = Number(note.price) || 0;
      const platformFee = Math.round(grossAmount * (feePercent / 100));
      const sellerEarning = Math.max(0, grossAmount - platformFee);

      await Note.findByIdAndUpdate(note._id, {
        $addToSet: { purchasedBy: userId },
        $inc: { downloads: 1, totalEarnings: grossAmount },
      });

      await User.findByIdAndUpdate(userId, {
        $addToSet: { purchasedNotes: note._id },
        $pull: { cart: note._id, wishlist: note._id },
        $inc: { stars: 10 },
        $push: {
          transactions: {
            type: 'debit',
            amount: grossAmount,
            description: `Purchased: ${note.title}`,
            noteId: note._id,
          },
        },
      });

      const sellerUser = await User.findByIdAndUpdate(
        note.uploadedBy,
        {
          $inc: { walletBalance: sellerEarning, totalEarnings: sellerEarning, totalSales: 1 },
          $push: {
            transactions: {
              type: 'credit',
              amount: sellerEarning,
              description: `Sale: ${note.title}`,
              noteId: note._id,
            },
          },
        },
        { new: true }
      ).select('name');

      await Order.findOneAndUpdate(
        { razorpayOrderId: razorpay_order_id, note: note._id },
        {
          $setOnInsert: {
            buyer: userId,
            seller: note.uploadedBy,
            note: note._id,
            amount: grossAmount,
            platformFee,
            sellerEarning,
            platformFeePercent: feePercent,
            razorpayOrderId: razorpay_order_id,
            razorpayPaymentId: razorpay_payment_id,
            status: 'paid',
            noteTitle: note.title,
            buyerName: buyer?.name || '',
            sellerName: sellerUser?.name || '',
          },
        },
        { upsert: true }
      );

      // Unified Transaction records for Admin Financials tab
      await Transaction.insertMany([
        {
          user: userId,
          userName: buyer?.name || '',
          amount: grossAmount,
          type: 'debit',
          description: `Purchased: ${note.title}`,
          status: 'completed',
          paymentId: razorpay_payment_id,
        },
        {
          user: note.uploadedBy,
          userName: sellerUser?.name || '',
          amount: sellerEarning,
          type: 'credit',
          description: `Sale: ${note.title}`,
          status: 'completed',
          paymentId: razorpay_payment_id,
        },
      ]).catch((txErr) => console.error('Transaction log error:', txErr.message));
    }

    if (pending.bundleId) {
      await Bundle.findByIdAndUpdate(pending.bundleId, { $addToSet: { purchasedBy: userId } });
    }

    if (buyer?.email) {
      const titleSummary = notes.length === 1 ? notes[0].title : `${notes.length} Notes (Cart Checkout)`;
      sendEmail({
        email: buyer.email,
        subject: `✅ Purchase Confirmed - ${titleSummary}`,
        html: templates.purchaseEmail(
          buyer.name,
          buyer._id.toString(),
          titleSummary,
          pending.expectedAmount,
          notes[0]._id.toString()
        ),
        type: 'purchase',
      }).catch(() => {});
    }

    res.json({
      success: true,
      message: 'Payment verified',
      pdfUrls,
      pdfUrl: pdfUrls[0] || null,
    });
  } catch (err) {
    console.error('Verify payment error:', err.message);
    res.status(500).json({ message: 'Payment verification error' });
  }
};

// ── Get Purchase Status ────────────────────────────────────────────────────────
exports.getPurchaseStatus = async (req, res) => {
  try {
    const { noteId } = req.params;
    if (!isValidObjectId(noteId)) return res.status(400).json({ message: 'Invalid note ID' });
    const userId = req.user._id.toString();

    const note = await Note.findById(noteId).select('purchasedBy price pdfUrl title uploadedBy');
    if (!note) return res.status(404).json({ message: 'Note not found' });

    const isOwner = note.uploadedBy?.toString() === userId;
    const isAdmin = req.user.role === 'admin';
    const isPurchased =
      note.price === 0 ||
      isOwner ||
      isAdmin ||
      Boolean(note.purchasedBy?.some((id) => id.toString() === userId));

    res.json({ isPurchased, pdfUrl: isPurchased ? note.pdfUrl : null });
  } catch (err) {
    console.error('Get purchase status error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Buyer: Get My Orders / Purchases ─────────────────────────────────────────
exports.getMyOrders = async (req, res) => {
  try {
    const orders = await Order.find({ buyer: req.user._id, status: 'paid' })
      .populate('note', 'title subject course branch price pdfUrl previewImage')
      .populate('seller', 'name avatar')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, orders });
  } catch (err) {
    console.error('Get my orders error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to fetch your orders' });
  }
};

// ── Wallet Withdraw ─────────────────────────────────────────────────────────
exports.withdrawRequest = async (req, res) => {
  try {
    const userId = req.user._id;
    const withdrawAmount = Number(req.body.amount);
    const cleanUpi = typeof req.body.upiId === 'string' ? req.body.upiId.trim() : '';

    if (!Number.isFinite(withdrawAmount) || !cleanUpi) {
      return res.status(400).json({ message: 'Valid amount and upiId are required' });
    }
    if (withdrawAmount < 50) {
      return res.status(400).json({ message: 'Minimum withdrawal is ₹50' });
    }
    if (!UPI_REGEX.test(cleanUpi)) {
      return res.status(400).json({ message: 'Please enter a valid UPI ID (e.g. yourname@oksbi)' });
    }

    const user = await User.findById(userId).select('name');
    if (!user) return res.status(404).json({ message: 'User not found' });

    // Atomic deduction
    const updatedUser = await User.findOneAndUpdate(
      { _id: userId, walletBalance: { $gte: withdrawAmount } },
      {
        $inc: { walletBalance: -withdrawAmount },
        $push: {
          transactions: {
            type: 'debit',
            amount: withdrawAmount,
            description: `Withdrawal to UPI: ${cleanUpi}`,
          },
        },
      },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(400).json({ message: 'Insufficient balance' });
    }

    try {
      await Withdrawal.create({
        user: userId,
        userName: user.name,
        amount: withdrawAmount,
        upiId: cleanUpi,
        status: 'pending',
      });
    } catch (wdErr) {
      // Compensating refund so wallet balance is never lost if Withdrawal creation fails
      await User.findByIdAndUpdate(userId, { $inc: { walletBalance: withdrawAmount } }).catch(() => {});
      throw wdErr;
    }

    res.json({
      success: true,
      message: `₹${withdrawAmount} withdrawal request submitted to ${cleanUpi}`,
      walletBalance: updatedUser.walletBalance,
    });
  } catch (err) {
    console.error('Withdraw error:', err.message);
    res.status(500).json({ message: 'Withdrawal failed' });
  }
};
