const User = require('../models/User');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const axios = require('axios');
const { OAuth2Client } = require('google-auth-library');
const { UAParser } = require('ua-parser-js');

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);
const sendEmail = require('../utils/sendEmail');
const templates = require('../utils/emailTemplates');
const { normalizeEmail, isValidEmail, isValidObjectId } = require('../utils/validators');
const { invalidateUser } = require('../utils/fastCache');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('ERROR: JWT_SECRET missing in .env');

const generateToken = (userId) => {
  return jwt.sign({ id: userId }, JWT_SECRET, { expiresIn: '30d' });
};

const sendEmailAsync = (emailOptions) => {
  sendEmail(emailOptions).catch((err) => {
    console.error('❌ Background email error:', err.message);
  });
};

const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;
const OTP_REGEX = /^\d{6}$/;

const extractBasicMetadata = (req) => {
  const rawIp = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
  const ipAddress = String(rawIp).split(',')[0].trim() || 'Unknown';
  const userAgentString = req.headers['user-agent'] || 'Unknown';
  const parser = new UAParser(userAgentString);
  const { name: bName = 'Browser', version: bVer = '' } = parser.getBrowser();
  const { name: osName = 'OS' } = parser.getOS();
  const browser = `${bName} ${bVer} (${osName})`.trim();
  return { ipAddress, location: 'Unknown', lat: 0, lon: 0, userAgent: userAgentString, browser };
};

// Fire-and-forget session metadata update — never blocks login/guest-init latency (O(1) response path)
const captureSessionMetadataAsync = (userId, req) => {
  const meta = extractBasicMetadata(req);
  const isLocal =
    meta.ipAddress === '::1' ||
    meta.ipAddress === '127.0.0.1' ||
    meta.ipAddress === '::ffff:127.0.0.1' ||
    meta.ipAddress === 'Unknown';

  if (isLocal) {
    meta.location = 'Localhost';
    User.findByIdAndUpdate(userId, { lastLogin: new Date(), lastLoginMetadata: meta }).catch(() => {});
    return;
  }

  axios
    .get(`http://ip-api.com/json/${encodeURIComponent(meta.ipAddress)}?fields=lat,lon,city,country`, {
      timeout: 2000,
    })
    .then((geo) => {
      if (geo.data?.city) meta.location = `${geo.data.city}, ${geo.data.country || ''}`.trim().replace(/,$/, '');
      if (typeof geo.data?.lat === 'number') {
        meta.lat = geo.data.lat;
        meta.lon = geo.data.lon;
      }
    })
    .catch(() => {
      meta.location = 'Lookup unavailable';
    })
    .finally(() => {
      User.findByIdAndUpdate(userId, { lastLogin: new Date(), lastLoginMetadata: meta }).catch(() => {});
    });
};

const sanitizeUser = (user) => ({
  _id: user._id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  college: user.college || '',
  avatar: user.avatar || '',
  profileImage: user.profileImage || '',
  earnings: user.earnings || 0,
  role: user.role || 'user',
  sellerStatus: user.sellerStatus || 'none',
  isGuest: Boolean(user.isGuest),
  isVerified: Boolean(user.isVerified),
  guestTokenNo: user.guestTokenNo,
});

