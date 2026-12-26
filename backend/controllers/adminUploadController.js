const Note = require('../models/Note');
const AuditLog = require('../models/AuditLog');
const { invalidateNotesCache } = require('../utils/fastCache');

const logAction = async (adminId, adminName, action, targetType, targetId, details) => {
  try {
    await AuditLog.create({ admin: adminId, adminName, action, targetType, targetId, details });
  } catch (err) {
    console.error('Audit Log Error:', err.message);
  }
};

/**
 * @desc    Enhanced Bulk upload with O(1) pre-fetched Set duplicate detection
 * @route   POST /api/admin/bulk-upload
 * Complexity: 1 DB lookup for all batch hashes (instead of N+1 queries), O(B) time & space.
 */
exports.bulkUploadNotes = async (req, res) => {
  try {
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ success: false, message: 'No files uploaded' });
    }

    const { subject, semester, college, itemType = 'note', metadata = '{}' } = req.body;
    let customMetadata = {};
    try {
      customMetadata = JSON.parse(metadata);
    } catch (e) {
      console.warn('Meta parse error:', e.message);
    }

    // Resolve metadata per file once
    const fileEntries = req.files.map((file) => {
      const fileMeta =
        customMetadata[file.originalname] ||
        customMetadata[file.originalname.trim()] ||
        customMetadata[file.originalname.trim().toLowerCase()] ||
        {};
      const hash = fileMeta.hash || fileMeta.Hash || null;
      return { file, fileMeta, hash };
    });

    // Single DB query to pre-fetch all existing hashes in batch into a Set (O(1) lookup)
    const candidateHashes = [...new Set(fileEntries.map((e) => e.hash).filter(Boolean))];
    const existingDocs = candidateHashes.length
      ? await Note.find({ fileHash: { $in: candidateHashes } }).select('fileHash').lean()
      : [];
    const seenHashes = new Set(existingDocs.map((d) => d.fileHash));

    const results = {
      success: 0,
      failed: 0,
      duplicates: 0,
      successFiles: [],
      failedFiles: [],
      duplicateFiles: [],
    };

    const docsToInsert = [];
    const insertNames = [];

    for (const { file, fileMeta, hash } of fileEntries) {
      try {
        if (hash) {
          if (seenHashes.has(hash)) {
            results.duplicates++;
            results.duplicateFiles.push({ name: file.originalname, hash });
            continue;
          }
          seenHashes.add(hash); // catches intra-batch duplicates too
        }

        const pdfUrl = file.secure_url || file.path || file.url;
        if (!pdfUrl) throw new Error('No valid URL returned from Cloudinary');

        const title =
          fileMeta.title ||
          fileMeta.Title ||
          file.originalname.replace(/\.[^/.]+$/, '').replace(/[_-]/g, ' ');

        const noteData = {
          title: String(title).trim(),
          subject: fileMeta.subject || fileMeta.Subject || subject || 'Uncategorized',
          semester: fileMeta.semester ? Number(fileMeta.semester) : semester ? Number(semester) : null,
          college: fileMeta.college || fileMeta.College || college || '',
          itemType: (fileMeta.itemType || fileMeta.ItemType || itemType) === 'book' ? 'book' : 'note',
          price: 0,
          pdfUrl,
          fileHash: hash || undefined,
          fileSize: file.size || 0,
          uploadedBy: req.user._id,
          status: 'approved',
        };

        if (!noteData.title || !noteData.subject || !noteData.pdfUrl) {
          throw new Error('Missing required fields: title, subject, or pdfUrl');
        }

        docsToInsert.push(noteData);
        insertNames.push(file.originalname);
      } catch (err) {
        results.failed++;
        results.failedFiles.push({ name: file.originalname, error: err.message });
      }
    }

    // Single insertMany batch write (ordered: false so one bad doc doesn't abort the batch)
    if (docsToInsert.length > 0) {
      try {
        const inserted = await Note.insertMany(docsToInsert, { ordered: false });
        results.success += inserted.length;
        if (inserted.length > 0) invalidateNotesCache();
        for (let i = 0; i < inserted.length; i++) {
          results.successFiles.push({ name: insertNames[i] });
        }
      } catch (bulkErr) {
        const writeErrors = bulkErr.writeErrors || [];
        const failedIdx = new Set(writeErrors.map((e) => e.index));
        for (let i = 0; i < docsToInsert.length; i++) {
          if (failedIdx.has(i)) {
            const err = writeErrors.find((e) => e.index === i);
            results.failed++;
            results.failedFiles.push({ name: insertNames[i], error: err?.errmsg || 'Insert failed' });
          } else {
            results.success++;
            results.successFiles.push({ name: insertNames[i] });
          }
        }
        if (results.success > 0) invalidateNotesCache();
      }
    }

    await logAction(
      req.user._id, req.user.name,
      'BULK_UPLOAD_COMPLETED', 'AdminAction',
      req.user._id,
      { success: results.success, failed: results.failed, duplicates: results.duplicates }
    );

    res.status(201).json({
      success: true,
      message: `Batch processed: ${results.success} Success, ${results.duplicates} Duplicates, ${results.failed} Failed.`,
      stats: results,
    });
  } catch (error) {
    console.error('Bulk Upload Engine Failure:', error.message);
    res.status(500).json({
      success: false,
      message: 'Bulk upload engine failure',
      error: error.message,
    });
  }
};

/**
 * @desc    Check which hashes already exist in the DB
 * @route   POST /api/admin/check-duplicates
 */
exports.checkDuplicates = async (req, res) => {
  try {
    const { hashes } = req.body;
    if (!hashes || !Array.isArray(hashes)) {
      return res.status(400).json({ success: false, message: 'Invalid hashes array' });
    }
    const uniqueHashes = [...new Set(hashes.filter((h) => typeof h === 'string' && h.length > 0))].slice(0, 1000);
    if (!uniqueHashes.length) return res.json({ success: true, existingHashes: [] });

    const existingNotes = await Note.find({ fileHash: { $in: uniqueHashes } }).select('fileHash').lean();
    res.json({ success: true, existingHashes: existingNotes.map((n) => n.fileHash) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
