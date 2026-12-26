const Bundle = require('../models/Bundle');
const Note = require('../models/Note');
const { isValidObjectId } = require('../utils/validators');

// ── Get All Bundles ─────────────────────────────────────────────────────────────
exports.getBundles = async (req, res) => {
  try {
    const bundles = await Bundle.find()
      .populate('creator', 'name profileImage')
      .populate('notes', 'title price subject')
      .sort({ createdAt: -1 })
      .lean();
    res.json(bundles);
  } catch {
    res.status(500).json({ message: 'Server Error' });
  }
};

// ── Create Bundle ─────────────────────────────────────────────────────────────
exports.createBundle = async (req, res) => {
  try {
    const { title, description, price, noteIds } = req.body;
    if (!title?.trim()) return res.status(400).json({ message: 'Bundle title is required' });
    if (!Array.isArray(noteIds) || noteIds.length === 0) {
      return res.status(400).json({ message: 'Please provide at least one note' });
    }
    const numericPrice = Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0) {
      return res.status(400).json({ message: 'Valid bundle price is required' });
    }

    const uniqueIds = [...new Set(noteIds.map(String))];
    if (!uniqueIds.every(isValidObjectId)) {
      return res.status(400).json({ message: 'Invalid note ID in bundle' });
    }

    const notes = await Note.find({ _id: { $in: uniqueIds }, uploadedBy: req.user._id }).select('price');
    if (notes.length !== uniqueIds.length) {
      return res.status(400).json({ message: 'Some notes are invalid or do not belong to you' });
    }

    const originalPrice = notes.reduce((acc, note) => acc + (Number(note.price) || 0), 0);
    if (numericPrice > originalPrice) {
      return res.status(400).json({
        message: `Bundle price (₹${numericPrice}) cannot exceed total individual price (₹${originalPrice})`,
      });
    }

    const bundle = await Bundle.create({
      title: title.trim(),
      description: (description || '').trim(),
      price: Math.round(numericPrice),
      notes: uniqueIds,
      creator: req.user._id,
    });

    res.status(201).json(bundle);
  } catch {
    res.status(500).json({ message: 'Server Error' });
  }
};

// ── Get Single Bundle ─────────────────────────────────────────────────────────────
exports.getBundle = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid bundle ID' });
    const bundle = await Bundle.findById(req.params.id)
      .populate('creator', 'name profileImage')
      .populate('notes', 'title price subject previewImage')
      .lean();

    if (!bundle) return res.status(404).json({ message: 'Bundle not found' });
    res.json(bundle);
  } catch {
    res.status(500).json({ message: 'Server Error' });
  }
};
