const cloudinary = require('cloudinary').v2;
const { CloudinaryStorage } = require('multer-storage-cloudinary');
const multer = require('multer');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const storage = new CloudinaryStorage({
  cloudinary,
  params: async (req, file) => {
    const mime = (file.mimetype || '').toLowerCase();
    const name = (file.originalname || '').toLowerCase();
    const isImage = mime.startsWith('image/');
    const isAudio = mime.startsWith('audio/') || name.endsWith('.webm') || name.endsWith('.mp3') || name.endsWith('.wav') || name.endsWith('.ogg');
    return {
      folder: 'chat-files',
      resource_type: isImage ? 'image' : (isAudio ? 'video' : 'raw'),
      transformation: isImage ? [{ width: 1200, quality: 'auto' }] : undefined,
    };
  },
});

const fileFilter = (req, file, cb) => {
  const mime = (file.mimetype || '').toLowerCase();
  const allowed = [
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain',
    'audio/webm',
    'audio/mpeg',
    'audio/wav',
    'audio/ogg',
    'video/webm'
  ];
  if (allowed.includes(mime) || mime.startsWith('audio/')) cb(null, true);
  else cb(new Error('Invalid file format. Allowed: Images, Docs, PDFs, and Audio.'), false);
};

module.exports = multer({
  storage,
  fileFilter,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max
});
