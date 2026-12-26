const Note = require('../models/Note');
const User = require('../models/User');
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const Review = require('../models/Review');
const Question = require('../models/Question');
const { generateAISummary } = require('../utils/aiSummary');
const sendEmail = require('../utils/sendEmail');
const templates = require('../utils/emailTemplates');
const { escapeRegex, isValidObjectId, clampInt } = require('../utils/validators');
const { publicCache, invalidateNotesCache } = require('../utils/fastCache');
const { recordNoteView, getPendingViewDelta } = require('../utils/viewBatcher');

// ── Cache TTLs (SWR serves stale instantly while refreshing in background) ──
const CATEGORY_TTL_MS = 60 * 1000;
const CATEGORY_SWR_MS = 5 * 60 * 1000;
const STATS_TTL_MS = 30 * 1000;
const STATS_SWR_MS = 3 * 60 * 1000;
const LIST_TTL_MS = 15 * 1000;
const LIST_SWR_MS = 60 * 1000;
const NOTE_TTL_MS = 15 * 1000;
const NOTE_SWR_MS = 60 * 1000;

const buildNotesCacheKey = (q) => {
  const parts = [
    `p=${clampInt(q.page, 1, 1, 10000)}`,
    `l=${clampInt(q.limit, 12, 1, 50)}`,
    `it=${q.itemType || ''}`,
    `pt=${q.priceType || ''}`,
    `sem=${q.semester ?? ''}`,
    `mr=${q.minRating ?? ''}`,
    `s=${SORT_ALLOWLIST.has(q.sort) ? q.sort : 'createdAt'}`,
    `o=${q.order === 'asc' ? 'asc' : 'desc'}`,
    `q=${typeof q.search === 'string' ? q.search.trim().toLowerCase() : ''}`,
    `sub=${typeof q.subject === 'string' ? q.subject.trim().toLowerCase() : ''}`,
    `col=${typeof q.college === 'string' ? q.college.trim().toLowerCase() : ''}`,
    `ids=${typeof q.ids === 'string' ? q.ids.trim() : ''}`,
  ];
  const key = parts.join('&');
  return key.length <= 280 ? key : null;
};

// Precompiled word-boundary regex matchers prevent false positives
// (e.g. "du" will NOT match "education"/"module"; "cs" will NOT match "physics"/"basics")
const UNI_MATCHERS = [
  { id: 'dei',        filterType: 'college', filterValue: 'DEI Dayalbagh',    test: (c) => /\b(dei|dayalbagh)\b/i.test(c) },
  { id: 'du',         filterType: 'college', filterValue: 'Delhi University', test: (c) => /\b(du|delhi university|university of delhi)\b/i.test(c) },
  { id: 'jnu',        filterType: 'college', filterValue: 'JNU New Delhi',    test: (c) => /\b(jnu|jawaharlal)\b/i.test(c) },
  { id: 'btech',      filterType: 'search',  filterValue: 'B.Tech',           test: (_, t, s, c) => /\b(b\.?\s?tech)\b/i.test(`${t} ${s} ${c}`) },
  { id: 'cs',         filterType: 'search',  filterValue: 'Computer',         test: (_, t, s, c) => /\b(computer|cs|cse)\b/i.test(`${t} ${s} ${c}`) },
  { id: 'gaming',     filterType: 'search',  filterValue: 'Gaming',           test: (_, t, s, c) => /\bgaming\b/i.test(`${t} ${s} ${c}`) },
  { id: 'first_year', filterType: 'search',  filterValue: 'First Year',       test: (_, t, s, c) => /\b(first year|1st year|sem\s?[12])\b/i.test(`${t} ${s} ${c}`) },
];

const SCHOOL_MATCHERS = [
  { id: '9th',  filterType: 'search', filterValue: '9th',  test: (t, s, c) => /\b(9th|class\s?9)\b/i.test(`${t} ${s} ${c}`) },
  { id: '10th', filterType: 'search', filterValue: '10th', test: (t, s, c) => /\b(10th|class\s?10)\b/i.test(`${t} ${s} ${c}`) },
  { id: '11th', filterType: 'search', filterValue: '11th', test: (t, s, c) => /\b(11th|class\s?11)\b/i.test(`${t} ${s} ${c}`) },
  { id: '12th', filterType: 'search', filterValue: '12th', test: (t, s, c) => /\b(12th|class\s?12)\b/i.test(`${t} ${s} ${c}`) },
];

