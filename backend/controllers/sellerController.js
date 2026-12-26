const mongoose = require('mongoose');
const User = require('../models/User');
const Note = require('../models/Note');
const Order = require('../models/Order');
const Withdrawal = require('../models/Withdrawal');
const { invalidateUser } = require('../utils/fastCache');

const UPI_REGEX = /^[\w.\-_]{2,256}@[a-zA-Z]{2,64}$/;

// ── 1. Onboard Seller ────────────────────────────────────────────────────────
exports.onboardSeller = async (req, res) => {
  try {
    const { name, collegeName, college, course, branch, year, bio, upiId } = req.body;
    const userId = req.user._id;

    if (!course?.trim() || !branch?.trim() || !upiId?.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Course, Branch, and UPI ID for payouts are required.',
      });
    }

    if (!UPI_REGEX.test(upiId.trim())) {
      return res.status(400).json({
        success: false,
        message: 'Please enter a valid UPI ID (e.g. yourname@oksbi, mobile@paytm).',
      });
    }

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    if (name?.trim()) user.name = name.trim();
    const resolvedCollege = (college || collegeName || '').trim();
    if (resolvedCollege) user.college = resolvedCollege; // Fixed schema field (was user.collegeName)
    if (bio !== undefined) user.bio = String(bio).trim();

    // Preserve admin role — never demote an admin to seller
    if (user.role !== 'admin') user.role = 'seller';
    user.sellerStatus = 'active';
    user.sellerProfile = {
      course: course.trim(),
      branch: branch.trim(),
      year: (year || '').trim(),
      upiId: upiId.trim(),
      completedAt: new Date(),
    };

    await user.save();
    invalidateUser(userId);

    const userObj = user.toObject();
    delete userObj.password;

    res.json({
      success: true,
      message: '🎉 Congratulations! You are now a verified seller.',
      user: userObj,
    });
  } catch (err) {
    console.error('Seller onboarding error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to complete seller onboarding' });
  }
};

// ── 2. Seller Dashboard Stats & Overview ────────────────────────────────────
exports.getSellerDashboard = async (req, res) => {
  try {
    const sellerId = req.user._id;
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    const sellerObjId = new mongoose.Types.ObjectId(sellerId);

    // Parallel queries for O(1) wall-clock latency
    const [user, notes, orders, withdrawals, pendingAgg, monthlyAggregation] = await Promise.all([
      User.findById(sellerId)
        .select('name email avatar college walletBalance totalEarnings totalSales sellerProfile.course sellerProfile.branch sellerProfile.year +sellerProfile.upiId sellerProfile.completedAt sellerStatus role')
        .lean(),
      Note.find({ uploadedBy: sellerId })
        .select('title subject course branch price downloads totalEarnings rating reviews status previewImage pdfUrl createdAt')
        .sort({ createdAt: -1 })
        .lean(),
      Order.find({ seller: sellerId })
        .populate('buyer', 'name avatar email')
        .populate('note', 'title price previewImage')
        .sort({ createdAt: -1 })
        .limit(30)
        .lean(),
      Withdrawal.find({ user: sellerId })
        .sort({ createdAt: -1 })
        .limit(20)
        .lean(),
      // Accurate total pending withdrawals across ALL records (not just latest 20)
      Withdrawal.aggregate([
        { $match: { user: sellerObjId, status: 'pending' } },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]),
      Order.aggregate([
        { $match: { seller: sellerObjId, status: 'paid', createdAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: { month: { $month: '$createdAt' }, year: { $year: '$createdAt' } },
            earnings: { $sum: '$sellerEarning' },
            sales: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),
    ]);

    if (!user) return res.status(404).json({ success: false, message: 'Seller not found' });

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const chartData = monthlyAggregation.map((e) => ({
      month: monthNames[e._id.month - 1],
      earnings: e.earnings,
      sales: e.sales,
    }));

    res.json({
      success: true,
      stats: {
        totalEarnings: user.totalEarnings || 0,
        walletBalance: user.walletBalance || 0,
        totalSales: user.totalSales || 0,
        totalMaterials: notes.length,
        pendingWithdrawals: pendingAgg[0]?.total || 0,
        sellerStatus: user.sellerStatus,
        upiId: user.sellerProfile?.upiId || '',
      },
      user,
      notes,
      orders,
      withdrawals,
      chartData,
    });
  } catch (err) {
    console.error('Seller dashboard error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to fetch seller dashboard data' });
  }
};

// ── 3. Seller Orders ────────────────────────────────────────────────────────
exports.getSellerOrders = async (req, res) => {
  try {
    const orders = await Order.find({ seller: req.user._id })
      .populate('buyer', 'name avatar email')
      .populate('note', 'title price previewImage course branch')
      .sort({ createdAt: -1 })
      .lean();
    res.json({ success: true, orders });
  } catch (err) {
    console.error('Get seller orders error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load seller orders' });
  }
};

// ── 4. Seller Withdrawals ───────────────────────────────────────────────────
exports.getSellerWithdrawals = async (req, res) => {
  try {
    const withdrawals = await Withdrawal.find({ user: req.user._id }).sort({ createdAt: -1 }).lean();
    res.json({ success: true, withdrawals });
  } catch (err) {
    console.error('Get seller withdrawals error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to load withdrawals' });
  }
};

// ── 5. Request Payout / Withdrawal ──────────────────────────────────────────
exports.requestPayout = async (req, res) => {
  try {
    const userId = req.user._id;
    const withdrawAmount = Number(req.body.amount);
    if (!Number.isFinite(withdrawAmount) || withdrawAmount < 50) {
      return res.status(400).json({ success: false, message: 'Minimum withdrawal amount is ₹50' });
    }

    const user = await User.findById(userId).select('name +sellerProfile.upiId');
    if (!user) return res.status(404).json({ success: false, message: 'User not found' });

    const finalUpiId = (req.body.upiId || user.sellerProfile?.upiId || '').trim();
    if (!finalUpiId || !UPI_REGEX.test(finalUpiId)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid UPI ID for payout' });
    }

    // Atomic deduction
    const updatedUser = await User.findOneAndUpdate(
      { _id: userId, walletBalance: { $gte: withdrawAmount } },
      {
        $inc: { walletBalance: -withdrawAmount },
        $push: {
          transactions: {
            type: 'debit',
            amount: withdrawAmount,
            description: `Payout request to UPI: ${finalUpiId}`,
            date: new Date(),
          },
        },
      },
      { new: true }
    );

    if (!updatedUser) {
      return res.status(400).json({ success: false, message: 'Insufficient wallet balance' });
    }

    let withdrawal;
    try {
      withdrawal = await Withdrawal.create({
        user: userId,
        userName: user.name,
        amount: withdrawAmount,
        upiId: finalUpiId,
        status: 'pending',
      });
    } catch (wdErr) {
      // Compensating refund if DB insert fails
      await User.findByIdAndUpdate(userId, { $inc: { walletBalance: withdrawAmount } }).catch(() => {});
      throw wdErr;
    }

    res.json({
      success: true,
      message: `Payout request for ₹${withdrawAmount} submitted successfully. It will be credited to ${finalUpiId} within 24-48 hours.`,
      walletBalance: updatedUser.walletBalance, // Fixed: return updated balance (not stale user.walletBalance)
      withdrawal,
    });
  } catch (err) {
    console.error('Request payout error:', err.message);
    res.status(500).json({ success: false, message: 'Failed to submit payout request' });
  }
};
