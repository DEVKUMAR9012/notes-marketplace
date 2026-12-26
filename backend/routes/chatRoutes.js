const express = require('express');
const router  = express.Router();
const { protect } = require('../middleware/authMiddleware');
const chatUpload   = require('../middleware/chatUploadMiddleware');
const {
  getConversations, getConversationById, getOrCreateConversation, createGroupChat,
  getMessages, markAsRead, searchUsers, getSuggestedUsers,
  editMessage, deleteMessage, reactToMessage,
  searchMessages, reportChat, blockUser, unblockUser,
  updateTags, uploadFile,
} = require('../controllers/chatController');

const isAllowedCloudinaryUrl = (rawUrl) => {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && parsed.hostname === 'res.cloudinary.com';
  } catch {
    return false;
  }
};

// ── File Download Proxy (bypasses Cloudinary CORS for raw files)
// Strict hostname verification prevents SSRF (including redirect targets).
router.get('/download-proxy', async (req, res) => {
  const { url, filename } = req.query;
  if (!url || typeof url !== 'string' || !isAllowedCloudinaryUrl(url)) {
    return res.status(400).json({ error: 'Invalid URL' });
  }

  const https = require('https');
  const safeFilename = String(filename || 'file').replace(/[^\w.\-\s]/g, '_').slice(0, 120);
  res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
  res.setHeader('Cache-Control', 'no-cache');

  const fetchFile = (fetchUrl, redirectsLeft = 3) => {
    if (!isAllowedCloudinaryUrl(fetchUrl)) {
      if (!res.headersSent) res.status(400).json({ error: 'Blocked redirect target' });
      return;
    }
    const request = https.get(fetchUrl, { timeout: 15000 }, (cloudRes) => {
      if (cloudRes.statusCode >= 300 && cloudRes.statusCode < 400 && cloudRes.headers.location) {
        cloudRes.resume();
        if (redirectsLeft <= 0) {
          if (!res.headersSent) res.status(502).json({ error: 'Too many redirects' });
          return;
        }
        return fetchFile(cloudRes.headers.location, redirectsLeft - 1);
      }
      if (cloudRes.statusCode >= 400) {
        cloudRes.resume();
        if (!res.headersSent) res.status(cloudRes.statusCode).json({ error: 'File unavailable' });
        return;
      }
      const contentType = cloudRes.headers['content-type'] || 'application/octet-stream';
      res.setHeader('Content-Type', contentType);
      cloudRes.pipe(res);
    });
    request.on('timeout', () => {
      request.destroy(new Error('Upstream timeout'));
    });
    request.on('error', (err) => {
      console.error('Proxy download error:', err.message);
      if (!res.headersSent) res.status(502).json({ error: 'Download failed' });
    });
  };

  fetchFile(url);
});

router.use(protect);

// ── User search & suggestions
router.get('/users/search', searchUsers);
router.get('/users/suggestions', getSuggestedUsers);

// ── Conversations
router.get('/',  getConversations);
router.post('/', getOrCreateConversation);
router.post('/group', createGroupChat);
router.get('/:chatId', getConversationById);

// ── Messages
router.get( '/:chatId/messages', getMessages);
router.put( '/:chatId/read',     markAsRead);
router.get( '/:chatId/search',   searchMessages);

// ── File upload in chat
router.post('/:chatId/upload', chatUpload.single('file'), uploadFile);

// ── Tags
router.put('/:chatId/tags', updateTags);

// ── Safety
router.post('/:chatId/report', reportChat);
router.post('/:chatId/block',  blockUser);
router.delete('/:chatId/block', unblockUser);

// ── Message level
router.put(   '/messages/:msgId',       editMessage);
router.delete('/messages/:msgId',       deleteMessage);
router.post(  '/messages/:msgId/react', reactToMessage);



module.exports = router;