const SORT_ALLOWLIST = new Set(['createdAt', 'downloads', 'rating', 'price']);

// @desc    Get category stats for university and school sections
// @route   GET /api/notes/category-stats
// @access  Public
// Complexity: O(1) on cache hit; O(N * C) single lean scan without populate on cache miss
exports.getCategoryStats = async (req, res) => {
  try {
    const { value: payload, status } = await publicCache.getOrLoad(
      'notes',
      'category-stats',
      async () => {
        const notes = await Note.find({ status: 'approved' })
          .select('title subject college uploadedBy')
          .lean();

        const uniBuckets = UNI_MATCHERS.map((m) => ({
          id: m.id, filterType: m.filterType, filterValue: m.filterValue,
          notesCount: 0, subjects: new Set(), contributors: new Set(), test: m.test,
        }));
        const schoolBuckets = SCHOOL_MATCHERS.map((m) => ({
          id: m.id, filterType: m.filterType, filterValue: m.filterValue,
          notesCount: 0, subjects: new Set(), contributors: new Set(), test: m.test,
        }));

        for (let i = 0; i < notes.length; i++) {
          const note = notes[i];
          const college = note.college || '';
          const title = note.title || '';
          const subject = note.subject || '';
          const subjKey = subject.toLowerCase().trim();
          const ownerId = note.uploadedBy ? String(note.uploadedBy) : '';

          for (let j = 0; j < uniBuckets.length; j++) {
            const b = uniBuckets[j];
            if (b.test(college, title, subject, college)) {
              b.notesCount++;
              if (subjKey) b.subjects.add(subjKey);
              if (ownerId) b.contributors.add(ownerId);
            }
          }
          for (let j = 0; j < schoolBuckets.length; j++) {
            const b = schoolBuckets[j];
            if (b.test(title, subject, college)) {
              b.notesCount++;
              if (subjKey) b.subjects.add(subjKey);
              if (ownerId) b.contributors.add(ownerId);
            }
          }
        }

        const format = (b) => ({
          id: b.id,
          filterType: b.filterType,
          filterValue: b.filterValue,
          notesCount: b.notesCount,
          subjectsCount: b.subjects.size,
          contributorsCount: b.contributors.size,
        });

        return {
          success: true,
          universityCategories: uniBuckets.map(format),
          schoolCategories: schoolBuckets.map(format),
        };
      },
      { ttlMs: CATEGORY_TTL_MS, swrMs: CATEGORY_SWR_MS }
    );

    res.set('X-Cache', status);
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    res.json(payload);
  } catch (error) {
    console.error('Category Stats Error:', error.message);
    res.status(500).json({ success: false, message: 'Could not fetch category stats' });
  }
};

// @desc    Public platform stats (no auth) — used by home page stats bar
// @route   GET /api/notes/stats
// @access  Public
exports.getPublicStats = async (req, res) => {
  try {
    const { value: payload, status } = await publicCache.getOrLoad(
      'notes',
      'public-stats',
      async () => {
        const [totalNotes, totalStudents, noteAgg] = await Promise.all([
          Note.countDocuments({ status: 'approved' }),
          User.countDocuments({ role: { $nin: ['admin'] }, isGuest: { $ne: true } }),
          // Single aggregation pass instead of two separate collection scans
          Note.aggregate([
            {
              $group: {
                _id: null,
                totalDownloads: { $sum: '$downloads' },
                ratedSum: { $sum: { $cond: [{ $gt: ['$rating', 0] }, '$rating', 0] } },
                ratedCount: { $sum: { $cond: [{ $gt: ['$rating', 0] }, 1, 0] } },
              },
            },
          ]),
        ]);

        const agg = noteAgg[0] || { totalDownloads: 0, ratedSum: 0, ratedCount: 0 };
        const totalDownloads = agg.totalDownloads || 0;
        const avgRating = agg.ratedCount > 0 ? parseFloat((agg.ratedSum / agg.ratedCount).toFixed(1)) : 4.8;

        return {
          success: true,
          stats: { totalNotes, totalStudents, totalDownloads, avgRating },
        };
      },
      { ttlMs: STATS_TTL_MS, swrMs: STATS_SWR_MS }
    );

    res.set('X-Cache', status);
    res.set('Cache-Control', 'public, max-age=30, stale-while-revalidate=120');
    res.json(payload);
  } catch (error) {
    console.error('Public Stats Error:', error.message);
    res.status(500).json({ success: false, message: 'Could not fetch stats' });
  }
};

