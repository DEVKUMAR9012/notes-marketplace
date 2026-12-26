const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  admin: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  adminName: String,
  action: {
    type: String,
    required: true
  },
  targetType: {
    type: String,
    enum: ['User', 'Note', 'Withdrawal', 'Report', 'Setting', 'Contact', 'AdminAction'],
    required: true
  },
  targetId: {
    type: mongoose.Schema.Types.ObjectId,
    required: false,
    default: null
  },
  details: mongoose.Schema.Types.Mixed,
  timestamp: {
    type: Date,
    default: Date.now
  }
}, {
  timestamps: true
});

auditLogSchema.index({ timestamp: -1 });

module.exports = mongoose.model('AuditLog', auditLogSchema);