// ========== REGISTER ==========
exports.register = async (req, res) => {
  try {
    const cleanName = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const cleanEmail = normalizeEmail(req.body.email);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const cleanCollege = typeof req.body.college === 'string' ? req.body.college.trim() : '';

    if (!cleanName || !cleanEmail || !password) {
      return res.status(400).json({ success: false, message: 'Please provide name, email, and password' });
    }
    if (cleanName.length < 2 || cleanName.length > 50) {
      return res.status(400).json({ success: false, message: 'Name must be between 2 and 50 characters' });
    }
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    const userExists = await User.findOne({ email: cleanEmail });

    if (userExists && userExists.isVerified) {
      return res.status(400).json({ success: false, message: 'An account with this email already exists. Please login.' });
    }

    let user;
    if (userExists && !userExists.isVerified) {
      userExists.name = cleanName;
      userExists.college = cleanCollege;
      userExists.password = password;
      user = userExists;
    } else {
      user = new User({ name: cleanName, email: cleanEmail, password, college: cleanCollege });
    }

    // Generate OTP before single DB save (saves 1 DB round-trip)
    const otp = user.generateAuthOTP();
    await user.save();

    sendEmailAsync({
      email: user.email,
      subject: '📚 Notes Marketplace - Your Verification Code',
      message: `Your verification code is: ${otp}. It expires in 10 minutes.`,
      html: templates.otpEmail(user.name, otp),
      type: 'otp',
    });

    res.status(201).json({
      success: true,
      message: 'Account created! Check your email for verification code. It may take a few moments to arrive.',
      emailSent: true,
    });
  } catch (error) {
    console.error('Registration error:', error.message);
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: 'An account with this email already exists.' });
    }
    if (error.name === 'ValidationError') {
      return res.status(400).json({ success: false, message: error.message });
    }
    res.status(500).json({ success: false, message: 'Registration failed. Please try again.' });
  }
};

// ========== LOGIN ==========
exports.login = async (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    const password = typeof req.body.password === 'string' ? req.body.password : '';

    if (!cleanEmail || !password) {
      return res.status(400).json({ success: false, message: 'Please provide email and password' });
    }

    const user = await User.findOne({ email: cleanEmail }).select('+password');
    if (!user) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }
    if (user.isBlocked) {
      return res.status(403).json({ success: false, message: 'Your account has been blocked. Contact support.' });
    }
    if (!user.isVerified) {
      return res.status(401).json({ success: false, message: 'Please verify your email before logging in.' });
    }

    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ success: false, message: 'Invalid email or password' });
    }

    captureSessionMetadataAsync(user._id, req);

    res.status(200).json({
      success: true,
      token: generateToken(user._id),
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error('Login error:', error.message);
    res.status(500).json({ success: false, message: 'Login failed. Please try again.' });
  }
};

// ========== VERIFY EMAIL ==========
exports.verifyEmail = async (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    const cleanOtp = typeof req.body.otp === 'string' ? req.body.otp.trim() : '';

    if (!cleanEmail || !OTP_REGEX.test(cleanOtp)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email and 6-digit code' });
    }

    const hashedOTP = crypto.createHash('sha256').update(cleanOtp).digest('hex');
    const user = await User.findOne({
      email: cleanEmail,
      otpCode: hashedOTP,
      otpExpire: { $gt: Date.now() },
    });

    if (!user) {
      return res.status(400).json({ success: false, message: 'Invalid or expired verification code' });
    }
    if (user.isBlocked) {
      return res.status(403).json({ success: false, message: 'Your account has been blocked.' });
    }

    user.isVerified = true;
    user.isEmailVerified = true;
    user.otpCode = undefined;
    user.otpExpire = undefined;
    await user.save();

    sendEmailAsync({
      email: user.email,
      subject: '🎉 Welcome to Notes Marketplace!',
      html: templates.welcomeEmail(user.name, user._id.toString()),
      type: 'welcome',
    });

    res.status(200).json({
      success: true,
      token: generateToken(user._id),
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error('Verify email error:', error.message);
    res.status(500).json({ success: false, message: 'Verification failed. Please try again.' });
  }
};

// ========== RESEND OTP ==========
exports.resendOtp = async (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Valid email is required' });
    }

    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found. Please register first.' });
    }
    if (user.isVerified) {
      return res.status(400).json({ success: false, message: 'Email already verified. Please login.' });
    }

    const otp = user.generateAuthOTP();
    await user.save({ validateBeforeSave: false });

    sendEmailAsync({
      email: user.email,
      subject: '📚 Notes Marketplace - Resend Verification Code',
      message: `Your new verification code is: ${otp}. It expires in 10 minutes.`,
      html: templates.otpEmail(user.name, otp),
      type: 'otp',
    });

    res.status(200).json({
      success: true,
      message: 'New verification code sent! Check your email.',
    });
  } catch (error) {
    console.error('Resend OTP error:', error.message);
    res.status(500).json({ success: false, message: 'Server error. Please try again.' });
  }
};

// ========== GET ME ==========
exports.getMe = (req, res) => {
  res.status(200).json({ success: true, user: req.user });
};