// @desc    Get notes with filters + sorting + wishlist ids + server-side pagination
// @route   GET /api/notes?page=1&limit=12&search=&semester=&subject=&priceType=&itemType=&sort=&order=&minRating=&ids=
// @access  Public
exports.getNotes = async (req, res) => {
  try {
    const { search, semester, subject, college, priceType, itemType, sort, order, minRating, ids } = req.query;

    const page = clampInt(req.query.page, 1, 1, 10000);
    const limit = clampInt(req.query.limit, 12, 1, 50);
    const skip = (page - 1) * limit;

    const query = { status: 'approved' };

    if (ids && typeof ids === 'string') {
      const validIds = [...new Set(ids.split(',').map((s) => s.trim()).filter(isValidObjectId))].slice(0, 50);
      if (validIds.length === 0) {
        return res.status(200).json({
          notes: [],
          pagination: { total: 0, page, limit, totalPages: 0, hasMore: false },
        });
      }
      query._id = { $in: validIds };
    }

    if (itemType === 'note') {
      query.itemType = { $ne: 'book' };
    } else if (itemType === 'book') {
      query.itemType = 'book';
    }

    if (search && typeof search === 'string' && search.trim()) {
      const safeSearch = escapeRegex(search.trim());
      query.$or = [
        { title:   { $regex: safeSearch, $options: 'i' } },
        { subject: { $regex: safeSearch, $options: 'i' } },
        { college: { $regex: safeSearch, $options: 'i' } },
      ];
    }

    if (semester !== undefined && semester !== '') {
      const semNum = Number(semester);
      if (Number.isFinite(semNum)) query.semester = semNum;
    }
    if (subject && typeof subject === 'string' && subject.trim()) {
      query.subject = { $regex: escapeRegex(subject.trim()), $options: 'i' };
    }
    if (college && typeof college === 'string' && college.trim()) {
      const collegeLower = college.toLowerCase().trim();
      if (collegeLower === 'dei' || collegeLower === 'dei dayalbagh') {
        query.college = { $regex: '^(dei|dayalbagh)', $options: 'i' };
      } else if (collegeLower === 'du' || collegeLower === 'delhi university') {
        query.college = { $regex: '^(du|delhi university|university of delhi)', $options: 'i' };
      } else if (collegeLower === 'jnu' || collegeLower === 'jnu new delhi') {
        query.college = { $regex: '^(jnu|jawaharlal)', $options: 'i' };
      } else {
        query.college = { $regex: escapeRegex(college.trim()), $options: 'i' };
      }
    }

    if (priceType === 'free') query.price = 0;
    else if (priceType === 'paid') query.price = { $gt: 0 };

    if (minRating !== undefined && minRating !== '') {
      const r = Number(minRating);
      if (Number.isFinite(r) && r > 0) query.rating = { $gte: Math.min(5, r) };
    }

    const sortField = SORT_ALLOWLIST.has(sort) ? sort : 'createdAt';
    const sortDir = order === 'asc' ? 1 : -1;
    const sortObj = { [sortField]: sortDir, _id: -1 };

    const loader = async () => {
      const [notes, totalCount] = await Promise.all([
        Note.find(query)
          .select('-fileHash -purchasedBy')
          .populate('uploadedBy', 'name college isVerified')
          .sort(sortObj)
          .skip(skip)
          .limit(limit)
          .lean(),
        Note.countDocuments(query),
      ]);

      const formattedNotes = notes.map((note) => ({
        ...note,
        sellerName: note.uploadedBy?.name || 'Anonymous',
        reviews: note.reviews || 0,
        verified: Boolean(note.uploadedBy?.isVerified),
      }));

      return {
        notes: formattedNotes,
        pagination: {
          total: totalCount,
          page,
          limit,
          totalPages: Math.ceil(totalCount / limit),
          hasMore: page * limit < totalCount,
        },
      };
    };

    const cacheKey = buildNotesCacheKey(req.query);
    if (cacheKey) {
      const { value: payload, status } = await publicCache.getOrLoad(
        'notes',
        `list:${cacheKey}`,
        loader,
        { ttlMs: LIST_TTL_MS, swrMs: LIST_SWR_MS }
      );
      res.set('X-Cache', status);
      res.set('Cache-Control', 'public, max-age=10, stale-while-revalidate=30');
      return res.status(200).json(payload);
    }

    const payload = await loader();
    res.status(200).json(payload);
  } catch (error) {
    console.error('Get Notes Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error while fetching notes' });
  }
};

