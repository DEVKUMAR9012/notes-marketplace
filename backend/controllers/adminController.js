const User = require('../models/User');
const Note = require('../models/Note');
const Bundle = require('../models/Bundle');
const Transaction = require('../models/Transaction');
const Withdrawal = require('../models/Withdrawal');
const Chat = require('../models/Chat');
const Message = require('../models/Message');
const Report = require('../models/Report');
const Contact = require('../models/Contact');
const Setting = require('../models/Setting');
const AuditLog = require('../models/AuditLog');
const Review = require('../models/Review');
const Question = require('../models/Question');
const sendEmail = require('../utils/sendEmail');
const { escapeRegex, isValidObjectId, clampInt } = require('../utils/validators');
const { invalidateUser, invalidateNotesCache, publicCache } = require('../utils/fastCache');

const VALID_ROLES = new Set(['guest', 'user', 'seller', 'admin']);
const VALID_REPORT_STATUSES = new Set(['open', 'resolved', 'dismissed', 'action_taken']);

const logAction = async (adminId, adminName, action, targetType, targetId, details) => {
  try {
    await AuditLog.create({ admin: adminId, adminName, action, targetType, targetId, details });
  } catch (err) {
    console.error('Audit Log Error:', err.message);
  }
};

// ─── Dashboard Overview ───────────────────────────────────────────────────────
exports.getDashboardStats = async (req, res) => {
  try {
    const [
      totalUsers,
      totalNotes,
      totalBundles,
      pendingNotesCount,
      openReportsCount,
      salesAgg,
      settings,
      recentUsers,
      recentNotes,
      existingTransactions,
    ] = await Promise.all([
      User.countDocuments(),
      Note.countDocuments(),
      Bundle.countDocuments(),
      Note.countDocuments({ status: 'pending' }),
      Report.countDocuments({ status: 'open' }),
      // O(1) memory aggregation instead of loading all Note documents
      Note.aggregate([{ $group: { _id: null, grossSales: { $sum: { $ifNull: ['$totalEarnings', 0] } } } }]),
      Setting.findOne().lean(),
      User.find().sort({ createdAt: -1 }).limit(10).select('name email avatar profileImage createdAt role isBlocked').lean(),
      Note.find().sort({ createdAt: -1 }).limit(10).select('title price createdAt uploadedBy').populate('uploadedBy', 'name').lean(),
      Transaction.find().sort({ date: -1 }).limit(10).lean(),
    ]);

    const grossSales = salesAgg[0]?.grossSales || 0;
    const platformFeePercent = settings ? settings.platformFee : 10;
    const platformRevenue = Math.round(grossSales * (platformFeePercent / 100));

    let recentTransactions = existingTransactions;
    if (recentTransactions.length === 0) {
      recentTransactions = await User.aggregate([
        { $unwind: '$transactions' },
        { $sort: { 'transactions.date': -1 } },
        { $limit: 10 },
        {
          $project: {
            userName: '$name',
            description: '$transactions.description',
            type: '$transactions.type',
            amount: '$transactions.amount',
            date: '$transactions.date',
          },
        },
      ]);
    }

    res.json({
      success: true,
      pendingNotesCount,
      openReportsCount,
      metrics: { totalUsers, totalNotes, totalBundles, grossSales, platformRevenue },
      recentActivity: { users: recentUsers, transactions: recentTransactions, notes: recentNotes },
    });
  } catch (error) {
    console.error('Admin Stats Error:', error.message);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// ─── User Management ─────────────────────────────────────────────────────────
exports.getUsers = async (req, res) => {
  try {
    const { search = '', role = '', status = '' } = req.query;
    const page = clampInt(req.query.page, 1, 1, 10000);
    const limit = clampInt(req.query.limit, 15, 1, 100);
    const query = {};

    if (search && typeof search === 'string' && search.trim()) {
      const safe = escapeRegex(search.trim());
      query.$or = [
        { name: { $regex: safe, $options: 'i' } },
        { email: { $regex: safe, $options: 'i' } },
      ];
    }
    if (role && VALID_ROLES.has(role)) query.role = role;
    if (status === 'blocked') query.isBlocked = true;
    else if (status === 'active') query.isBlocked = false;

    const [total, users] = await Promise.all([
      User.countDocuments(query),
      User.find(query)
        .select('-password')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);

    res.json({
      success: true,
      users,
      page,
      pages: Math.ceil(total / limit),
      pagination: { page, pages: Math.ceil(total / limit), total },
    });
  } catch {
    res.status(500).json({ success: false, message: 'Failed to fetch users' });
  }
};

exports.getUserPurchases = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID' });
    const user = await User.findById(req.params.id)
      .select('purchasedNotes')
      .populate({ path: 'purchasedNotes', select: 'title price createdAt' })
      .lean();
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json(user.purchasedNotes || []);
  } catch {
    res.status(500).json({ message: 'Error fetching purchases' });
  }
};

exports.blockUser = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID' });
    if (typeof req.body.blocked !== 'boolean') {
      return res.status(400).json({ message: 'blocked must be a boolean' });
    }
    if (String(req.params.id) === String(req.user._id)) {
      return res.status(400).json({ message: 'You cannot block yourself' });
    }

    const existing = await User.findById(req.params.id).select('role email');
    if (!existing) return res.status(404).json({ message: 'User not found' });
    if (existing.role === 'admin' && req.body.blocked) {
      return res.status(403).json({ message: 'Cannot block an admin user' });
    }

    await User.findByIdAndUpdate(req.params.id, { isBlocked: req.body.blocked });
    invalidateUser(req.params.id);
    await logAction(
      req.user._id, req.user.name,
      req.body.blocked ? 'BLOCK_USER' : 'UNBLOCK_USER',
      'User', existing._id, { email: existing.email }
    );
    res.json({ success: true, message: `User ${req.body.blocked ? 'blocked' : 'unblocked'}` });
  } catch {
    res.status(500).json({ message: 'Action failed' });
  }
};

