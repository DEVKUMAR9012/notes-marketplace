'use strict';

const Note = require('../models/Note');

const FLUSH_INTERVAL_MS = 10_000;
const MAX_PENDING_IDS = 5000;

const pendingViews = new Map(); // noteId -> increment count
let flushTimer = null;
let flushing = false;

/**
 * Buffers per-note view increments in memory and flushes them in a single
 * MongoDB bulkWrite call every 10s (turns N Atlas write RTTs into 1 batch write).
 */
function recordNoteView(noteId) {
  const id = String(noteId);
  if (!id) return;
  const current = pendingViews.get(id) || 0;
  if (current === 0 && pendingViews.size >= MAX_PENDING_IDS) {
    // Back-pressure: trigger immediate flush instead of unbounded memory growth
    flushViewCounts().catch(() => {});
    return;
  }
  pendingViews.set(id, current + 1);
  ensureTimer();
}

function getPendingViewDelta(noteId) {
  return pendingViews.get(String(noteId)) || 0;
}

function ensureTimer() {
  if (flushTimer) return;
  flushTimer = setInterval(() => {
    flushViewCounts().catch(() => {});
  }, FLUSH_INTERVAL_MS);
  flushTimer.unref?.(); // Never keep process alive solely for timer
}

async function flushViewCounts() {
  if (flushing || pendingViews.size === 0) return;
  flushing = true;

  const snapshot = Array.from(pendingViews.entries());
  pendingViews.clear();

  try {
    const ops = snapshot.map(([id, inc]) => ({
      updateOne: {
        filter: { _id: id },
        update: { $inc: { views: inc } },
      },
    }));
    await Note.bulkWrite(ops, { ordered: false });
  } catch (err) {
    // Re-queue increments on transient DB failure (bounded by MAX_PENDING_IDS)
    for (const [id, inc] of snapshot) {
      if (pendingViews.size < MAX_PENDING_IDS) {
        pendingViews.set(id, (pendingViews.get(id) || 0) + inc);
      }
    }
    console.warn('View batch flush error:', err.message);
  } finally {
    flushing = false;
  }
}

module.exports = { recordNoteView, getPendingViewDelta, flushViewCounts };