// @desc    Get single note by ID
// @route   GET /api/notes/:id
// @access  Public
exports.getNote = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid note ID' });
    }

    // Cached lean read + batched non-blocking view increment (turns N write RTTs into 1 bulkWrite/10s)
    const noteId = req.params.id;
    const { value: note, status } = await publicCache.getOrLoad(
      'notes',
      `id:${noteId}`,
      () =>
        Note.findById(noteId)
          .select('-fileHash -purchasedBy')
          .populate('uploadedBy', 'name college isVerified')
          .lean(),
      { ttlMs: NOTE_TTL_MS, swrMs: NOTE_SWR_MS }
    );

    if (!note) {
      publicCache.del('notes', `id:${noteId}`);
      return res.status(404).json({ success: false, message: 'Note not found' });
    }

    recordNoteView(noteId);
    res.set('X-Cache', status);
    res.status(200).json({
      success: true,
      data: { ...note, views: (note.views || 0) + getPendingViewDelta(noteId) },
    });
  } catch (error) {
    console.error('Get Note Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error while fetching note' });
  }
};

// @desc    Create new note
// @route   POST /api/notes
// @access  Private
exports.createNote = async (req, res) => {
  try {
    const {
      title, description, subject, college, semester,
      price, itemType, fileHash, course, branch, category,
    } = req.body;

    if (!title?.trim() || !subject?.trim()) {
      return res.status(400).json({ success: false, message: 'Please provide title and subject' });
    }

    const numericPrice = price === undefined || price === '' ? 0 : Number(price);
    if (!Number.isFinite(numericPrice) || numericPrice < 0 || numericPrice > 50000) {
      return res.status(400).json({ success: false, message: 'Price must be between ₹0 and ₹50,000' });
    }

    let pdfUrl = '';
    let previewImageUrl = typeof req.body.previewImage === 'string' ? req.body.previewImage : '';
    let fileSize = 0;

    if (req.files) {
      if (req.files.pdf?.[0]) {
        pdfUrl = req.files.pdf[0].path;
        fileSize = req.files.pdf[0].size || 0;
      }
      if (req.files.previewImage?.[0]) {
        previewImageUrl = req.files.previewImage[0].path;
      }
    } else if (req.file) {
      pdfUrl = req.file.path;
      fileSize = req.file.size || 0;
    }

    if (!pdfUrl) {
      return res.status(400).json({ success: false, message: 'Please attach a document file before uploading.' });
    }

    if (fileHash && typeof fileHash === 'string') {
      const existing = await Note.exists({ fileHash });
      if (existing) {
        return res.status(409).json({
          success: false,
          message: 'Duplicate file detected. This file has already been uploaded to the marketplace.',
        });
      }
    }

    const note = await Note.create({
      title: title.trim(),
      description: description || '',
      itemType: itemType === 'book' ? 'book' : 'note',
      subject: subject.trim(),
      college: college || '',
      course: course || '',
      branch: branch || '',
      category: category || '',
      semester: semester ? Number(semester) : null,
      price: Math.round(numericPrice),
      pdfUrl,
      previewImage: previewImageUrl,
      fileHash: fileHash || undefined,
      fileSize,
      uploadedBy: req.user._id,
      status: 'approved',
    });

    // O(1) invalidation of all cached notes lists, stats, and category stats
    invalidateNotesCache();

    await note.populate('uploadedBy', 'name college');
    await User.findByIdAndUpdate(req.user._id, { $inc: { stars: 1 } });

    res.status(201).json({
      success: true,
      message: 'Note uploaded successfully',
      data: note,
    });

    // Background AI summary (non-blocking)
    generateAISummary(pdfUrl, title, subject, itemType || 'note')
      .then(async (summary) => {
        if (summary) {
          await Note.findByIdAndUpdate(note._id, { aiSummary: summary });
        }
      })
      .catch((err) => console.error('AI summary background error:', err.message));

    // Background follower notifications in parallel batches of 5
    User.findById(req.user._id)
      .select('name followers')
      .populate('followers', 'name email _id emailSubscribed')
      .lean()
      .then(async (seller) => {
        if (!seller?.followers?.length) return;
        const subscribers = seller.followers.filter((f) => f.email && f.emailSubscribed !== false);
        const batchSize = 5;
        for (let i = 0; i < subscribers.length; i += batchSize) {
          const batch = subscribers.slice(i, i + batchSize);
          await Promise.allSettled(
            batch.map((follower) =>
              sendEmail({
                email: follower.email,
                subject: `📚 New Note by ${seller.name}: ${title}`,
                html: templates.newNoteAlertEmail(
                  follower.name,
                  follower._id.toString(),
                  title,
                  seller.name,
                  note._id.toString(),
                  Math.round(numericPrice)
                ),
                type: 'note_alert',
              })
            )
          );
        }
      })
      .catch((err) => console.error('Follower notification error:', err.message));
  } catch (error) {
    console.error('Create Note Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error while creating note' });
  }
};