exports.changeUserRole = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID' });
    const { role } = req.body;
    if (!VALID_ROLES.has(role)) return res.status(400).json({ message: 'Invalid role' });

    const existing = await User.findById(req.params.id).select('role');
    if (!existing) return res.status(404).json({ message: 'User not found' });
    const oldRole = existing.role;

    existing.role = role;
    await existing.save({ validateBeforeSave: false });
    invalidateUser(req.params.id);
    if (oldRole === 'admin' || role === 'admin') publicCache.invalidateNamespace('chat-meta');

    await logAction(req.user._id, req.user.name, 'CHANGE_ROLE', 'User', existing._id, { oldRole, newRole: role });
    res.json({ success: true, message: 'Role updated' });
  } catch {
    res.status(500).json({ message: 'Role update failed' });
  }
};

exports.deleteUser = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID' });
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    if (user.role === 'admin') return res.status(403).json({ message: 'Cannot delete admin' });

    await logAction(req.user._id, req.user.name, 'DELETE_USER', 'User', user._id, { name: user.name, email: user.email });
    await user.deleteOne();
    invalidateUser(req.params.id);
    if (user.role === 'admin') publicCache.invalidateNamespace('chat-meta');
    res.json({ success: true, message: 'User deleted' });
  } catch {
    res.status(500).json({ message: 'Delete failed' });
  }
};

exports.forcePasswordReset = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid user ID' });
    const user = await User.findById(req.params.id);
    if (!user) return res.status(404).json({ message: 'User not found' });
    if (!user.email) return res.status(400).json({ message: 'User does not have an email address' });

    const resetOtp = user.generateAuthOTP();
    await user.save({ validateBeforeSave: false });

    await sendEmail({
      email: user.email,
      subject: 'Password Reset Request',
      message: `An administrator requested a password reset for your account. Use code ${resetOtp} on the Login -> Forgot Password page (expires in 10 minutes).`,
      type: 'transactional',
    });

    res.json({ success: true, message: 'Reset email triggered' });
  } catch {
    res.status(500).json({ message: 'Failed to send reset email' });
  }
};

// ─── Content Moderation ───────────────────────────────────────────────────────
exports.getNotes = async (req, res) => {
  try {
    const { status = 'all', search = '' } = req.query;
    const limit = clampInt(req.query.limit, 100, 1, 200);
    const query = {};
    if (status !== 'all' && ['pending', 'approved', 'rejected'].includes(status)) {
      query.status = status;
    }
    if (search && typeof search === 'string' && search.trim()) {
      query.title = { $regex: escapeRegex(search.trim()), $options: 'i' };
    }

    const notes = await Note.find(query)
      .populate('uploadedBy', 'name email')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    res.json({ success: true, notes });
  } catch {
    res.status(500).json({ message: 'Failed to fetch notes' });
  }
};

