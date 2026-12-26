const http = require('http');
const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const fs = require('fs');
const multer = require('multer');
const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');
const cluster = require('cluster');
const os = require('os');
require('dotenv').config();

const { isValidObjectId } = require('./utils/validators');
const { publicCache, userCache } = require('./utils/fastCache');
const { AUTH_USER_SELECT } = require('./middleware/authMiddleware');
const compressionMiddleware = require('./middleware/compressionMiddleware');
const { flushViewCounts } = require('./utils/viewBatcher');
const sendEmail = require('./utils/sendEmail');
const templates = require('./utils/emailTemplates');

const ENABLE_CLUSTER = process.env.ENABLE_CLUSTER === 'true';

if (ENABLE_CLUSTER && cluster.isPrimary) {
  const numCPUs = Math.min(os.cpus().length, Number(process.env.CLUSTER_WORKERS) || os.cpus().length);
  console.log(`🚀 Primary cluster ${process.pid} starting ${numCPUs} worker(s)`);
  for (let i = 0; i < numCPUs; i++) cluster.fork();

  cluster.on('exit', (worker, code, signal) => {
    console.log(`Worker ${worker.process.pid} exited (code=${code}, signal=${signal}). Restarting...`);
    cluster.fork();
  });
} else {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', 'weak');
  const server = http.createServer(app);
  // Keep sockets warm across consecutive API calls (fewer TCP/TLS handshakes)
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;

  // ========== CORS ==========
  const allowedOrigins = [
    'http://localhost:3000',
    'http://localhost:3001',
    'https://noteshere.site',
    'https://www.noteshere.site',
    ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
  ];
  const corsOptions = {
    origin: [...new Set(allowedOrigins)],
    credentials: true,
  };
  app.use(cors(corsOptions));
  app.use(compressionMiddleware);

  // ========== SOCKET.IO ==========
  const ioOptions = {
    cors: { origin: corsOptions.origin, credentials: true },
    pingTimeout: 60000,
    pingInterval: 25000,
    upgradeTimeout: 30000,
    allowUpgrades: true,
    transports: ['polling', 'websocket'], // Matches SocketContext.jsx
    maxHttpBufferSize: 1e6,
    connectTimeout: 45000,
  };

  // Optional Redis adapter — only attached when REDIS_URI is explicitly configured
  if (process.env.REDIS_URI) {
    try {
      const { createAdapter } = require('@socket.io/redis-adapter');
      const Redis = require('ioredis');
      const pubClient = new Redis(process.env.REDIS_URI, {
        maxRetriesPerRequest: 3,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      });
      const subClient = pubClient.duplicate();
      pubClient.on('error', (err) => console.warn('Redis pub error:', err.message));
      subClient.on('error', (err) => console.warn('Redis sub error:', err.message));
      ioOptions.adapter = createAdapter(pubClient, subClient);
      console.log('✅ Socket.IO Redis adapter enabled');
    } catch (err) {
      console.warn('⚠️ Redis adapter disabled, falling back to in-memory:', err.message);
    }
  } else {
    console.log('ℹ️ REDIS_URI not set — using in-memory Socket.IO adapter');
  }

  const io = new Server(server, ioOptions);
  app.set('io', io);

  const User = require('./models/User');
  const Chat = require('./models/Chat');
  const Message = require('./models/Message');

  // Track online sockets per user: userId -> Set<socketId> (O(1) multi-tab safe)
  const onlineUsers = new Map();

  const isUserOnline = (uid) => {
    const sockets = onlineUsers.get(String(uid));
    return Boolean(sockets && sockets.size > 0);
  };

  // Detects Indian mobile numbers and UPI handles without flagging common email domains
  const phoneRegex = /(?:^|\s)(\+91|0)?[6-9]\d{9}(?:\s|$)/;
  const upiRegex = /\b[a-zA-Z0-9._-]{2,}@(ybl|ibl|axl|okaxis|okicici|okhdfcbank|oksbi|paytm|upi|apl|barodampay|fbl|jupiteraxis|kotak|pingpay|postbank|rbl|sbi|sliceaxis|waaxis|wahdfcbank|waicici|wasbi)\b/i;

  // ── Socket Auth Middleware ────────────────────────────────────────────────────
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) return next(new Error('No token'));
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const { value: user } = await userCache.getOrLoad(
        'auth',
        String(decoded.id),
        () => User.findById(decoded.id).select(AUTH_USER_SELECT).lean(),
        { ttlMs: 15_000, swrMs: 0 }
      );
      if (!user) return next(new Error('User not found'));
      if (user.isBlocked) return next(new Error('Account blocked'));
      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Invalid token'));
    }
  });

  // Helper: verify user participates in chat (returns Chat doc or null)
  const getAuthorizedChat = async (chatId, userId) => {
    if (!isValidObjectId(chatId)) return null;
    return Chat.findOne({ _id: chatId, participants: userId });
  };

  // ── Socket Events ─────────────────────────────────────────────────────────────
  io.on('connection', async (socket) => {
    const userId = String(socket.user._id);
    console.log(`🟢 ${socket.user.name} connected (${socket.id})`);

    // Track multi-tab socket presence in O(1)
    let sockets = onlineUsers.get(userId);
    const wasOffline = !sockets || sockets.size === 0;
    if (!sockets) {
      sockets = new Set();
      onlineUsers.set(userId, sockets);
    }
    sockets.add(socket.id);
    socket.join(userId); // personal room

    if (wasOffline) {
      User.findByIdAndUpdate(userId, { isOnline: true, lastSeen: new Date() }).catch(() => {});
      io.emit('user_status', { userId, isOnline: true });
    }

    // ── Join / leave chat room (authorized)
    socket.on('join_chat', async (chatId) => {
      try {
        const chat = await getAuthorizedChat(chatId, socket.user._id);
        if (!chat) return socket.emit('error', { message: 'Access denied' });
        socket.join(String(chatId));
      } catch {
        socket.emit('error', { message: 'Could not join chat' });
      }
    });

    socket.on('leave_chat', (chatId) => {
      if (isValidObjectId(chatId)) socket.leave(String(chatId));
    });

    // Helper shared by send_message and force_send_message
    const persistAndBroadcastMessage = async ({ chat, text, quickReply, replyTo, tempId }, ack) => {
      const cleanText = String(quickReply || text || '').trim();
      if (!cleanText || cleanText.length > 2000) {
        ack?.({ success: false, message: 'Message must be 1-2000 characters' });
        return;
      }

      const validReplyTo = replyTo && isValidObjectId(replyTo) ? replyTo : null;
      const msg = await Message.create({
        chat: chat._id,
        sender: socket.user._id,
        text: cleanText,
        quickReply: quickReply || null,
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

      // Update chat lastMessage + unread counts
      const chatId = String(chat._id);
      chat.lastMessage = {
        text: msg.text,
        senderId: socket.user._id,
        sentAt: new Date(),
        type: quickReply ? 'quickReply' : 'text',
      };
      for (const pId of chat.participants) {
        const pKey = String(pId);
        if (pKey !== userId) {
          chat.unreadCounts.set(pKey, (chat.unreadCounts.get(pKey) || 0) + 1);
        }
      }
      await chat.save();

      // Mark as delivered to currently-online recipients in O(P)
      const deliveredTo = chat.participants.filter(
        (pId) => String(pId) !== userId && isUserOnline(pId)
      );
      if (deliveredTo.length) {
        await Message.findByIdAndUpdate(msg._id, {
          $addToSet: { deliveredTo: { $each: deliveredTo } },
        });
        msg.deliveredTo = deliveredTo;
      }

      const msgObj = msg.toObject();
      if (tempId) msgObj.tempId = tempId;
      io.to(chatId).emit('new_message', msgObj);
      ack?.({ success: true, message: msgObj });

      // Notify recipients via personal room; email offline subscribed recipients
      const recipients = chat.participants.filter((pId) => String(pId) !== userId);
      await Promise.allSettled(
        recipients.map(async (pId) => {
          const pKey = String(pId);
          io.to(pKey).emit('conversation_updated', {
            chatId,
            lastMessage: chat.lastMessage,
            unreadCount: chat.unreadCounts.get(pKey) || 0,
          });

          if (isUserOnline(pKey)) return;
          try {
            const pUser = await User.findById(pId).select('name email emailSubscribed').lean();
            if (pUser?.email && pUser.emailSubscribed !== false) {
              const emailText = msg.text || (msg.fileType ? `[Sent a ${msg.fileType}]` : 'New message');
              await sendEmail({
                email: pUser.email,
                subject: `New Message from ${socket.user.name}`,
                html: templates.newMessageEmail(pUser.name, socket.user.name, emailText, pKey),
                type: 'notification',
              });
            }
          } catch (err) {
            console.error('Error sending chat email:', err.message);
          }
        })
      );
    };

    // ── Send message
    socket.on('send_message', async ({ chatId, text, quickReply, replyTo, tempId } = {}, ack) => {
      try {
        const rawText = typeof text === 'string' ? text : '';
        if (!rawText.trim() && !quickReply) {
          ack?.({ success: false, message: 'Message cannot be empty' });
          return;
        }

        const chat = await getAuthorizedChat(chatId, socket.user._id);
        if (!chat) {
          ack?.({ success: false, message: 'Access denied' });
          return socket.emit('error', { message: 'Access denied' });
        }
        if (chat.blockedBy) {
          ack?.({ success: false, message: 'Chat is blocked' });
          return socket.emit('error', { message: 'Chat is blocked' });
        }

        // Personal info warning — detect phone / UPI before saving
        if (rawText && (phoneRegex.test(rawText) || upiRegex.test(rawText))) {
          socket.emit('personal_info_warning', { text: rawText, originalText: rawText });
          ack?.({ success: false, code: 'PERSONAL_INFO_WARNING', message: 'Personal info warning' });
          return;
        }

        await persistAndBroadcastMessage({ chat, text: rawText, quickReply, replyTo, tempId }, ack);
      } catch (err) {
        console.error('send_message error:', err.message);
        ack?.({ success: false, message: 'Failed to send' });
        socket.emit('error', { message: 'Failed to send' });
      }
    });

    // ── Force-send (user confirmed despite personal info warning)
    socket.on('force_send_message', async ({ chatId, text, tempId } = {}, ack) => {
      try {
        const chat = await getAuthorizedChat(chatId, socket.user._id);
        if (!chat) return ack?.({ success: false, message: 'Access denied' });
        if (chat.blockedBy) return ack?.({ success: false, message: 'Chat is blocked' });
        await persistAndBroadcastMessage({ chat, text, tempId }, ack);
      } catch (err) {
        console.error('force_send error:', err.message);
        ack?.({ success: false, message: 'Failed to send' });
      }
    });

    // ── Typing (only emit if socket joined the room)
    socket.on('typing_start', ({ chatId } = {}) => {
      if (isValidObjectId(chatId) && socket.rooms.has(String(chatId))) {
        socket.to(String(chatId)).emit('user_typing', { userId, name: socket.user.name });
      }
    });
    socket.on('typing_stop', ({ chatId } = {}) => {
      if (isValidObjectId(chatId) && socket.rooms.has(String(chatId))) {
        socket.to(String(chatId)).emit('user_stopped_typing', { userId });
      }
    });

    // ── Message delivered (when recipient opens chat)
    socket.on('messages_delivered', async ({ chatId } = {}) => {
      try {
        const chat = await getAuthorizedChat(chatId, socket.user._id);
        if (!chat) return;
        await Message.updateMany(
          { chat: chat._id, sender: { $ne: socket.user._id }, deliveredTo: { $ne: socket.user._id } },
          { $addToSet: { deliveredTo: socket.user._id } }
        );
        socket.to(String(chat._id)).emit('messages_delivery_update', { chatId: String(chat._id), deliveredTo: userId });
      } catch { /* ignore */ }
    });

    // ── Interactive Group Chat Polls
    socket.on('create_poll', async ({ chatId, question, options, tempId } = {}, ack) => {
      try {
        const cleanQuestion = typeof question === 'string' ? question.trim() : '';
        const cleanOptions = Array.isArray(options)
          ? options.map((o) => (typeof o === 'string' ? o.trim() : '')).filter(Boolean).slice(0, 10)
          : [];

        if (!cleanQuestion || cleanQuestion.length > 300) {
          return ack?.({ success: false, message: 'Poll question must be 1-300 characters.' });
        }
        if (cleanOptions.length < 2) {
          return ack?.({ success: false, message: 'At least 2 poll options are required.' });
        }

        const chat = await getAuthorizedChat(chatId, socket.user._id);
        if (!chat) {
          ack?.({ success: false, message: 'Access denied' });
          return socket.emit('error', { message: 'Access denied' });
        }
        if (chat.blockedBy) {
          ack?.({ success: false, message: 'Chat is blocked' });
          return socket.emit('error', { message: 'Chat is blocked' });
        }

        const msg = await Message.create({
          chat: chat._id,
          sender: socket.user._id,
          text: `📊 Poll: ${cleanQuestion}`,
          fileType: 'poll',
          poll: {
            question: cleanQuestion,
            options: cleanOptions.map((optionText) => ({ optionText: optionText.slice(0, 150), votes: [] })),
          },
        });
        await msg.populate('sender', 'name avatar profileImage');

        const cid = String(chat._id);
        chat.lastMessage = {
          text: `📊 Poll: ${msg.poll.question}`,
          senderId: socket.user._id,
          sentAt: new Date(),
          type: 'poll',
        };
        for (const pId of chat.participants) {
          const pKey = String(pId);
          if (pKey !== userId) {
            chat.unreadCounts.set(pKey, (chat.unreadCounts.get(pKey) || 0) + 1);
          }
        }
        await chat.save();

        const msgObj = msg.toObject();
        if (tempId) msgObj.tempId = tempId;
        io.to(cid).emit('new_message', msgObj);

        for (const pId of chat.participants) {
          const pKey = String(pId);
          if (pKey !== userId) {
            io.to(pKey).emit('conversation_updated', {
              chatId: cid,
              lastMessage: chat.lastMessage,
              unreadCount: chat.unreadCounts.get(pKey) || 0,
            });
          }
        }
        ack?.({ success: true, message: msgObj });
      } catch (err) {
        console.error('create_poll error:', err.message);
        ack?.({ success: false, message: 'Failed to create poll.' });
      }
    });

    socket.on('vote_poll', async ({ chatId, messageId, optionIndex } = {}) => {
      try {
        if (!isValidObjectId(messageId) || !Number.isInteger(optionIndex)) return;
        const msg = await Message.findById(messageId);
        if (!msg || msg.fileType !== 'poll' || !msg.poll) return;
        if (chatId && String(msg.chat) !== String(chatId)) return;

        const chat = await getAuthorizedChat(msg.chat, socket.user._id);
        if (!chat) return;
        if (optionIndex < 0 || optionIndex >= msg.poll.options.length) return;

        // Remove previous vote by this user across options in O(K * V), then push to chosen option
        msg.poll.options.forEach((opt) => {
          opt.votes = opt.votes.filter((vId) => String(vId) !== userId);
        });
        msg.poll.options[optionIndex].votes.push(socket.user._id);

        await msg.save();
        await msg.populate('sender', 'name avatar profileImage');
        if (msg.replyTo) {
          await msg.populate({
            path: 'replyTo',
            select: 'text sender fileUrl fileType isDeleted',
            populate: { path: 'sender', select: 'name' },
          });
        }

        io.to(String(msg.chat)).emit('poll_updated', msg.toObject());
      } catch (err) {
        console.error('vote_poll error:', err.message);
      }
    });

    // ── Geolocation Sharing (only between existing chat participants)
    socket.on('request_live_location', async ({ targetUserId } = {}) => {
      try {
        if (!isValidObjectId(targetUserId) || String(targetUserId) === userId) return;
        const sharedChat = await Chat.exists({ participants: { $all: [socket.user._id, targetUserId] } });
        if (!sharedChat) return;
        io.to(String(targetUserId)).emit('capture_live_location', { requesterUserId: userId });
      } catch { /* ignore */ }
    });

    socket.on('respond_live_location', async ({ requesterUserId, coordinates } = {}) => {
      try {
        if (!isValidObjectId(requesterUserId) || !coordinates) return;
        const { latitude, longitude } = coordinates;
        if (typeof latitude !== 'number' || typeof longitude !== 'number') return;
        const sharedChat = await Chat.exists({ participants: { $all: [socket.user._id, requesterUserId] } });
        if (!sharedChat) return;
        io.to(String(requesterUserId)).emit('opponent_location_captured', {
          coordinates: { latitude, longitude },
        });
      } catch { /* ignore */ }
    });

    // ── Disconnect (multi-tab aware)
    socket.on('disconnect', () => {
      const userSockets = onlineUsers.get(userId);
      if (userSockets) {
        userSockets.delete(socket.id);
        if (userSockets.size === 0) {
          onlineUsers.delete(userId);
          const lastSeen = new Date();
          User.findByIdAndUpdate(userId, { isOnline: false, lastSeen }).catch(() => {});
          io.emit('user_status', { userId, isOnline: false, lastSeen });
        }
      }
      console.log(`🔴 ${socket.user.name} disconnected (${socket.id})`);
    });
  });

  // ========== MIDDLEWARE ==========
  app.use(express.json({ limit: '20mb' }));
  app.use(express.urlencoded({ limit: '20mb', extended: true }));
  app.use('/uploads', express.static('uploads'));

  // ========== ROUTES ==========
  app.use('/api/auth', require('./routes/authRoutes'));
  app.use('/api/notes', require('./routes/noteRoutes'));
  app.use('/api/profile', require('./routes/profileRoutes'));
  app.use('/api/payments', require('./routes/paymentRoutes'));
  app.use('/api/bundles', require('./routes/bundleRoutes'));
  app.use('/api/email', require('./routes/emailRoutes'));
  app.use('/api/chat', require('./routes/chatRoutes'));
  app.use('/api/ai', require('./routes/aiRoutes'));
  app.use('/api/admin', require('./routes/adminRoutes'));
  app.use('/api/banners', require('./routes/bannerRoutes'));
  app.use('/api/seller', require('./routes/sellerRoutes'));

  app.get('/api/health', (req, res) =>
    res.json({
      status: 'OK',
      message: 'Backend running',
      dbConnected: mongoose.connection.readyState === 1,
      cache: {
        public: publicCache.getStats(),
        user: userCache.getStats(),
      },
      timestamp: new Date().toISOString(),
    })
  );

  // ========== MONGODB ==========
  mongoose.connect(process.env.MONGO_URI, {
    serverSelectionTimeoutMS: 30000,
    socketTimeoutMS: 45000,
    connectTimeoutMS: 30000,
    maxPoolSize: Number(process.env.MONGO_MAX_POOL_SIZE) || 50,
    minPoolSize: Number(process.env.MONGO_MIN_POOL_SIZE) || 5,
    maxIdleTimeMS: 60000,
    retryWrites: true,
    w: 'majority',
  })
    .then(() => {
      console.log('✅ MongoDB Connected Successfully');
    })
    .catch((err) => console.error('❌ MongoDB connection error:', err.message));

  // Sync indexes once (worker 1 or single process)
  const shouldSyncIndexes = !ENABLE_CLUSTER || cluster.worker?.id === 1;
  if (shouldSyncIndexes) {
    mongoose.connection.once('open', () => {
      setTimeout(async () => {
        try {
          await User.syncIndexes();
          console.log('✅ Mongoose indexes synced');
        } catch {
          // Non-fatal warning
        }
      }, 2000);
    });
  }

  if (!fs.existsSync('uploads')) fs.mkdirSync('uploads');

  // ========== GLOBAL ERROR HANDLER ==========
  app.use((err, req, res, next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'One or more files exceed the size limit (Max 30MB for Admin, 10MB for Users).',
        });
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({
          success: false,
          message: 'Too many files uploaded in one batch (Max 500).',
        });
      }
      return res.status(400).json({ success: false, message: `Upload error: ${err.message}` });
    }

    const statusCode = err.statusCode || err.status || (res.statusCode && res.statusCode !== 200 ? res.statusCode : 500);
    res.status(statusCode).json({
      success: false,
      message: err.message || 'Internal Server Error',
      stack: process.env.NODE_ENV === 'production' ? null : err.stack,
    });
  });

  const PORT = process.env.PORT || 5000;
  server.listen(PORT, () => {
    console.log(`🚀 Server listening on port ${PORT} (pid=${process.pid})`);
  });

  // Flush buffered note views cleanly before exit
  const gracefulShutdown = async () => {
    try {
      await flushViewCounts();
    } catch { /* ignore */ }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref?.();
  };
  process.once('SIGINT', gracefulShutdown);
  process.once('SIGTERM', gracefulShutdown);
}
