import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import API, { syncToken } from '../utils/api';

const AuthContext = createContext();

const makeLocalGuest = () => ({
  _id: 'guest_' + Math.random().toString(36).substring(2, 10),
  name: 'Guest Explorer',
  role: 'guest',
  isGuest: true,
});

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(() => {
    try {
      const cached = localStorage.getItem('user');
      if (cached) return JSON.parse(cached);
    } catch { /* ignore corrupt cache */ }
    return makeLocalGuest();
  });
  const [loading, setLoading] = useState(true);
  const initInFlightRef = useRef(false);

  const createLocalGuestFallback = useCallback(() => {
    const fallback = makeLocalGuest();
    localStorage.setItem('user', JSON.stringify(fallback));
    setUser(fallback);
    return fallback;
  }, []);

  const initializeSession = useCallback(async () => {
    // Guard against React 18 StrictMode double-init creating duplicate DB guest docs
    if (initInFlightRef.current) return;
    initInFlightRef.current = true;

    try {
      const token = localStorage.getItem('token');

      if (!token) {
        try {
          const { data } = await API.post('/auth/guest-init', {}, { timeout: 10000 });
          if (data?.success && data.token && data.user) {
            syncToken(data.token);
            localStorage.setItem('user', JSON.stringify(data.user));
            setUser(data.user);
          } else {
            createLocalGuestFallback();
          }
        } catch (err) {
          console.warn('Guest session creation using local fallback:', err.message);
          createLocalGuestFallback();
        }
      } else {
        syncToken(token);
        try {
          const { data } = await API.get('/auth/me');
          const freshUser = data.user || data;
          localStorage.setItem('user', JSON.stringify(freshUser));
          setUser(freshUser);
        } catch (err) {
          // Only drop session if token is genuinely invalid (401/403), not on brief network hiccup
          if (err?.status === 401 || err?.status === 403) {
            syncToken(null);
            localStorage.removeItem('user');
            createLocalGuestFallback();
          }
        }
      }
    } finally {
      initInFlightRef.current = false;
      setLoading(false);
    }
  }, [createLocalGuestFallback]);

  useEffect(() => {
    initializeSession();
  }, [initializeSession]);

  const login = useCallback((responseData) => {
    let userData, token;
    if (responseData.user && responseData.token) {
      userData = responseData.user;
      token = responseData.token;
    } else if (responseData._id && responseData.token) {
      const { token: authToken, ...userInfo } = responseData;
      userData = userInfo;
      token = authToken;
    } else {
      throw new Error('Invalid auth response format');
    }

    syncToken(token);
    localStorage.setItem('user', JSON.stringify(userData));
    setUser(userData);
  }, []);

  const logout = useCallback(() => {
    syncToken(null);
    localStorage.removeItem('user');
    setUser(null);
    setTimeout(() => initializeSession(), 300);
  }, [initializeSession]);

  const updateUser = useCallback((updatedData) => {
    setUser((prev) => {
      const merged = { ...prev, ...updatedData };
      localStorage.setItem('user', JSON.stringify(merged));
      return merged;
    });
  }, []);

  const isGuest = user?.role === 'guest' || user?.isGuest === true;

  return (
    <AuthContext.Provider value={{
      user,
      setUser,
      loading,
      login,
      logout,
      updateUser,
      isGuest,
      initializeSession,
    }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
};