// @desc    Update note
// @route   PUT /api/notes/:id
// @access  Private
exports.updateNote = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid note ID' });
    }

    let note = await Note.findById(req.params.id);
    if (!note) return res.status(404).json({ success: false, message: 'Note not found' });

    if (note.uploadedBy.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Not authorized to update this note' });
    }

    const { title, description, subject, college, semester, price, itemType, course, branch, category } = req.body;
    const updateFields = {};
    if (title !== undefined) updateFields.title = String(title).trim();
    if (description !== undefined) updateFields.description = String(description);
    if (subject !== undefined) updateFields.subject = String(subject).trim();
    if (college !== undefined) updateFields.college = String(college);
    if (semester !== undefined) updateFields.semester = semester ? Number(semester) : null;
    if (itemType === 'note' || itemType === 'book') updateFields.itemType = itemType;
    if (course !== undefined) updateFields.course = String(course);
    if (branch !== undefined) updateFields.branch = String(branch);
    if (category !== undefined) updateFields.category = String(category);
    if (price !== undefined) {
      const numericPrice = Number(price);
      if (!Number.isFinite(numericPrice) || numericPrice < 0 || numericPrice > 50000) {
        return res.status(400).json({ success: false, message: 'Price must be between ₹0 and ₹50,000' });
      }
      updateFields.price = Math.round(numericPrice);
    }

    note = await Note.findByIdAndUpdate(req.params.id, updateFields, {
      new: true,
      runValidators: true,
    }).populate('uploadedBy', 'name college');

    invalidateNotesCache();

    res.status(200).json({ success: true, message: 'Note updated successfully', data: note });
  } catch (error) {
    console.error('Update Note Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error while updating note' });
  }
};

// @desc    Delete note
// @route   DELETE /api/notes/:id
// @access  Private
exports.deleteNote = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid note ID' });
    }

    const note = await Note.findById(req.params.id);
    if (!note) return res.status(404).json({ success: false, message: 'Note not found' });

    if (note.uploadedBy.toString() !== req.user._id.toString() && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Not authorized to delete this note' });
    }

    // Safely delete only local files confined inside backend/uploads
    if (note.pdfUrl && !note.pdfUrl.startsWith('http')) {
      const uploadsRoot = path.resolve(__dirname, '..', 'uploads');
      const targetPath = path.resolve(__dirname, '..', note.pdfUrl);
      if (targetPath.startsWith(uploadsRoot + path.sep) && fs.existsSync(targetPath)) {
        fs.unlinkSync(targetPath);
      }
    }

    await Promise.all([
      note.deleteOne(),
      Review.deleteMany({ note: note._id }),
      Question.deleteMany({ note: note._id }),
    ]);

    invalidateNotesCache();

    res.status(200).json({ success: true, message: 'Note deleted successfully' });
  } catch (error) {
    console.error('Delete Note Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error while deleting note' });
  }
};

