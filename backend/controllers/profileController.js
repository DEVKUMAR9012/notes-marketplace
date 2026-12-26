const mongoose = require('mongoose');
const User = require('../models/User');
const Note = require('../models/Note');
const Report = require('../models/Report');
const sendEmail = require('../utils/sendEmail');
const templates = require('../utils/emailTemplates');
const { isValidObjectId } = require('../utils/validators');
const { invalidateUser } = require('../utils/fastCache');

const ALLOWED_SOCIAL_KEYS = ['whatsapp', 'telegram', 'email', 'instagram', 'github', 'linkedin'];

// ── Get My Profile ─────────────────────────────────────────────────────────────
exports.getProfile = async (req, res) => {
  try {
    const userObjId = new mongoose.Types.ObjectId(req.user._id);
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);

    // Run all 3 queries in parallel (1 Atlas RTT instead of 2 sequential RTTs) with .lean()
    const [user, uploadedNotes, earningsChart] = await Promise.all([
      User.findById(req.user._id)
        .select('-password -otpCode -otpExpire')
        .populate('purchasedNotes', 'title subject price pdfUrl createdAt')
        .populate('cart', 'title subject price pdfUrl uploadedBy')
        .populate('wishlist', 'title subject price pdfUrl')
        .lean(),
      Note.find({ uploadedBy: req.user._id })
        .select('title subject price downloads totalEarnings rating reviews createdAt pdfUrl')
        .lean(),
      Note.aggregate([
        { $match: { uploadedBy: userObjId, createdAt: { $gte: sixMonthsAgo } } },
        {
          $group: {
            _id: { month: { $month: '$createdAt' }, year: { $year: '$createdAt' } },
            earnings: { $sum: '$totalEarnings' },
            sales: { $sum: '$downloads' },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),
    ]);

    if (!user) return res.status(404).json({ message: 'User not found' });

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const chartData = earningsChart.map((e) => ({
      name: monthNames[e._id.month - 1],
      month: monthNames[e._id.month - 1],
      earnings: e.earnings,
      sales: e.sales,
    }));

    res.json({
      user: {
        ...user,
        uploadedNotes,
        chartData,
      },
    });
  } catch (err) {
    console.error('Get profile error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Get Public Profile (strict allow-list — never leaks email/IP/location/UPI) ─
exports.getPublicProfile = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }

    const [user, uploadedNotes] = await Promise.all([
      User.findById(req.params.id)
        .select('name avatar profileImage headerImage college bio expertise stream socialLinks role sellerStatus sellerProfile.course sellerProfile.branch sellerProfile.year stars followers following totalSales createdAt isVerified isOnline')
        .lean(),
      Note.find({ uploadedBy: req.params.id, status: 'approved' })
        .select('title subject course branch category price downloads totalEarnings rating reviews createdAt pdfUrl previewImage')
        .lean(),
    ]);

    if (!user) return res.status(404).json({ message: 'User not found' });

    res.json({
      user: {
        ...user,
        uploadedNotes,
      },
    });
  } catch (err) {
    console.error('Get public profile error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Update Profile ─────────────────────────────────────────────────────────────
exports.updateProfile = async (req, res) => {
  try {
    const { name, college, bio, phoneNumber, socialLinks, expertise, stream, headerImage } = req.body;
    const updateData = {};

    if (name !== undefined) {
      const cleanName = String(name).trim();
      if (cleanName.length < 2 || cleanName.length > 50) {
        return res.status(400).json({ message: 'Name must be 2-50 characters' });
      }
      updateData.name = cleanName;
    }

    if (college !== undefined) updateData.college = String(college).trim();
    if (bio !== undefined) updateData.bio = String(bio).trim();
    if (phoneNumber !== undefined) updateData.phoneNumber = String(phoneNumber).trim();
    if (expertise !== undefined) updateData.expertise = String(expertise).trim();
    if (stream !== undefined) updateData.stream = String(stream).trim();
    if (headerImage !== undefined) {
      const h = String(headerImage).trim();
      if (!h || /^https?:\/\//i.test(h)) {
        updateData.headerImage = h;
      }
    }
    if (socialLinks !== undefined) {
      try {
        const parsed = typeof socialLinks === 'string' ? JSON.parse(socialLinks) : socialLinks;
        if (parsed && typeof parsed === 'object') {
          const cleanLinks = {};
          for (const key of ALLOWED_SOCIAL_KEYS) {
            if (typeof parsed[key] === 'string') cleanLinks[key] = parsed[key].trim();
          }
          updateData.socialLinks = cleanLinks;
        }
      } catch (e) {
        console.error('Error parsing socialLinks:', e.message);
      }
    }

    if (req.cloudinaryUrl) {
      updateData.profileImage = req.cloudinaryUrl;
    }

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      updateData,
      { new: true, runValidators: true }
    ).select('-password');

    if (!updatedUser) return res.status(404).json({ message: 'User not found' });

    invalidateUser(req.user._id);
    res.json({ user: updatedUser });
  } catch (err) {
    console.error('Update profile error:', err.message);
    res.status(500).json({ message: 'Update failed' });
  }
};

// ── Get Wallet ─────────────────────────────────────────────────────────────────
exports.getWallet = async (req, res) => {
  try {
    const user = await User.findById(req.user._id)
      .select('walletBalance transactions totalEarnings totalSales')
      .lean();

    if (!user) return res.status(404).json({ message: 'User not found' });

    const transactions = (user.transactions || [])
      .sort((a, b) => new Date(b.date) - new Date(a.date))
      .slice(0, 50);

    res.json({
      balance: user.walletBalance || 0,
      totalEarnings: user.totalEarnings || 0,
      totalSales: user.totalSales || 0,
      transactions,
    });
  } catch (err) {
    console.error('Get wallet error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Cart & Wishlist (atomic updates — no race condition, returns populated cart)
exports.toggleCartItem = async (req, res) => {
  try {
    const { noteId } = req.body;
    if (!isValidObjectId(noteId)) return res.status(400).json({ message: 'Invalid noteId' });

    const noteExists = await Note.exists({ _id: noteId });
    if (!noteExists) return res.status(404).json({ message: 'Note not found' });

    const user = await User.findById(req.user._id).select('cart');
    const inCart = user.cart.some((id) => id.toString() === String(noteId));

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      inCart ? { $pull: { cart: noteId } } : { $addToSet: { cart: noteId } },
      { new: true }
    )
      .select('cart')
      .populate('cart', 'title subject price pdfUrl uploadedBy');

    res.json({
      message: inCart ? 'Removed from cart' : 'Added to cart',
      cart: updated.cart,
    });
  } catch (err) {
    console.error('Toggle cart error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.toggleWishlistItem = async (req, res) => {
  try {
    const { noteId } = req.body;
    if (!isValidObjectId(noteId)) return res.status(400).json({ message: 'Invalid noteId' });

    const noteExists = await Note.exists({ _id: noteId });
    if (!noteExists) return res.status(404).json({ message: 'Note not found' });

    const user = await User.findById(req.user._id).select('wishlist');
    const inWishlist = user.wishlist.some((id) => id.toString() === String(noteId));

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      inWishlist ? { $pull: { wishlist: noteId } } : { $addToSet: { wishlist: noteId } },
      { new: true }
    ).select('wishlist');

    res.json({
      message: inWishlist ? 'Removed from wishlist' : 'Added to wishlist',
      wishlist: updated.wishlist,
    });
  } catch (err) {
    console.error('Toggle wishlist error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Follow System (atomic $addToSet/$pull — fixes splice(-1, 1) bug) ──────────
exports.toggleFollow = async (req, res) => {
  try {
    const { targetUserId } = req.body;
    if (!isValidObjectId(targetUserId)) {
      return res.status(400).json({ message: 'Invalid user ID' });
    }
    if (String(targetUserId) === String(req.user._id)) {
      return res.status(400).json({ message: 'You cannot follow yourself' });
    }

    const [me, target] = await Promise.all([
      User.findById(req.user._id).select('name following'),
      User.findById(targetUserId).select('name email emailSubscribed'),
    ]);
    if (!target) return res.status(404).json({ message: 'User not found' });

    const alreadyFollowing = me.following.some((id) => id.toString() === String(targetUserId));

    const [updatedMe] = await Promise.all([
      User.findByIdAndUpdate(
        req.user._id,
        alreadyFollowing
          ? { $pull: { following: targetUserId } }
          : { $addToSet: { following: targetUserId } },
        { new: true }
      ).select('following'),
      User.findByIdAndUpdate(
        targetUserId,
        alreadyFollowing
          ? { $pull: { followers: req.user._id } }
          : { $addToSet: { followers: req.user._id } }
      ),
    ]);

    if (!alreadyFollowing && target.email && target.emailSubscribed !== false) {
      sendEmail({
        email: target.email,
        subject: `👥 ${me.name} started following you on Notes Marketplace!`,
        html: templates.newFollowerEmail(target.name, target._id.toString(), me.name),
        type: 'follower',
      }).catch(() => {});
    }

    res.json({
      message: alreadyFollowing ? 'Unfollowed' : 'Followed',
      following: updatedMe.following,
    });
  } catch (err) {
    console.error('Toggle follow error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};

// ── Report User ─────────────────────────────────────────────────────────────
exports.reportUser = async (req, res) => {
  try {
    const { id } = req.params;
    const reason = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';

    if (!isValidObjectId(id)) return res.status(400).json({ message: 'Invalid user ID' });
    if (!reason) return res.status(400).json({ message: 'Reason is required' });
    if (String(id) === String(req.user._id)) {
      return res.status(400).json({ message: 'You cannot report yourself' });
    }

    const exists = await User.exists({ _id: id });
    if (!exists) return res.status(404).json({ message: 'User not found' });

    await Report.create({ reportedUser: id, reportedBy: req.user._id, reason });
    res.json({ message: 'User reported successfully' });
  } catch (err) {
    console.error('Report user error:', err.message);
    res.status(500).json({ message: 'Server error' });
  }
};