exports.moderateNote = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid note ID' });
    const { action } = req.body;
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ message: 'action must be approve or reject' });
    }
    const status = action === 'approve' ? 'approved' : 'rejected';
    const note = await Note.findByIdAndUpdate(req.params.id, { status }, { new: true });
    if (!note) return res.status(404).json({ message: 'Note not found' });
    invalidateNotesCache();

    await logAction(req.user._id, req.user.name, `MODERATE_NOTE_${action.toUpperCase()}`, 'Note', note._id, { title: note.title });
    res.json({ success: true, message: `Note ${status}` });
  } catch {
    res.status(500).json({ message: 'Action failed' });
  }
};

exports.deleteNote = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid note ID' });
    const note = await Note.findById(req.params.id);
    if (!note) return res.status(404).json({ message: 'Note not found' });

    await logAction(req.user._id, req.user.name, 'DELETE_NOTE', 'Note', note._id, { title: note.title });
    await Promise.all([
      note.deleteOne(),
      Review.deleteMany({ note: note._id }),
      Question.deleteMany({ note: note._id }),
    ]);
    invalidateNotesCache();
    res.json({ success: true, message: 'Note deleted' });
  } catch {
    res.status(500).json({ message: 'Delete failed' });
  }
};

// ─── Live Chats ───────────────────────────────────────────────────────────────
exports.getChats = async (req, res) => {
  try {
    const limit = clampInt(req.query.limit, 100, 1, 200);
    const chats = await Chat.find()
      .populate('participants', 'name avatar')
      .sort({ updatedAt: -1 })
      .limit(limit)
      .lean();
    res.json(chats);
  } catch {
    res.status(500).json({ message: 'Failed to fetch chats' });
  }
};

exports.getChatMessages = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid chat ID' });
    const messages = await Message.find({ chat: req.params.id })
      .populate('sender', 'name avatar')
      .sort({ createdAt: 1 })
      .limit(500)
      .lean();
    res.json(messages);
  } catch {
    res.status(500).json({ message: 'Failed to fetch messages' });
  }
};

exports.deleteChat = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid chat ID' });
    await Promise.all([
      Chat.findByIdAndDelete(req.params.id),
      Message.deleteMany({ chat: req.params.id }),
    ]);
    res.json({ success: true, message: 'Chat deleted' });
  } catch {
    res.status(500).json({ message: 'Delete failed' });
  }
};

// ─── Financials ───────────────────────────────────────────────────────────────
exports.getTransactions = async (req, res) => {
  try {
    const limit = clampInt(req.query.limit, 200, 1, 500);
    const txs = await Transaction.find().sort({ date: -1 }).limit(limit).lean();
    res.json(txs);
  } catch {
    res.status(500).json({ message: 'Failed to fetch transactions' });
  }
};

exports.getWithdrawals = async (req, res) => {
  try {
    const limit = clampInt(req.query.limit, 200, 1, 500);
    const wds = await Withdrawal.find().sort({ createdAt: -1 }).limit(limit).lean();
    res.json(wds);
  } catch {
    res.status(500).json({ message: 'Failed to fetch withdrawals' });
  }
};

exports.moderateWithdrawal = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid withdrawal ID' });
    const { action, rejectionReason } = req.body;
    if (action !== 'approve' && action !== 'reject') {
      return res.status(400).json({ message: 'action must be approve or reject' });
    }
    const status = action === 'approve' ? 'approved' : 'rejected';

    // Atomic transition from pending -> approved/rejected prevents double-refund / double-payout
    const wd = await Withdrawal.findOneAndUpdate(
      { _id: req.params.id, status: 'pending' },
      {
        $set: {
          status,
          processedAt: new Date(),
          ...(action === 'reject' && rejectionReason ? { rejectionReason: String(rejectionReason).trim() } : {}),
        },
      },
      { new: true }
    );

    if (!wd) {
      return res.status(409).json({ message: 'Withdrawal not found or already processed' });
    }

    // Refund wallet balance on rejection so user money is NEVER lost
    if (action === 'reject') {
      await User.findByIdAndUpdate(wd.user, {
        $inc: { walletBalance: wd.amount },
        $push: {
          transactions: {
            type: 'credit',
            amount: wd.amount,
            description: `Refund: Withdrawal request rejected`,
            date: new Date(),
          },
        },
      });
      await Transaction.create({
        user: wd.user,
        userName: wd.userName || '',
        amount: wd.amount,
        type: 'credit',
        description: 'Refund: Withdrawal request rejected',
        status: 'completed',
      }).catch(() => {});
    } else {
      await Transaction.create({
        user: wd.user,
        userName: wd.userName || '',
        amount: wd.amount,
        type: 'debit',
        description: `Payout approved to UPI: ${wd.upiId || 'N/A'}`,
        status: 'completed',
      }).catch(() => {});
    }

    await logAction(req.user._id, req.user.name, `WITHDRAWAL_${action.toUpperCase()}`, 'Withdrawal', wd._id, {
      amount: wd.amount,
      userId: wd.user,
    });
    res.json({ success: true, message: `Withdrawal ${status}` });
  } catch (err) {
    console.error('Moderate withdrawal error:', err.message);
    res.status(500).json({ message: 'Action failed' });
  }
};