// @desc    Get my uploaded notes
// @route   GET /api/notes/my-notes
// @access  Private
exports.getMyNotes = async (req, res) => {
  try {
    const notes = await Note.find({ uploadedBy: req.user._id })
      .sort('-createdAt')
      .lean();
    res.status(200).json({ success: true, count: notes.length, data: notes });
  } catch (error) {
    console.error('Get My Notes Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error while fetching your notes' });
  }
};

// @desc    Download note (requires purchase for paid notes)
// @route   GET /api/notes/:id/download
// @access  Private
exports.downloadNote = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid note ID' });
    }

    const [note, user] = await Promise.all([
      Note.findById(req.params.id),
      User.findById(req.user._id).select('purchasedNotes'),
    ]);

    if (!note) return res.status(404).json({ success: false, message: 'Note not found' });

    const isOwner = note.uploadedBy.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';
    const isFree = note.price === 0;
    const isPurchased = user.purchasedNotes.some((id) => id.toString() === note._id.toString());

    if (!isFree && !isOwner && !isAdmin && !isPurchased) {
      return res.status(403).json({ success: false, message: 'Please purchase this note to download' });
    }

    // Atomic counter increments — no race condition
    await Promise.all([
      Note.findByIdAndUpdate(note._id, { $inc: { downloads: 1 } }),
      User.findOneAndUpdate(
        { _id: req.user._id, downloadedNotes: { $ne: note._id } },
        { $inc: { stars: 3 }, $addToSet: { downloadedNotes: note._id } }
      ),
    ]);

    res.status(200).json({ success: true, pdfUrl: note.pdfUrl });
  } catch (error) {
    console.error('Download Note Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error while downloading note' });
  }
};

// @desc    Check if user has purchased a note
// @route   GET /api/notes/:id/check-purchase
// @access  Private
exports.checkPurchase = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid note ID' });
    }

    const [note, user] = await Promise.all([
      Note.findById(req.params.id).select('uploadedBy price'),
      User.findById(req.user._id).select('purchasedNotes'),
    ]);

    if (!note) return res.status(404).json({ success: false, message: 'Note not found' });

    const isOwner = note.uploadedBy.toString() === req.user._id.toString();
    const isAdmin = req.user.role === 'admin';
    const isFree = note.price === 0;
    const isPurchased = user.purchasedNotes.some((id) => id.toString() === note._id.toString());

    res.status(200).json({ success: true, purchased: isFree || isOwner || isAdmin || isPurchased });
  } catch (error) {
    console.error('Check Purchase Error:', error.message);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ── Reviews ─────────────────────────────────────────────────────────────
exports.addReview = async (req, res) => {
  try {
    const noteId = req.params.id;
    if (!isValidObjectId(noteId)) {
      return res.status(400).json({ message: 'Invalid note ID' });
    }

    const rating = Number(req.body.rating);
    const comment = typeof req.body.comment === 'string' ? req.body.comment.trim() : '';
    if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
      return res.status(400).json({ message: 'Rating must be between 1 and 5' });
    }

    const [user, note] = await Promise.all([
      User.findById(req.user._id).select('purchasedNotes'),
      Note.findById(noteId),
    ]);
    if (!note) return res.status(404).json({ message: 'Note not found' });

    const isOwner = note.uploadedBy.toString() === req.user._id.toString();
    const isPurchased = user.purchasedNotes.some((id) => id.toString() === noteId);
    if (!isOwner && !isPurchased && note.price > 0) {
      return res.status(403).json({ message: 'Must purchase note to review' });
    }

    const existingReview = await Review.exists({ note: noteId, user: req.user._id });
    if (existingReview) {
      return res.status(400).json({ message: 'You already reviewed this note' });
    }

    await Review.create({ user: req.user._id, note: noteId, rating, comment });

    // O(1) memory aggregation instead of loading all reviews into Node
    const [stats] = await Review.aggregate([
      { $match: { note: new mongoose.Types.ObjectId(noteId) } },
      { $group: { _id: '$note', avgRating: { $avg: '$rating' }, count: { $sum: 1 } } },
    ]);

    if (stats) {
      note.rating = parseFloat(stats.avgRating.toFixed(2));
      note.reviews = stats.count; // Fixed schema field name (was note.numReviews)
      await note.save();
      invalidateNotesCache();
    }

    res.status(201).json({ message: 'Review added', rating: note.rating, reviews: note.reviews });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(400).json({ message: 'You already reviewed this note' });
    }
    res.status(500).json({ message: 'Server Error' });
  }
};