// ========== UPDATE PROFILE (allow-listed — no unverified email hijack) ==========
exports.updateProfile = async (req, res) => {
  try {
    const fieldsToUpdate = {};
    if (typeof req.body.name === 'string' && req.body.name.trim()) {
      fieldsToUpdate.name = req.body.name.trim();
    }
    if (typeof req.body.college === 'string') {
      fieldsToUpdate.college = req.body.college.trim();
    }
    if (Object.keys(fieldsToUpdate).length === 0) {
      return res.status(400).json({ success: false, message: 'No valid fields provided' });
    }
    const user = await User.findByIdAndUpdate(req.user._id, fieldsToUpdate, {
      new: true,
      runValidators: true,
    }).select('-password');
    invalidateUser(req.user._id);
    res.status(200).json({ success: true, user });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// ========== FORGOT PASSWORD ==========
exports.forgotPassword = async (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email' });
    }

    const user = await User.findOne({ email: cleanEmail });
    if (!user) {
      // Uniform response avoids email enumeration
      return res.status(200).json({
        success: true,
        message: 'If an account exists for this email, a reset code has been sent.',
      });
    }

    const otp = user.generateAuthOTP();
    await user.save({ validateBeforeSave: false });

    sendEmailAsync({
      email: user.email,
      subject: '📚 Notes Marketplace - Password Reset Code',
      message: `Your password reset code is: ${otp}. It expires in 10 minutes.`,
      html: templates.passwordResetEmail(user.name, otp),
      type: 'password_reset',
    });

    res.status(200).json({
      success: true,
      message: 'If an account exists for this email, a reset code has been sent.',
    });
  } catch (error) {
    console.error('Forgot password error:', error.message);
    res.status(500).json({ success: false, message: 'Error processing request' });
  }
};