// ─── Support & Reports ────────────────────────────────────────────────────────
exports.getReports = async (req, res) => {
  try {
    const limit = clampInt(req.query.limit, 200, 1, 500);
    const reports = await Report.find()
      .populate('reportedBy reportedUser', 'name email')
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    res.json(reports);
  } catch {
    res.status(500).json({ message: 'Failed to fetch reports' });
  }
};

exports.moderateReport = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid report ID' });
    const { status } = req.body;
    if (!VALID_REPORT_STATUSES.has(status)) return res.status(400).json({ message: 'Invalid report status' });
    const updated = await Report.findByIdAndUpdate(req.params.id, { status }, { new: true });
    if (!updated) return res.status(404).json({ message: 'Report not found' });
    res.json({ success: true, message: 'Report updated' });
  } catch {
    res.status(500).json({ message: 'Update failed' });
  }
};

exports.getContacts = async (req, res) => {
  try {
    const limit = clampInt(req.query.limit, 200, 1, 500);
    const contacts = await Contact.find().sort({ createdAt: -1 }).limit(limit).lean();
    res.json(contacts);
  } catch {
    res.status(500).json({ message: 'Failed to fetch contacts' });
  }
};

exports.replyToContact = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid contact ID' });
    const message = typeof req.body.message === 'string' ? req.body.message.trim() : '';
    if (!message) return res.status(400).json({ message: 'Reply message is required' });

    const contact = await Contact.findById(req.params.id);
    if (!contact) return res.status(404).json({ message: 'Contact not found' });

    await sendEmail({
      email: contact.email,
      subject: `RE: ${contact.subject}`,
      message,
      type: 'support',
    });

    contact.replied = true;
    contact.replyMessage = message;
    contact.repliedAt = new Date();
    await contact.save();

    res.json({ success: true, message: 'Reply sent via email' });
  } catch {
    res.status(500).json({ message: 'Reply failed' });
  }
};

// ─── Platform Settings (allow-listed fields) ─────────────────────────────────
exports.getSettings = async (req, res) => {
  try {
    let settings = await Setting.findOne();
    if (!settings) settings = await Setting.create({});
    res.json(settings);
  } catch {
    res.status(500).json({ message: 'Failed to fetch settings' });
  }
};

exports.updateSettings = async (req, res) => {
  try {
    const update = {};
    if (req.body.platformFee !== undefined) {
      const fee = Number(req.body.platformFee);
      if (!Number.isFinite(fee) || fee < 0 || fee > 100) {
        return res.status(400).json({ message: 'platformFee must be between 0 and 100' });
      }
      update.platformFee = fee;
    }
    if (typeof req.body.maintenanceMode === 'boolean') update.maintenanceMode = req.body.maintenanceMode;
    if (typeof req.body.allowRegistrations === 'boolean') update.allowRegistrations = req.body.allowRegistrations;
    if (typeof req.body.announcementBanner === 'string') update.announcementBanner = req.body.announcementBanner.trim();
    if (req.body.minWithdrawalAmount !== undefined) {
      const minW = Number(req.body.minWithdrawalAmount);
      if (!Number.isFinite(minW) || minW < 0) {
        return res.status(400).json({ message: 'minWithdrawalAmount must be non-negative' });
      }
      update.minWithdrawalAmount = minW;
    }
    if (req.body.maxFileSize !== undefined) {
      const maxS = Number(req.body.maxFileSize);
      if (!Number.isFinite(maxS) || maxS < 1 || maxS > 100) {
        return res.status(400).json({ message: 'maxFileSize must be between 1 and 100' });
      }
      update.maxFileSize = maxS;
    }

    const settings = await Setting.findOneAndUpdate({}, { $set: update }, { new: true, upsert: true });
    await logAction(req.user._id, req.user.name, 'UPDATE_SETTINGS', 'Setting', settings._id, update);
    res.json({ success: true, settings });
  } catch {
    res.status(500).json({ message: 'Update failed' });
  }
};
