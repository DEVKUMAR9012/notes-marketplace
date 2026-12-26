import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useAuth } from '../context/AuthContext';
import API, { warmupServer } from '../utils/api';
import {
  FiUser, FiMail, FiLock, FiEye, FiEyeOff,
  FiHome, FiKey, FiArrowLeft, FiPhone, FiGift
} from 'react-icons/fi';
import AnimatedLogo from '../components/AnimatedLogo';
import GoogleSignInButton from '../components/GoogleSignInButton';

export default function Register() {
  const [authMethod, setAuthMethod] = useState('email'); // 'email' or 'phone'
  const [step, setStep] = useState(1);

  // Email form
  const [formData, setFormData] = useState({ name: '', email: '', password: '', confirmPassword: '', college: '' });
  const [otp, setOtp] = useState('');

  // Phone form (simple - no OTP)
  const [phoneData, setPhoneData] = useState({ name: '', phone: '', college: '' });

  // Bug 5: separate toggles so password reveal doesn't expose confirmPassword
  const [showPass, setShowPass] = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [passwordStrength, setPasswordStrength] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);

  const { login, user, isGuest } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // Return to the page the guest came from, or home
  const redirectTo = location.state?.from || '/';
  const otpInputRef = useRef(null);

  useEffect(() => { warmupServer(); }, []);

  useEffect(() => {
    if (step === 2 && otpInputRef.current) otpInputRef.current.focus();
  }, [step]);

  useEffect(() => {
    let timer;
    if (resendCooldown > 0) timer = setInterval(() => setResendCooldown(p => p - 1), 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const calcStrength = (pwd) => {
    let s = 0;
    if (pwd.length >= 8) s++;
    if (/[A-Z]/.test(pwd) && /[a-z]/.test(pwd)) s++;
    if (/[0-9]/.test(pwd) && /[^A-Za-z0-9]/.test(pwd)) s++;
    return s;
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData(prev => ({ ...prev, [name]: name === 'email' ? value.trim() : value }));
    if (error) setError('');
    if (name === 'password') setPasswordStrength(calcStrength(value));
  };

  const handlePhoneDataChange = (e) => {
    const { name, value } = e.target;
    // Only allow digits, plus, minus, and spaces
    const val = name === 'phone' ? value.replace(/[^0-9+\- ]/g, '') : value;
    setPhoneData(prev => ({ ...prev, [name]: val }));
    if (error) setError('');
  };

  // Do NOT retry 4xx client errors (email exists, weak password, invalid OTP)
  const retryWithBackoff = async (fn, maxAttempts = 2) => {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        setRetryAttempt(attempt + 1);
        if (attempt > 0) {
          setRetrying(true);
          await new Promise(r => setTimeout(r, Math.min(1500 * Math.pow(2, attempt - 1), 6000)));
        }
        return await fn();
      } catch (err) {
        const status = err?.status || err?.response?.status || 0;
        if (status >= 400 && status < 500) throw err;
        if (attempt === maxAttempts - 1) throw err;
      }
    }
  };

  // ── EMAIL FLOW ──────────────────────────────────────────
  const handleEmailRegister = async (e) => {
    e.preventDefault();
    if (formData.password !== formData.confirmPassword) return setError('Passwords do not match');
    if (formData.password.length < 6) return setError('Password must be at least 6 characters');
    setLoading(true); setError(''); setRetryAttempt(0);
    try {
      const hasRealGuestSession =
        isGuest &&
        user?._id &&
        /^[0-9a-fA-F]{24}$/.test(String(user._id)) &&
        Boolean(localStorage.getItem('token'));

      if (hasRealGuestSession) {
        await retryWithBackoff(() => API.post('/auth/convert-guest', {
          guestId: user._id,
          name: formData.name.trim(),
          email: formData.email.trim(),
          password: formData.password,
          college: formData.college.trim(),
        }));
      } else {
        await retryWithBackoff(() => API.post('/auth/register', {
          name: formData.name.trim(),
          email: formData.email.trim(),
          password: formData.password,
          college: formData.college.trim()
        }));
      }
      setStep(2);
    } catch (err) {
      setError(err.message || err.response?.data?.message || 'Registration failed');
    } finally { setLoading(false); setRetrying(false); setRetryAttempt(0); }
  };

  const handleVerify = async (e) => {
    e.preventDefault();
    if (otp.length !== 6) return setError('Please enter a 6-digit code');
    setLoading(true); setError(''); setRetryAttempt(0);
    try {
      const { data } = await retryWithBackoff(() => API.post('/auth/verify-email', { email: formData.email.trim(), otp }));
      login(data); navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Verification failed');
    } finally { setLoading(false); setRetrying(false); setRetryAttempt(0); }
  };

  const handleResendOtp = async () => {
    if (resendCooldown > 0) return;
    setLoading(true); setError('');
    try {
      await retryWithBackoff(() => API.post('/auth/resend-otp', { email: formData.email.trim() }), 2);
      setResendCooldown(30);
    } catch (err) { setError(err.response?.data?.message || 'Failed to resend code'); }
    finally { setLoading(false); setRetrying(false); }
  };

  // ── PHONE FLOW (no OTP, direct login) ───────────────────────
  const handlePhoneRegister = async (e) => {
    e.preventDefault();
    if (!phoneData.name.trim()) return setError('Please enter your name');

    let cleanPhone = phoneData.phone.replace(/\D/g, '');
    if (cleanPhone.length === 11 && cleanPhone.startsWith('0')) {
      cleanPhone = cleanPhone.slice(1);
    } else if (cleanPhone.length === 12 && cleanPhone.startsWith('91')) {
      cleanPhone = cleanPhone.slice(2);
    }

    const indianPhoneRegex = /^[6-9]\d{9}$/;
    if (!indianPhoneRegex.test(cleanPhone)) {
      return setError('Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9)');
    }

    setLoading(true); setError(''); setRetryAttempt(0);
    try {
      const { data } = await retryWithBackoff(() => API.post('/auth/phone-register', {
        name: phoneData.name.trim(),
        phone: cleanPhone,
        college: phoneData.college.trim()
      }));
      login(data);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || err.message || 'Registration failed');
    } finally { setLoading(false); setRetrying(false); setRetryAttempt(0); }
  };

  const goBack = () => { setStep(1); setOtp(''); setError(''); setResendCooldown(0); };
  const switchMethod = (m) => { setAuthMethod(m); setError(''); setStep(1); };

  return (
    <div className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden">
      <div className="absolute top-0 right-1/4 w-[600px] h-[600px] rounded-full blur-[140px] pointer-events-none" style={{ background: 'rgba(249,123,91,0.12)' }} />
      <div className="absolute bottom-0 left-1/4 w-[500px] h-[500px] rounded-full blur-[120px] pointer-events-none" style={{ background: 'rgba(16,185,129,0.10)' }} />

      <motion.div initial={{ opacity: 0, y: 50 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }} className="max-w-md w-full relative z-10">
        <div className="theme-card rounded-3xl shadow-raised p-8">

          {/* Header */}
          <div className="text-center mb-6">
            <div className="flex justify-center mb-5 overflow-visible">
              <AnimatedLogo size="large" />
            </div>
            <h2 className="text-3xl font-bold text-gray-900">
              {isGuest ? 'Claim Your Account' : 'Create Account'}
            </h2>
            <p className="text-gray-500 mt-1 text-sm">
              {isGuest ? 'Upgrade your guest pass — your cart stays safe 🔒' : 'Join Notes Marketplace'}
            </p>
          </div>

          {/* Guest Pass Reminder Banner */}
          {isGuest && user?.guestTokenNo && (
            <div className="flex items-center gap-3 rounded-2xl px-4 py-3 mb-5 border" style={{ background: 'rgba(249,123,91,0.08)', borderColor: 'rgba(249,123,91,0.2)' }}>
              <FiGift className="flex-shrink-0" size={16} style={{ color: 'var(--accent)' }} />
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest" style={{ color: 'var(--accent)' }}>Your Guest Pass is being upgraded</p>
                <p className="text-gray-700 font-mono text-xs font-bold">{user.guestTokenNo}</p>
              </div>
            </div>
          )}

          {/* Toggle — only show on step 1 */}
          {step === 1 && (
            <div className="flex p-1 rounded-xl mb-6 border" style={{ background: 'rgba(0,0,0,0.04)', borderColor: 'var(--border)' }}>
              <button type="button" onClick={() => switchMethod('email')}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-all ${authMethod === 'email' ? 'text-white shadow' : 'text-gray-500 hover:text-gray-700'}`}
                style={authMethod === 'email' ? { background: 'var(--accent)' } : {}}>
                <FiMail size={14} /> Email
              </button>
              <button type="button" onClick={() => switchMethod('phone')}
                className={`flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-all ${authMethod === 'phone' ? 'text-white shadow' : 'text-gray-500 hover:text-gray-700'}`}
                style={authMethod === 'phone' ? { background: 'var(--accent)' } : {}}>
                <FiPhone size={14} /> Phone
              </button>
            </div>
          )}

          {/* Google Sign-In on step 1 */}
          {step === 1 && (
            <div className="mb-5">
              <GoogleSignInButton redirectTo={redirectTo} label="Continue with Google" />
              <div className="flex items-center gap-3 mt-4">
                <div className="flex-1 h-px bg-gray-200" />
                <span className="text-xs font-medium text-gray-400 uppercase tracking-wider">or with {authMethod}</span>
                <div className="flex-1 h-px bg-gray-200" />
              </div>
            </div>
          )}

          {/* Error */}
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-600 p-3 rounded-xl mb-4 text-sm text-center">
              {error}
              {retrying && <div className="mt-1 text-xs text-gray-400">Retrying... ({retryAttempt}/3)</div>}
            </div>
          )}

          <AnimatePresence mode="wait">

            {/* ═══ PHONE FLOW ═══ */}
            {authMethod === 'phone' && (
              <motion.div key="phone" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <div className="rounded-xl p-3 mb-5 text-center border" style={{ background: 'rgba(16,185,129,0.08)', borderColor: 'rgba(16,185,129,0.2)' }}>
                  <FiPhone className="inline mr-2" style={{ color: 'var(--mint)' }} />
                  <span className="text-emerald-700 text-xs font-medium">No OTP needed — enter your name & phone and get in! ✅</span>
                </div>

                <form onSubmit={handlePhoneRegister} className="space-y-4">
                  <div className="relative">
                    <FiUser className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
                    <input type="text" name="name" value={phoneData.name} onChange={handlePhoneDataChange}
                      disabled={loading} required
                      className="w-full pl-10 pr-4 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="Full Name" />
                  </div>

                  <div className="relative">
                    <FiPhone className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    {/* Fixed maxLength from 13 to 16 to accommodate format like +91 98765 43210 */}
                    <input type="tel" name="phone" value={phoneData.phone} onChange={handlePhoneDataChange}
                      disabled={loading} required maxLength={16}
                      className="w-full pl-10 pr-4 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="+91 98765 43210" />
                  </div>

                  <div className="relative">
                    <FiHome className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input type="text" name="college" value={phoneData.college} onChange={handlePhoneDataChange}
                      disabled={loading}
                      className="w-full pl-10 pr-4 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="College (Optional)" />
                  </div>

                  <button type="submit" disabled={loading}
                    className="w-full text-white py-4 rounded-xl font-bold transition-all disabled:opacity-50 mt-2 flex items-center justify-center gap-2 btn-accent">
                    {loading ? 'Please wait...' : <><FiPhone size={16} /> Register</>}
                  </button>
                </form>

                <p className="text-center text-gray-500 mt-5 text-sm">
                  Already have an account? <Link to="/login" className="font-bold transition-colors" style={{ color: 'var(--accent)' }}>Sign in</Link>
                </p>
              </motion.div>
            )}

            {/* ═══ EMAIL FLOW - Step 1 ═══ */}
            {authMethod === 'email' && step === 1 && (
              <motion.div key="email-step1" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <form onSubmit={handleEmailRegister} className="space-y-4">
                  <div className="relative">
                    <FiUser className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input type="text" name="name" value={formData.name} onChange={handleChange} disabled={loading}
                      className="w-full pl-10 pr-4 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="Full Name" required />
                  </div>
                  <div className="relative">
                    <FiMail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input type="email" name="email" value={formData.email} onChange={handleChange} disabled={loading}
                      className="w-full pl-10 pr-4 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="Email Address" required />
                  </div>
                  <div className="relative">
                    <FiLock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input type={showPass ? 'text' : 'password'} name="password" value={formData.password} onChange={handleChange} disabled={loading}
                      className="w-full pl-10 pr-12 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="Password" required />
                    <button type="button" onClick={() => setShowPass(!showPass)} className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white">
                      {showPass ? <FiEyeOff size={18} /> : <FiEye size={18} />}
                    </button>
                  </div>
                  {formData.password.length > 0 && (
                    <div className="flex gap-1">
                      {/* Strength bar: 1=red, 2=amber, 3=green */}
                      <div className={`h-1 flex-1 rounded-full transition-colors ${passwordStrength >= 1 ? (passwordStrength === 1 ? 'bg-red-500' : passwordStrength === 2 ? 'bg-amber-400' : 'bg-green-500') : 'bg-gray-700'}`} />
                      <div className={`h-1 flex-1 rounded-full transition-colors ${passwordStrength >= 2 ? (passwordStrength === 2 ? 'bg-amber-400' : 'bg-green-500') : 'bg-gray-700'}`} />
                      <div className={`h-1 flex-1 rounded-full transition-colors ${passwordStrength >= 3 ? 'bg-green-500' : 'bg-gray-700'}`} />
                    </div>
                  )}
                  <div className="relative">
                    <FiLock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input type={showConfirmPass ? 'text' : 'password'} name="confirmPassword" value={formData.confirmPassword} onChange={handleChange} disabled={loading}
                      className="w-full pl-10 pr-12 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="Confirm Password" required />
                    <button type="button" onClick={() => setShowConfirmPass(!showConfirmPass)} className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-500 hover:text-white">
                      {showConfirmPass ? <FiEyeOff size={18} /> : <FiEye size={18} />}
                    </button>
                  </div>
                  <div className="relative">
                    <FiHome className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-500" />
                    <input type="text" name="college" value={formData.college} onChange={handleChange} disabled={loading}
                      className="w-full pl-10 pr-4 py-3.5 rounded-xl theme-input transition-colors disabled:opacity-50"
                      placeholder="College (Optional)" />
                  </div>
                  <button type="submit" disabled={loading}
                    className="w-full text-white py-4 rounded-xl font-bold transition-all disabled:opacity-50 mt-2 btn-accent">
                    {loading ? (retrying ? `Retrying... ${retryAttempt}/3` : 'Processing...') : 'Continue →'}
                  </button>
                </form>
                <p className="text-center text-gray-500 mt-5 text-sm">
                  Already have an account? <Link to="/login" className="font-bold transition-colors" style={{ color: 'var(--accent)' }}>Sign in</Link>
                </p>
              </motion.div>
            )}

            {/* ═══ EMAIL FLOW - Step 2 (OTP) ═══ */}
            {authMethod === 'email' && step === 2 && (
              <motion.div key="email-step2" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }}>
                <div className="text-center mb-6">
                  <div className="w-16 h-16 bg-gradient-to-tr from-emerald-500 to-teal-500 rounded-2xl flex items-center justify-center mx-auto mb-4 shadow-lg">
                    <FiKey className="text-2xl text-white" />
                  </div>
                  <h3 className="text-2xl font-bold text-gray-900">Check Your Email</h3>
                  <p className="text-gray-500 mt-2 text-sm">
                    We sent a 6-digit code to<br />
                    <span className="text-gray-900 font-medium">{formData.email}</span>
                  </p>
                </div>
                <form onSubmit={handleVerify} className="space-y-6">
                  <input ref={otpInputRef} type="text" inputMode="numeric" maxLength={6} value={otp}
                    onChange={e => { setOtp(e.target.value.replace(/\D/g, '').slice(0, 6)); if (error) setError(''); }}
                    disabled={loading}
                    className="w-full text-center font-mono text-2xl py-4 rounded-xl border text-emerald-600 placeholder-gray-300 focus:outline-none transition-colors disabled:opacity-50 tracking-widest"
                    style={{ background: 'rgba(255,255,255,0.9)', borderColor: 'rgba(16,185,129,0.4)' }}
                    placeholder="000000" required />
                  <button type="submit" disabled={loading || otp.length !== 6}
                    className="w-full bg-gradient-to-r from-emerald-500 to-teal-500 text-white py-4 rounded-xl font-bold shadow-lg transition-all disabled:opacity-50">
                    {loading ? 'Verifying...' : 'Verify & Login'}
                  </button>
                  <div className="flex justify-between items-center">
                    <button type="button" onClick={goBack} className="flex items-center gap-1 text-sm text-gray-500 hover:text-gray-800 transition-colors">
                      <FiArrowLeft size={14} /> Back
                    </button>
                    <button type="button" onClick={handleResendOtp} disabled={resendCooldown > 0 || loading} className="text-sm text-gray-500 hover:text-gray-800 disabled:opacity-50 transition-colors">
                      {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend code'}
                    </button>
                  </div>
                </form>
              </motion.div>
            )}

          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  )
}