// ========== RESET PASSWORD ==========
exports.resetPassword = async (req, res) => {
  try {
    const cleanEmail = normalizeEmail(req.body.email);
    const cleanOtp = typeof req.body.otp === 'string' ? req.body.otp.trim() : '';
    const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';

    if (!cleanEmail || !OTP_REGEX.test(cleanOtp) || !newPassword) {
      return res.status(400).json({ success: false, message: 'Please provide email, 6-digit code, and new password' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    const hashedOTP = crypto.createHash('sha256').update(cleanOtp).digest('hex');
    const user = await User.findOne({
      email: cleanEmail,
      otpCode: hashedOTP,
      otpExpire: { $gt: Date.now() },
    });

    if (!user) return res.status(400).json({ success: false, message: 'Invalid or expired code' });

    user.password = newPassword;
    user.otpCode = undefined;
    user.otpExpire = undefined;
    await user.save();

    res.status(200).json({ success: true, message: 'Password reset successfully. Please login.' });
  } catch (error) {
    console.error('Reset password error:', error.message);
    res.status(500).json({ success: false, message: 'Password reset failed' });
  }
};

// ========== VERIFY PHONE AUTH (Disabled safely until Firebase Admin is configured) ==========
exports.verifyPhoneAuth = async (req, res) => {
  return res.status(501).json({
    success: false,
    message: 'Firebase phone verification is not configured on this server. Please use email signup/login.',
  });
};

// ========== PHONE REGISTER (No OTP) ==========
exports.phoneRegister = async (req, res) => {
  try {
    const cleanName = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const rawPhone = typeof req.body.phone === 'string' ? req.body.phone : '';
    const cleanCollege = typeof req.body.college === 'string' ? req.body.college.trim() : '';

    if (!cleanName || !rawPhone) {
      return res.status(400).json({ success: false, message: 'Name and phone number are required' });
    }

    let cleanPhone = rawPhone.replace(/\D/g, '');
    if (cleanPhone.length === 12 && cleanPhone.startsWith('91')) cleanPhone = cleanPhone.slice(2);
    else if (cleanPhone.length === 11 && cleanPhone.startsWith('0')) cleanPhone = cleanPhone.slice(1);

    if (!INDIAN_PHONE_REGEX.test(cleanPhone)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid 10-digit Indian mobile number' });
    }

    let user = await User.findOne({ phone: cleanPhone });

    if (user) {
      if (user.isBlocked) {
        return res.status(403).json({ success: false, message: 'Your account has been blocked. Contact support.' });
      }
      // Prevent phone login shortcut into admin accounts
      if (user.role === 'admin') {
        return res.status(403).json({ success: false, message: 'Please login with email and password.' });
      }
    } else {
      user = new User({
        name: cleanName,
        phone: cleanPhone,
        email: `${cleanPhone}@notesmarketplace.com`,
        college: cleanCollege,
        isVerified: true,
      });
      await user.save({ validateBeforeSave: false });
      console.log(`✅ New phone user created: ${cleanName} (${cleanPhone})`);
    }

    captureSessionMetadataAsync(user._id, req);

    res.status(200).json({
      success: true,
      message: 'Welcome!',
      token: generateToken(user._id),
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error('Phone register error:', error.message);
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: 'Account already exists with this phone number.' });
    }
    res.status(500).json({ success: false, message: 'Registration failed. Please try again.' });
  }
};

// ========== PHONE LOGIN ==========
exports.phoneLogin = async (req, res) => {
  try {
    const rawPhone = typeof req.body.phone === 'string' ? req.body.phone : '';
    if (!rawPhone) {
      return res.status(400).json({ success: false, message: 'Phone number is required' });
    }

    let cleanPhone = rawPhone.replace(/\D/g, '');
    if (cleanPhone.length === 12 && cleanPhone.startsWith('91')) cleanPhone = cleanPhone.slice(2);
    else if (cleanPhone.length === 11 && cleanPhone.startsWith('0')) cleanPhone = cleanPhone.slice(1);

    if (!INDIAN_PHONE_REGEX.test(cleanPhone)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid 10-digit Indian mobile number' });
    }

    const user = await User.findOne({ phone: cleanPhone });
    if (!user) {
      return res.status(404).json({ success: false, message: 'No account found with this phone number. Please register first.' });
    }
    if (user.isBlocked) {
      return res.status(403).json({ success: false, message: 'Your account has been blocked. Contact support.' });
    }
    if (user.role === 'admin') {
      return res.status(403).json({ success: false, message: 'Please login with email and password.' });
    }

    captureSessionMetadataAsync(user._id, req);

    res.status(200).json({
      success: true,
      message: 'Welcome back!',
      token: generateToken(user._id),
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error('Phone login error:', error.message);
    res.status(500).json({ success: false, message: 'Login failed. Please try again.' });
  }
};

// ========== SILENT GUEST INIT ==========
exports.guestInit = async (req, res) => {
  try {
    const { name, college } = req.body || {};
    const safeName = typeof name === 'string' && name.trim().length >= 2 ? name.trim().slice(0, 50) : 'Anonymous Student';
    const safeCollege = typeof college === 'string' ? college.trim() : '';

    // Retry CSPRNG 8-digit guest token on rare E11000 collision
    let guest = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const guestTokenNo = crypto.randomInt(10000000, 100000000).toString();
      try {
        guest = await User.create({
          name: safeName,
          college: safeCollege,
          role: 'guest',
          authProvider: 'guest',
          isGuest: true,
          isVerified: false,
          guestTokenNo,
          cart: [],
          wishlist: [],
          lastLogin: new Date(),
          lastLoginMetadata: extractBasicMetadata(req),
        });
        break;
      } catch (err) {
        if (err.code !== 11000 || attempt === 4) throw err;
      }
    }

    captureSessionMetadataAsync(guest._id, req);
    const token = generateToken(guest._id);

    res.status(201).json({
      success: true,
      token,
      guestTokenNo: guest.guestTokenNo,
      user: sanitizeUser(guest),
    });
  } catch (error) {
    console.error('Silent guest init error:', error.message);
    res.status(500).json({ success: false, message: 'Could not create guest session' });
  }
};

// ========== RESUME GUEST SESSION BY PASS TOKEN ==========
exports.resumeGuestSession = async (req, res) => {
  try {
    const rawToken = typeof req.body.guestTokenNo === 'string' ? req.body.guestTokenNo : '';
    if (!rawToken) {
      return res.status(400).json({ success: false, message: 'Guest Pass token is required' });
    }

    const normalizedToken = rawToken.replace(/\D/g, '');
    if (!/^\d{8}$/.test(normalizedToken)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Guest Code format. It should be an 8-digit number.',
      });
    }

    const guest = await User.findOne({ guestTokenNo: normalizedToken, isGuest: true });
    if (!guest) {
      return res.status(404).json({
        success: false,
        message: 'Guest Pass not found or already converted to a permanent account.',
      });
    }
    if (guest.isBlocked) {
      return res.status(403).json({ success: false, message: 'This session has been blocked.' });
    }

    captureSessionMetadataAsync(guest._id, req);

    res.status(200).json({
      success: true,
      message: `Welcome back! Session restored for ${normalizedToken}`,
      token: generateToken(guest._id),
      user: {
        ...sanitizeUser(guest),
        cart: guest.cart,
        wishlist: guest.wishlist,
      },
    });
  } catch (error) {
    console.error('Resume guest error:', error.message);
    res.status(500).json({ success: false, message: 'Could not resume guest session' });
  }
};

// ========== CONVERT GUEST TO PERMANENT USER ==========
exports.convertGuestToUser = async (req, res) => {
  try {
    const { guestId } = req.body;
    const cleanName = typeof req.body.name === 'string' ? req.body.name.trim() : '';
    const cleanEmail = normalizeEmail(req.body.email);
    const password = typeof req.body.password === 'string' ? req.body.password : '';
    const cleanCollege = typeof req.body.college === 'string' ? req.body.college.trim() : '';

    if (!guestId || !cleanName || !cleanEmail || !password) {
      return res.status(400).json({ success: false, message: 'All fields are required' });
    }
    if (!isValidObjectId(guestId)) {
      return res.status(400).json({ success: false, message: 'Invalid guest session ID' });
    }
    if (!isValidEmail(cleanEmail)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }
    if (password.length < 6) {
      return res.status(400).json({ success: false, message: 'Password must be at least 6 characters' });
    }

    // Verify caller owns this guest session when a Bearer token is supplied
    if (req.headers.authorization?.startsWith('Bearer ')) {
      try {
        const decoded = jwt.verify(req.headers.authorization.split(' ')[1], JWT_SECRET);
        if (String(decoded.id) !== String(guestId)) {
          return res.status(403).json({ success: false, message: 'Cannot convert a different guest session' });
        }
      } catch {
        return res.status(401).json({ success: false, message: 'Invalid session token' });
      }
    } else {
      return res.status(401).json({ success: false, message: 'Active guest session token required' });
    }

    const existingEmail = await User.findOne({ email: cleanEmail, isGuest: false });
    if (existingEmail) {
      return res.status(400).json({ success: false, message: 'An account with this email already exists. Please login.' });
    }

    const guest = await User.findOne({ _id: guestId, isGuest: true });
    if (!guest) {
      return res.status(404).json({ success: false, message: 'Guest session not found. Please register normally.' });
    }

    // Upgrade in-place using .save() so schema validators + bcrypt pre-save hook run cleanly
    guest.name = cleanName;
    guest.email = cleanEmail;
    guest.password = password;
    guest.college = cleanCollege;
    guest.role = 'user';
    guest.authProvider = 'standard';
    guest.isGuest = false;
    guest.isVerified = false;
    guest.guestTokenNo = undefined;

    const otp = guest.generateAuthOTP();
    await guest.save();

    sendEmailAsync({
      email: guest.email,
      subject: '📚 Notes Marketplace - Verify Your New Account',
      html: templates.otpEmail(guest.name, otp),
      type: 'otp',
    });

    res.status(200).json({
      success: true,
      message: 'Account created! Check your email for verification code.',
      email: guest.email,
    });
  } catch (error) {
    console.error('Guest conversion error:', error.message);
    if (error.code === 11000) {
      return res.status(400).json({ success: false, message: 'An account with this email already exists.' });
    }
    res.status(500).json({ success: false, message: 'Account upgrade failed. Please try again.' });
  }
};

// ========== GOOGLE ONE-TAP / SIGN-IN ==========
exports.googleOneTapLogin = async (req, res) => {
  try {
    const { credential } = req.body;
    if (!credential || typeof credential !== 'string') {
      return res.status(400).json({ success: false, message: 'Google credential missing.' });
    }
    if (!process.env.GOOGLE_CLIENT_ID) {
      return res.status(500).json({ success: false, message: 'GOOGLE_CLIENT_ID not configured on server.' });
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    const cleanEmail = normalizeEmail(payload?.email);
    const cleanName = String(payload?.name || cleanEmail.split('@')[0] || 'User').trim().slice(0, 50);
    const picture = typeof payload?.picture === 'string' ? payload.picture : '';

    if (!cleanEmail || payload?.email_verified !== true) {
      return res.status(400).json({
        success: false,
        message: 'Google account email must be verified. Please use standard registration.',
      });
    }

    // Only accept guestId when proven owned via Bearer JWT (prevents guest takeover)
    let verifiedGuestId = null;
    const requestedGuestId = req.body.guestId;
    if (requestedGuestId && isValidObjectId(requestedGuestId)) {
      const authHeader = req.headers.authorization || '';
      if (authHeader.startsWith('Bearer ')) {
        try {
          const decoded = jwt.verify(authHeader.slice(7), JWT_SECRET);
          if (String(decoded.id) === String(requestedGuestId)) {
            verifiedGuestId = String(requestedGuestId);
          }
        } catch {
          // Ignore invalid/expired guest JWT and proceed with normal Google login
        }
      }
    }

    let user = await User.findOne({ email: cleanEmail });
    let isNewUser = false;

    if (!user) {
      if (verifiedGuestId) {
        user = await User.findOneAndUpdate(
          { _id: verifiedGuestId, isGuest: true },
          {
            $set: {
              name: cleanName,
              email: cleanEmail,
              avatar: picture,
              authProvider: 'google',
              isEmailVerified: true,
              isVerified: true,
              role: 'user',
              isGuest: false,
            },
            $unset: { guestTokenNo: '' },
          },
          { new: true }
        );
      }

      if (!user) {
        user = await User.create({
          name: cleanName,
          email: cleanEmail,
          avatar: picture,
          authProvider: 'google',
          isEmailVerified: true,
          isVerified: true,
          role: 'user',
          cart: [],
          wishlist: [],
        });
        isNewUser = true;
      }
    } else {
      if (user.isBlocked) {
        return res.status(403).json({
          success: false,
          message: 'Your account has been blocked. Contact support.',
        });
      }

      // Preserve existing role (admin/seller); link Google safely
      let changed = false;
      if (!user.isEmailVerified) { user.isEmailVerified = true; changed = true; }
      if (!user.isVerified) { user.isVerified = true; changed = true; }
      if (!user.avatar && picture) { user.avatar = picture; changed = true; }
      if (user.authProvider === 'standard') { user.authProvider = 'google'; changed = true; }
      if (changed) await user.save({ validateBeforeSave: false });

      if (verifiedGuestId && String(verifiedGuestId) !== String(user._id)) {
        const ghost = await User.findOne({ _id: verifiedGuestId, isGuest: true }).select('cart wishlist').lean();
        if (ghost) {
          const updateOps = {};
          if (ghost.cart?.length) updateOps.cart = { $each: ghost.cart };
          if (ghost.wishlist?.length) updateOps.wishlist = { $each: ghost.wishlist };
          if (Object.keys(updateOps).length > 0) {
            await User.findByIdAndUpdate(user._id, { $addToSet: updateOps });
          }
          await User.deleteOne({ _id: verifiedGuestId, isGuest: true }).catch(() => {});
          invalidateUser(verifiedGuestId);
        }
      }
    }

    invalidateUser(user._id);
    const token = generateToken(user._id);
    captureSessionMetadataAsync(user._id, req);

    res.status(200).json({
      success: true,
      token,
      isNewUser,
      user: sanitizeUser(user),
    });
  } catch (error) {
    console.error('Google Sign-In error:', error.message);
    res.status(401).json({ success: false, message: 'Google sign-in failed. Please try again.' });
  }
};
