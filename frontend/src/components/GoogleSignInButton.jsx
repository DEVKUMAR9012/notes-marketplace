import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import API, { syncToken } from '../utils/api';

const CLIENT_ID = process.env.REACT_APP_GOOGLE_CLIENT_ID;

const isConfigured =
  typeof CLIENT_ID === 'string' &&
  CLIENT_ID.trim().length > 10 &&
  CLIENT_ID.includes('.apps.googleusercontent.com');

export default function GoogleSignInButton({
  redirectTo = '/',
  label = 'Continue with Google',
  onSuccess,
}) {
  const { login, user, isGuest } = useAuth();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [gsiReady, setGsiReady] = useState(() => Boolean(window.google?.accounts?.id));
  const buttonRef = useRef(null);

  const handleCredential = useCallback(
    async (response) => {
      if (!response?.credential) return;
      setLoading(true);
      setError('');
      try {
        const hasRealGuestSession =
          isGuest &&
          user?._id &&
          /^[0-9a-fA-F]{24}$/.test(String(user._id)) &&
          Boolean(localStorage.getItem('token'));

        const payload = {
          credential: response.credential,
          ...(hasRealGuestSession ? { guestId: user._id } : {}),
        };
        const { data } = await API.post('/auth/google-one-tap', payload);
        syncToken(data.token);
        localStorage.setItem('user', JSON.stringify(data.user));
        login(data);
        if (onSuccess) {
          onSuccess(data);
        } else {
          navigate(data.isNewUser ? '/profile' : redirectTo, { replace: true });
        }
      } catch (err) {
        setError(err?.message || err?.response?.data?.message || 'Google sign-in failed. Try again.');
      } finally {
        setLoading(false);
      }
    },
    [login, navigate, isGuest, user, redirectTo, onSuccess]
  );

  const renderGoogleButton = useCallback(() => {
    if (!isConfigured || !buttonRef.current || !window.google?.accounts?.id) return;
    window.google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: handleCredential,
      use_fedcm_for_prompt: false,
    });
    buttonRef.current.innerHTML = '';
    const hostWidth = Math.min(360, Math.max(240, buttonRef.current.parentElement?.offsetWidth || 320));
    window.google.accounts.id.renderButton(buttonRef.current, {
      type: 'standard',
      theme: 'outline',
      size: 'large',
      text: 'continue_with',
      shape: 'pill',
      logo_alignment: 'left',
      width: String(hostWidth),
    });
  }, [handleCredential]);

  useEffect(() => {
    if (!isConfigured) return;
    if (window.google?.accounts?.id) {
      setGsiReady(true);
      return;
    }
    const onReady = () => setGsiReady(true);
    window.addEventListener('google-gsi-ready', onReady);
    // Fallback poll in case GSI loaded before listener attached
    const poll = setInterval(() => {
      if (window.google?.accounts?.id) {
        setGsiReady(true);
        clearInterval(poll);
      }
    }, 250);
    const stopPoll = setTimeout(() => clearInterval(poll), 10000);
    return () => {
      window.removeEventListener('google-gsi-ready', onReady);
      clearInterval(poll);
      clearTimeout(stopPoll);
    };
  }, []);

  useEffect(() => {
    if (gsiReady) renderGoogleButton();
  }, [gsiReady, renderGoogleButton]);

  if (!isConfigured) {
    return (
      <button
        type="button"
        disabled
        className="w-full flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl border border-gray-200 bg-gray-50 text-gray-500 text-sm font-medium cursor-not-allowed"
      >
        <GoogleG opacity={0.6} />
        <span>Google Sign-In not configured</span>
      </button>
    );
  }

  return (
    <div className="w-full">
      {!gsiReady && (
        <div className="w-full h-11 rounded-full border border-gray-200 bg-white/80 flex items-center justify-center gap-2.5 text-sm font-medium text-gray-600 animate-pulse">
          <GoogleG opacity={0.65} />
          <span>{label}</span>
        </div>
      )}

      <div
        className="relative flex justify-center w-full"
        style={{ display: gsiReady ? 'flex' : 'none' }}
      >
        <div
          ref={buttonRef}
          className={`flex justify-center w-full min-h-[44px] transition-opacity ${loading ? 'opacity-50 pointer-events-none' : 'opacity-100'}`}
        />
        {loading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <span className="w-5 h-5 border-2 border-orange-500/30 border-t-orange-500 rounded-full animate-spin" />
          </div>
        )}
      </div>

      {error && (
        <p className="mt-2 text-xs text-red-500 text-center">{error}</p>
      )}
    </div>
  );
}

function GoogleG({ opacity = 1 }) {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" style={{ opacity, flexShrink: 0 }}>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
