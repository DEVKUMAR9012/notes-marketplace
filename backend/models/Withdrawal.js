const mongoose = require('mongoose');

const withdrawalSchema = new mongoose.Schema({
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  userName: String,
  amount: {
    type: Number,
    required: true,
    min: [50, 'Minimum withdrawal amount is ₹50']
  },
  status: {
    type: String,
    enum: ['pending', 'approved', 'rejected'],
    default: 'pending'
  },
  bankDetails: {
    accountNumber: String,
    ifsc: String,
    bankName: String,
    holderName: String
  },
  upiId: String,
  processedAt: Date,
  rejectionReason: String
}, {
  timestamps: true
});

withdrawalSchema.index({ user: 1, status: 1, createdAt: -1 });
withdrawalSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('Withdrawal', withdrawalSchema);
