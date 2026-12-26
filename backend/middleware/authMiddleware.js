const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { userCache } = require('../utils/fastCache');

// Lean auth projection: excludes heavy arrays & secrets (tiny RAM footprint, fast serialization)
const AUTH_USER_SELECT =
  '_id name email phone college avatar profileImage earnings role sellerStatus isGuest isVerified isEmailVerified isBlocked guestTokenNo createdAt';

exports.AUTH_USER_SELECT = AUTH_USER_SELECT;

exports.protect = async (req, res, next) => {
  let token;
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    token = req.headers.authorization.split(' ')[1];
  }

  if (!token) {
    return res.status(401).json({ success: false, message: 'Not authorized, no token' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const { value: user } = await userCache.getOrLoad(
      'auth',
      String(decoded.id),
      () => User.findById(decoded.id).select(AUTH_USER_SELECT).lean(),
      { ttlMs: 15_000, swrMs: 0 }
    );

    if (!user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }
    if (user.isBlocked) {
      return res.status(403).json({ success: false, message: 'Your account has been blocked. Contact support.' });
    }
    req.user = user;
    next();
  } catch (error) {
    console.error('Auth error:', error.message);
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ success: false, message: 'Token expired, please login again' });
    }
    res.status(401).json({ success: false, message: 'Not authorized, token failed' });
  }
};

exports.admin = (req, res, next) => {
  if (req.user && req.user.role === 'admin') {
    next();
  } else {
    res.status(403).json({ success: false, message: 'Not authorized as an admin' });
  }
};

exports.requireSeller = (req, res, next) => {
  if (
    req.user &&
    (req.user.role === 'seller' || req.user.sellerStatus === 'active' || req.user.role === 'admin')
  ) {
    next();
  } else {
    res.status(403).json({
      success: false,
      message: 'Seller account required. Please complete seller onboarding first.',
      code: 'SELLER_REQUIRED'
    });
  }
};
