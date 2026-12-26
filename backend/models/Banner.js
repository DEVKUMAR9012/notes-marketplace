const mongoose = require('mongoose');

const bannerSchema = new mongoose.Schema({
  text: {
    type: String,
    required: true,
    trim: true
  },
  targetGroup: {
    type: String,
    enum: ['all', 'new', 'old', 'specific'],
    default: 'all'
  },
  specificUsers: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

bannerSchema.index({ isActive: 1, targetGroup: 1, createdAt: -1 });
bannerSchema.index({ isActive: 1, specificUsers: 1 });

module.exports = mongoose.model('Banner', bannerSchema);
