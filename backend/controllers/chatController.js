const Chat = require('../models/Chat');
const Message = require('../models/Message');
const User = require('../models/User');
const path = require('path');
const { escapeRegex, isValidObjectId, clampInt } = require('../utils/validators');
const { publicCache } = require('../utils/fastCache');

// Public-safe participant projection (NEVER exposes lastLoginMetadata / IP / location)
const PARTICIPANT_FIELDS = 'name avatar profileImage isOnline lastSeen totalSales role';

const getAttachmentLabel = (fileType, fileName = '') => {
  if (fileType === 'audio') return '🎙️ Voice Note';
  if (fileType === 'image') return '🖼️ Image';
  if (fileType === 'pdf') return '📄 PDF';
  const ext = path.extname(fileName).replace('.', '').toUpperCase();
  return ext ? `📄 ${ext} Document` : '📄 Document';
};

// ─── GET /api/chat ────────────────────────────────────────────────────────────
exports.getConversations = async (req, res) => {
  try {
    // Run chat fetch and cached admin lookup in parallel (saves 1 Atlas RTT every load)
    const [chats, { value: admin }] = await Promise.all([
      Chat.find({ participants: req.user._id })
        .populate('participants', PARTICIPANT_FIELDS)
        .sort({ 'lastMessage.sentAt': -1 })
        .lean(),
      publicCache.getOrLoad(
        'chat-meta',
        'admin-user',
        () => User.findOne({ role: 'admin' }).select(PARTICIPANT_FIELDS).lean(),
        { ttlMs: 120_000, swrMs: 300_000 }
      ),
    ]);

    if (admin && String(req.user._id) !== String(admin._id)) {
      const hasAdminChat = chats.some(
        (c) => !c.isGroupChat && c.participants.some((p) => String(p._id) === String(admin._id))
      );

      if (!hasAdminChat) {
        // Double-check DB right before create to avoid duplicate admin chats on concurrent requests
        let newChat = await Chat.findOne({
          isGroupChat: false,
          participants: { $all: [req.user._id, admin._id], $size: 2 },
        })
          .populate('participants', PARTICIPANT_FIELDS)
          .lean();

        if (!newChat) {
          const created = await Chat.create({
            participants: [req.user._id, admin._id],
            unreadCounts: { [String(req.user._id)]: 0, [String(admin._id)]: 0 },
          });
          const greetingMsg = await Message.create({
            chat: created._id,
            sender: admin._id,
            text: 'Hi! Welcome to Notes Marketplace. How can I help you today?',
          });
          created.lastMessage = {
            text: greetingMsg.text,
            senderId: admin._id,
            sentAt: greetingMsg.createdAt,
            type: 'text',
          };
          await created.save();
          newChat = await Chat.findById(created._id).populate('participants', PARTICIPANT_FIELDS).lean();
        }
        chats.unshift(newChat);
      }
    }

    res.json({ success: true, chats });
  } catch (e) {
    console.error('getConversations error:', e.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── GET /api/chat/:chatId ───────────────────────────────────────────────────
exports.getConversationById = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const chat = await Chat.findOne({ _id: chatId, participants: req.user._id })
      .populate('participants', PARTICIPANT_FIELDS)
      .lean();
    if (!chat) return res.status(404).json({ success: false, message: 'Conversation not found' });

    res.json({ success: true, chat });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── POST /api/chat ───────────────────────────────────────────────────────────
exports.getOrCreateConversation = async (req, res) => {
  try {
    const { recipientId } = req.body;
    const myId = req.user._id;
    if (!recipientId || !isValidObjectId(recipientId)) {
      return res.status(400).json({ success: false, message: 'Valid recipientId required' });
    }
    if (String(myId) === String(recipientId)) {
      return res.status(400).json({ success: false, message: 'Cannot chat with yourself' });
    }

    const recipientExists = await User.exists({ _id: recipientId });
    if (!recipientExists) return res.status(404).json({ success: false, message: 'Recipient not found' });

    let chat = await Chat.findOne({ isGroupChat: false, participants: { $all: [myId, recipientId], $size: 2 } })
      .populate('participants', PARTICIPANT_FIELDS);

    if (!chat) {
      chat = await Chat.create({
        participants: [myId, recipientId],
        unreadCounts: { [String(myId)]: 0, [String(recipientId)]: 0 },
      });
      chat = await chat.populate('participants', PARTICIPANT_FIELDS);
    }
    res.json({ success: true, chat });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── POST /api/chat/group ────────────────────────────────────────────────────
exports.createGroupChat = async (req, res) => {
  try {
    const { userIds, chatName } = req.body;
    const myId = req.user._id;

    if (!Array.isArray(userIds) || userIds.length < 1) {
      return res.status(400).json({ success: false, message: 'Group participants required' });
    }
    if (!chatName || typeof chatName !== 'string' || !chatName.trim()) {
      return res.status(400).json({ success: false, message: 'Group name required' });
    }

    const validIds = [...new Set(userIds.map(String).filter(isValidObjectId))].slice(0, 50);
    if (!validIds.length) return res.status(400).json({ success: false, message: 'No valid userIds provided' });

    const existingUsers = await User.find({ _id: { $in: validIds } }).select('_id').lean();
    const participants = [...new Set([...existingUsers.map((u) => String(u._id)), String(myId)])];
    if (participants.length < 2) {
      return res.status(400).json({ success: false, message: 'At least one other valid participant is required' });
    }

    const unreadCounts = {};
    participants.forEach((p) => { unreadCounts[p] = 0; });

    let chat = await Chat.create({
      isGroupChat: true,
      chatName: chatName.trim().slice(0, 80),
      groupAdmin: myId,
      participants,
      unreadCounts,
    });

    chat = await chat.populate('participants', PARTICIPANT_FIELDS);
    res.status(201).json({ success: true, chat });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── GET /api/chat/:chatId/messages ──────────────────────────────────────────
exports.getMessages = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const page = clampInt(req.query.page, 1, 1, 10000);
    const limit = clampInt(req.query.limit, 50, 1, 100);

    // Parallelize auth check and message query (1 Atlas RTT instead of 2 sequential RTTs)
    const [chat, messages] = await Promise.all([
      Chat.exists({ _id: chatId, participants: req.user._id }),
      Message.find({ chat: chatId })
        .populate('sender', 'name avatar profileImage')
        .populate({
          path: 'replyTo',
          select: 'text sender fileUrl fileType isDeleted',
          populate: { path: 'sender', select: 'name' },
        })
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);
    if (!chat) return res.status(403).json({ success: false, message: 'Access denied' });

    res.json({ success: true, messages: messages.reverse() });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── PUT /api/chat/:chatId/read ───────────────────────────────────────────────
exports.markAsRead = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const myId = String(req.user._id);
    const chat = await Chat.findOne({ _id: chatId, participants: req.user._id });
    if (!chat) return res.status(403).json({ success: false, message: 'Access denied' });

    await Message.updateMany(
      { chat: chatId, sender: { $ne: req.user._id }, readBy: { $ne: req.user._id } },
      { $addToSet: { readBy: req.user._id } }
    );
    chat.unreadCounts.set(myId, 0);
    await chat.save();
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── GET /api/chat/users/search?q= ───────────────────────────────────────────
exports.searchUsers = async (req, res) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 2) return res.status(400).json({ success: false, message: 'Query too short' });

    const users = await User.find({
      _id: { $ne: req.user._id },
      name: { $regex: escapeRegex(q), $options: 'i' },
    })
      .select('name avatar profileImage college totalSales isOnline lastSeen role')
      .limit(10)
      .lean();

    res.json({ success: true, users });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── GET /api/chat/users/suggestions ─────────────────────────────────────────
exports.getSuggestedUsers = async (req, res) => {
  try {
    const users = await User.find({ _id: { $ne: req.user._id }, isOnline: true })
      .select('name avatar profileImage college totalSales isOnline lastSeen')
      .sort({ lastSeen: -1, totalSales: -1 })
      .limit(10)
      .lean();

    if (users.length < 5) {
      const moreUsers = await User.find({
        _id: { $ne: req.user._id, $nin: users.map((u) => u._id) },
        totalSales: { $gt: 0 },
      })
        .select('name avatar profileImage college totalSales isOnline lastSeen')
        .sort({ totalSales: -1 })
        .limit(10 - users.length)
        .lean();
      users.push(...moreUsers);
    }

    res.json({ success: true, users });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── PUT /api/chat/messages/:msgId ─── Edit message ──────────────────────────
exports.editMessage = async (req, res) => {
  try {
    const { msgId } = req.params;
    if (!isValidObjectId(msgId)) return res.status(400).json({ success: false, message: 'Invalid message ID' });
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
    if (!text) return res.status(400).json({ success: false, message: 'Text required' });

    const msg = await Message.findOne({ _id: msgId, sender: req.user._id, isDeleted: false });
    if (!msg) return res.status(404).json({ success: false, message: 'Message not found' });

    msg.text = text.slice(0, 2000);
    msg.isEdited = true;
    await msg.save();
    await msg.populate('sender', 'name avatar profileImage');

    // Sync lastMessage preview if this was the latest message
    const latest = await Message.findOne({ chat: msg.chat }).sort({ createdAt: -1 }).select('_id').lean();
    if (latest && String(latest._id) === String(msg._id)) {
      await Chat.findByIdAndUpdate(msg.chat, { $set: { 'lastMessage.text': msg.text } });
    }

    const io = req.app.get('io');
    io?.to(String(msg.chat)).emit('message_edited', msg);
    res.json({ success: true, message: msg });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── DELETE /api/chat/messages/:msgId ─── Soft-delete ────────────────────────
exports.deleteMessage = async (req, res) => {
  try {
    const { msgId } = req.params;
    if (!isValidObjectId(msgId)) return res.status(400).json({ success: false, message: 'Invalid message ID' });

    const msg = await Message.findOne({ _id: msgId, sender: req.user._id });
    if (!msg) return res.status(404).json({ success: false, message: 'Message not found' });

    msg.isDeleted = true;
    msg.text = '';
    msg.fileUrl = null;
    msg.fileType = null;
    msg.fileName = null;
    msg.poll = undefined;
    await msg.save();

    const latest = await Message.findOne({ chat: msg.chat }).sort({ createdAt: -1 }).select('_id').lean();
    if (latest && String(latest._id) === String(msg._id)) {
      await Chat.findByIdAndUpdate(msg.chat, { $set: { 'lastMessage.text': 'This message was unsent' } });
    }

    const io = req.app.get('io');
    io?.to(String(msg.chat)).emit('message_deleted', { msgId, chatId: msg.chat });
    res.json({ success: true });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── POST /api/chat/messages/:msgId/react ─── Add / toggle reaction (authorized)
exports.reactToMessage = async (req, res) => {
  try {
    const { msgId } = req.params;
    const { emoji } = req.body;
    if (!isValidObjectId(msgId)) return res.status(400).json({ success: false, message: 'Invalid message ID' });
    if (!emoji || typeof emoji !== 'string' || emoji.length > 16) {
      return res.status(400).json({ success: false, message: 'Valid emoji required' });
    }

    const myId = String(req.user._id);
    const msg = await Message.findById(msgId);
    if (!msg) return res.status(404).json({ success: false, message: 'Not found' });

    const hasAccess = await Chat.exists({ _id: msg.chat, participants: req.user._id });
    if (!hasAccess) return res.status(403).json({ success: false, message: 'Access denied' });

    if (msg.reactions.get(myId) === emoji) msg.reactions.delete(myId);
    else msg.reactions.set(myId, emoji);
    await msg.save();

    const reactionsObj = Object.fromEntries(msg.reactions);
    const io = req.app.get('io');
    io?.to(String(msg.chat)).emit('message_reacted', { msgId, reactions: reactionsObj });
    res.json({ success: true, reactions: reactionsObj });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── GET /api/chat/:chatId/search?q= ─── Search within messages ──────────────
exports.searchMessages = async (req, res) => {
  try {
    const { chatId } = req.params;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });
    if (!q) return res.status(400).json({ success: false, message: 'Query required' });

    const hasAccess = await Chat.exists({ _id: chatId, participants: req.user._id });
    if (!hasAccess) return res.status(403).json({ success: false, message: 'Access denied' });

    const messages = await Message.find({
      chat: chatId,
      isDeleted: false,
      text: { $regex: escapeRegex(q), $options: 'i' },
    })
      .populate('sender', 'name avatar profileImage')
      .limit(30)
      .lean();

    res.json({ success: true, messages });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── POST /api/chat/:chatId/report ────────────────────────────────────────────
exports.reportChat = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const chat = await Chat.findOne({ _id: chatId, participants: req.user._id });
    if (!chat) return res.status(403).json({ success: false, message: 'Access denied' });

    chat.isReported = true;
    chat.reportReason = typeof req.body.reason === 'string' && req.body.reason.trim() ? req.body.reason.trim() : 'No reason given';
    chat.reportedBy = req.user._id;
    await chat.save();

    res.json({ success: true, message: 'Reported successfully' });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── POST /api/chat/:chatId/block ─────────────────────────────────────────────
exports.blockUser = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const chat = await Chat.findOne({ _id: chatId, participants: req.user._id });
    if (!chat) return res.status(403).json({ success: false, message: 'Access denied' });

    chat.blockedBy = req.user._id;
    await chat.save();

    if (!chat.isGroupChat) {
      const otherId = chat.participants.find((p) => String(p) !== String(req.user._id));
      if (otherId) await User.findByIdAndUpdate(req.user._id, { $addToSet: { blockedUsers: otherId } });
    }

    const io = req.app.get('io');
    chat.participants.forEach((participantId) => {
      io?.to(String(participantId)).emit('chat_block_status', {
        chatId,
        blockedBy: String(req.user._id),
        isBlocked: true,
      });
    });

    res.json({ success: true, message: 'User blocked', blockedBy: req.user._id });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── DELETE /api/chat/:chatId/block ─── Unblock (only blocker may unblock) ────
exports.unblockUser = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const chat = await Chat.findOne({ _id: chatId, participants: req.user._id });
    if (!chat) return res.status(403).json({ success: false, message: 'Access denied' });

    if (chat.blockedBy && String(chat.blockedBy) !== String(req.user._id)) {
      return res.status(403).json({ success: false, message: 'Only the user who blocked this chat can unblock it' });
    }

    chat.blockedBy = null;
    await chat.save();

    if (!chat.isGroupChat) {
      const otherId = chat.participants.find((p) => String(p) !== String(req.user._id));
      if (otherId) await User.findByIdAndUpdate(req.user._id, { $pull: { blockedUsers: otherId } });
    }

    const io = req.app.get('io');
    chat.participants.forEach((participantId) => {
      io?.to(String(participantId)).emit('chat_block_status', {
        chatId,
        blockedBy: null,
        isBlocked: false,
      });
    });

    res.json({ success: true, message: 'User unblocked', blockedBy: null });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── PUT /api/chat/:chatId/tags ───────────────────────────────────────────────
exports.updateTags = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const chat = await Chat.findOne({ _id: chatId, participants: req.user._id });
    if (!chat) return res.status(403).json({ success: false, message: 'Access denied' });

    const rawTags = Array.isArray(req.body.tags) ? req.body.tags : [];
    chat.tags = rawTags
      .filter((t) => typeof t === 'string' && t.trim())
      .map((t) => t.trim().slice(0, 30))
      .slice(0, 5);
    await chat.save();
    res.json({ success: true, tags: chat.tags });
  } catch {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ─── POST /api/chat/:chatId/upload ─── File message ──────────────────────────
exports.uploadFile = async (req, res) => {
  try {
    const { chatId } = req.params;
    if (!isValidObjectId(chatId)) return res.status(400).json({ success: false, message: 'Invalid chat ID' });

    const { tempId, caption = '', replyTo = null } = req.body;
    const chat = await Chat.findOne({ _id: chatId, participants: req.user._id });
    if (!chat) return res.status(403).json({ success: false, message: 'Access denied' });
    if (chat.blockedBy) return res.status(403).json({ success: false, message: 'Chat is blocked' });
    if (!req.file) return res.status(400).json({ success: false, message: 'No file uploaded' });

    const mime = (req.file.mimetype || '').toLowerCase();
    const lowerFileName = (req.file.originalname || '').toLowerCase();
    const isPdf = mime === 'application/pdf' || lowerFileName.endsWith('.pdf');
    const isAudio =
      mime.startsWith('audio/') ||
      lowerFileName.endsWith('.mp3') ||
      lowerFileName.endsWith('.webm') ||
      lowerFileName.endsWith('.wav') ||
      lowerFileName.endsWith('.ogg');

    let fileType = 'other';
    if (isPdf) fileType = 'pdf';
    else if (mime.startsWith('image/')) fileType = 'image';
    else if (isAudio) fileType = 'audio';

    const validReplyTo = replyTo && isValidObjectId(replyTo) ? replyTo : null;
    const msg = await Message.create({
      chat: chatId,
      sender: req.user._id,
      text: typeof caption === 'string' ? caption : '',
      fileUrl: req.file.path,
      fileType,
      fileName: req.file.originalname,
      fileSize: req.file.size,
      fileMimeType: req.file.mimetype,
      replyTo: validReplyTo,
    });
    await msg.populate('sender', 'name avatar profileImage');
    if (validReplyTo) {
      await msg.populate({
        path: 'replyTo',
        select: 'text sender fileUrl fileType isDeleted',
        populate: { path: 'sender', select: 'name' },
      });
    }

    const lastMsgText = getAttachmentLabel(fileType, req.file.originalname);
    chat.lastMessage = { text: lastMsgText, senderId: req.user._id, sentAt: new Date(), type: 'file' };
    for (const p of chat.participants) {
      const pKey = String(p);
      if (pKey !== String(req.user._id)) {
        chat.unreadCounts.set(pKey, (chat.unreadCounts.get(pKey) || 0) + 1);
      }
    }
    await chat.save();

    const io = req.app.get('io');
    const msgObj = msg.toObject();
    if (tempId) msgObj.tempId = tempId;
    io?.to(chatId).emit('new_message', msgObj);
    chat.participants.forEach((p) => {
      const pKey = String(p);
      if (pKey !== String(req.user._id)) {
        io?.to(pKey).emit('conversation_updated', {
          chatId,
          lastMessage: chat.lastMessage,
          unreadCount: chat.unreadCounts.get(pKey) || 0,
        });
      }
    });

    res.json({ success: true, message: msgObj });
  } catch (e) {
    console.error('uploadFile error:', e.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};
