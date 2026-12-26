const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');
const {
    register,
    login,
    getMe,
    updateProfile,
    verifyEmail,
    forgotPassword,
    resetPassword,
    resendOtp,
    verifyPhoneAuth,
    phoneRegister,
    phoneLogin,
    guestInit,
    convertGuestToUser,
    resumeGuestSession,
    googleOneTapLogin,
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');

// ── Rate Limiters ────────────────────────────────────────────────────────────
// Fix #3: Prevent OTP inbox spam / quota exhaustion on sensitive email routes
const otpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1-hour window
  max: 5,                    // max 5 OTP requests per IP per hour
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many code requests. Please try again in an hour.' },
});

const verifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15-minute window
  max: 20,                   // prevents 6-digit OTP brute force
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many verification attempts. Please wait 15 minutes.' },
});

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15-minute window
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many login attempts. Please wait 15 minutes.' },
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many registration attempts. Please try again later.' },
});

// ── Standard Auth ────────────────────────────────────────────────────────────
router.post('/register', registerLimiter, register);
router.post('/verify-email', verifyLimiter, verifyEmail);
router.post('/resend-otp', otpLimiter, resendOtp);
router.post('/forgot-password', otpLimiter, forgotPassword);
router.post('/reset-password', verifyLimiter, resetPassword);
router.post('/verify-phone', verifyLimiter, verifyPhoneAuth);
router.post('/phone-register', registerLimiter, phoneRegister);
router.post('/phone-login', loginLimiter, phoneLogin);
router.post('/login', loginLimiter, login);

// ── Guest Flow ───────────────────────────────────────────────────────────────
router.post('/guest-init', registerLimiter, guestInit);
router.post('/resume-guest', loginLimiter, resumeGuestSession);
router.post('/convert-guest', registerLimiter, convertGuestToUser);

// ── Social Auth ──────────────────────────────────────────────────────────────
router.post('/google-one-tap', loginLimiter, googleOneTapLogin);

// ── Protected ────────────────────────────────────────────────────────────────
router.get('/me', protect, getMe);
router.put('/update', protect, updateProfile);

module.exports = router;