exports.getReviews = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) {
      return res.status(400).json({ message: 'Invalid note ID' });
    }
    const reviews = await Review.find({ note: req.params.id })
      .populate('user', 'name profileImage')
      .sort({ createdAt: -1 })
      .lean();
    res.json(reviews);
  } catch {
    res.status(500).json({ message: 'Server Error' });
  }
};

// ── Q&A ─────────────────────────────────────────────────────────────
exports.addQuestion = async (req, res) => {
  try {
    const noteId = req.params.id;
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
    if (!isValidObjectId(noteId)) return res.status(400).json({ message: 'Invalid note ID' });
    if (!text) return res.status(400).json({ message: 'Question text is required' });

    const noteExists = await Note.exists({ _id: noteId });
    if (!noteExists) return res.status(404).json({ message: 'Note not found' });

    await Question.create({ user: req.user._id, note: noteId, text });
    res.status(201).json({ message: 'Question posted' });
  } catch {
    res.status(500).json({ message: 'Server Error' });
  }
};

exports.getQuestions = async (req, res) => {
  try {
    if (!isValidObjectId(req.params.id)) return res.status(400).json({ message: 'Invalid note ID' });
    const questions = await Question.find({ note: req.params.id })
      .populate('user', 'name profileImage')
      .populate('answers.user', 'name profileImage')
      .sort({ createdAt: -1 })
      .lean();
    res.json(questions);
  } catch {
    res.status(500).json({ message: 'Server Error' });
  }
};

exports.answerQuestion = async (req, res) => {
  try {
    const text = typeof req.body.text === 'string' ? req.body.text.trim() : '';
    const questionId = req.params.qId;
    if (!isValidObjectId(questionId)) return res.status(400).json({ message: 'Invalid question ID' });
    if (!text) return res.status(400).json({ message: 'Answer text is required' });

    const question = await Question.findByIdAndUpdate(
      questionId,
      { $push: { answers: { user: req.user._id, text } } },
      { new: true }
    );
    if (!question) return res.status(404).json({ message: 'Question not found' });

    res.status(201).json({ message: 'Answer posted' });
  } catch {
    res.status(500).json({ message: 'Server Error' });
  }
};

// @desc    Bulk generate AI summaries for all notes that don't have one (Admin only)
// @route   POST /api/notes/generate-summaries
// @access  Private/Admin
exports.bulkGenerateAISummaries = async (req, res) => {
  try {
    const notes = await Note.find({
      $or: [{ aiSummary: '' }, { aiSummary: null }, { aiSummary: { $exists: false } }],
    }).select('_id pdfUrl title subject itemType').lean();

    res.status(200).json({
      success: true,
      message: `Starting AI summary generation for ${notes.length} notes. Check server console for progress.`,
      count: notes.length,
    });

    let done = 0;
    for (const note of notes) {
      try {
        const summary = await generateAISummary(note.pdfUrl, note.title, note.subject, note.itemType || 'note');
        if (summary) {
          await Note.findByIdAndUpdate(note._id, { aiSummary: summary });
          done++;
        }
        await new Promise((r) => setTimeout(r, 1500));
      } catch (err) {
        console.error(`❌ Failed for ${note.title}:`, err.message);
      }
    }
    console.log(`🎉 Bulk AI summary complete! ${done}/${notes.length} notes updated.`);
  } catch (error) {
    console.error('Bulk summary error:', error.message);
    if (!res.headersSent) res.status(500).json({ success: false, message: error.message });
  }
};
