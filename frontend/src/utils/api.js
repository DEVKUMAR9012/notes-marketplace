import axios from 'axios';

const TIMEOUT = parseInt(process.env.REACT_APP_API_TIMEOUT || '60000', 10);

// Ensure baseURL ends with /api
export const getBaseUrl = () => {
  let url = process.env.REACT_APP_API_URL || 'http://localhost:5000';
  if (url.endsWith('/')) url = url.slice(0, -1);
  if (!url.endsWith('/api')) url += '/api';
  return url;
};

export const API_BASE_URL = (() => {
  let url = process.env.REACT_APP_API_URL || 'http://localhost:5000';
  if (url.endsWith('/')) url = url.slice(0, -1);
  if (url.endsWith('/api')) url = url.slice(0, -4);
  return url;
})();

const RETRY_CONFIG = {
  maxRetries: 2,
  initialDelay: 1500,
  maxDelay: 6000,
  backoffMultiplier: 2,
};

const API = axios.create({
  baseURL: getBaseUrl(),
  timeout: TIMEOUT,
  withCredentials: true,
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PUBLIC_AUTH_PATHS = ['/login', '/register', '/verify-otp'];

// Request interceptor — attach Bearer token
API.interceptors.request.use(
  (req) => {
    const token = localStorage.getItem('token');
    if (token) {
      req.headers.Authorization = `Bearer ${token}`;
    }
    return req;
  },
  (error) => Promise.reject(error)
);

// Response interceptor — retry ONLY idempotent GET/HEAD requests on transient errors
API.interceptors.response.use(
  (response) => response,
  async (error) => {
    const { response, code, message, config } = error;
    const method = (config?.method || '').toLowerCase();
    const isIdempotent = method === 'get' || method === 'head';
    const isCanceled = axios.isCancel(error) || code === 'ERR_CANCELED';

    if (isCanceled) {
      return Promise.reject(error);
    }

    // Track retry count directly on config (fixes infinite retry loop bug)
    const currentRetries = config?._retryCount || 0;
    const isTransient = code === 'ECONNABORTED' || code === 'ECONNREFUSED' || !response;

    if (config && isIdempotent && isTransient && currentRetries < RETRY_CONFIG.maxRetries) {
      config._retryCount = currentRetries + 1;
      const delay = Math.min(
        RETRY_CONFIG.initialDelay * Math.pow(RETRY_CONFIG.backoffMultiplier, currentRetries),
        RETRY_CONFIG.maxDelay
      );
      await sleep(delay);
      return API.request(config);
    }

    const url = config?.url || '';
    const isAuthEndpoint =
      url.includes('/auth/guest-init') ||
      url.includes('/auth/convert-guest') ||
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/verify-email') ||
      url.includes('/auth/phone-login') ||
      url.includes('/auth/phone-register') ||
      url.includes('/auth/resume-guest') ||
      url.includes('/auth/reset-password') ||
      url.includes('/auth/forgot-password');

    // Only redirect on 401 when user actually had a token & isn't already on auth pages
    if (response?.status === 401 && !isAuthEndpoint) {
      const hadToken = Boolean(config?.headers?.Authorization || localStorage.getItem('token'));
      const onPublicAuthPage = PUBLIC_AUTH_PATHS.includes(window.location.pathname);
      if (hadToken) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        delete API.defaults.headers.common['Authorization'];
        if (!onPublicAuthPage) {
          window.location.href = '/login';
        }
      }
      const err = new Error(response.data?.message || 'Your session has expired. Please login again.');
      err.status = 401;
      err.response = response;
      return Promise.reject(err);
    }

    if (code === 'ECONNABORTED') {
      const err = new Error('Server is waking up, please wait a moment and try again.');
      err.status = 0;
      return Promise.reject(err);
    }

    if (!response) {
      const err = new Error('Network error. Please check your internet connection.');
      err.status = 0;
      return Promise.reject(err);
    }

    // Preserve actual backend message, status, code, and response object
    const backendMessage = response.data?.message || response.data?.error || message || 'An error occurred. Please try again.';
    const err = new Error(backendMessage);
    err.status = response.status;
    err.code = response.data?.code;
    err.response = response;
    return Promise.reject(err);
  }
);

export const warmupServer = async () => {
  const maxAttempts = 3;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      await axios.get(`${getBaseUrl()}/health`, { timeout: 8000 });
      return true;
    } catch {
      if (i < maxAttempts - 1) {
        await sleep(2000);
      }
    }
  }
  return false;
};

export const syncToken = (token) => {
  if (token) {
    localStorage.setItem('token', token);
    API.defaults.headers.common['Authorization'] = `Bearer ${token}`;
  } else {
    localStorage.removeItem('token');
    delete API.defaults.headers.common['Authorization'];
  }
};

export default API;
