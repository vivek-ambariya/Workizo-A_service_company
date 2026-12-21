import axios from 'axios';

const defaultHost = typeof window !== 'undefined' ? window.location.hostname : '127.0.0.1';
const FALLBACK_API_ORIGIN = `http://${defaultHost}:8000`;
const configuredApiOrigin = import.meta.env.VITE_API_ORIGIN?.replace(/\/$/, '');

export const API_ORIGIN = configuredApiOrigin || FALLBACK_API_ORIGIN;
export const API_BASE_URL = `${API_ORIGIN}/api/`;

export const buildMediaUrl = (path) => {
  if (!path) return '';
  if (/^https?:\/\//i.test(path)) return path;
  return `${API_ORIGIN}${path}`;
};

export const buildApiUrl = (path) => {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_ORIGIN}${normalizedPath}`;
};

export const buildWsUrl = (path, query = '') => {
  const wsOrigin = API_ORIGIN.replace(/^http/i, 'ws');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${wsOrigin}${normalizedPath}${query}`;
};

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request Interceptor: Attach JWT Token & Normalize URLs
api.interceptors.request.use(
  (config) => {
    // Normalize URL to prevent duplicate '/api/' prefix when combined with baseURL
    if (config.url) {
      if (config.url.startsWith('/api/')) {
        config.url = config.url.substring(5);
      } else if (config.url.startsWith('api/')) {
        config.url = config.url.substring(4);
      }
    }

    const token = localStorage.getItem('access_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// Auth endpoints return 401 for bad credentials, not for an expired token
const AUTH_URL_PATTERN = /accounts\/(login|register|refresh|logout)\/|auth\/google-login\//;

// Share a single in-flight refresh between concurrent 401s
let refreshPromise = null;
const refreshAccessToken = (refreshToken) => {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(buildApiUrl('/api/accounts/refresh/'), { refresh: refreshToken })
      .then((response) => {
        const { access, refresh } = response.data;
        localStorage.setItem('access_token', access);
        // Refresh tokens rotate; the old one is blacklisted
        if (refresh) localStorage.setItem('refresh_token', refresh);
        return access;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
};

// Response Interceptor: Auto Token Refresh on 401
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;

    // Check if error is 401 and not already retried
    if (
      error.response &&
      error.response.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !AUTH_URL_PATTERN.test(originalRequest.url || '')
    ) {
      originalRequest._retry = true;
      const refreshToken = localStorage.getItem('refresh_token');

      if (refreshToken) {
        try {
          // Attempt token refresh
          const access = await refreshAccessToken(refreshToken);

          // Retry original request with new token
          originalRequest.headers.Authorization = `Bearer ${access}`;
          return api(originalRequest);
        } catch (refreshError) {
          // Only clear session and redirect if the server explicitly rejected the token (400, 401, 403)
          if (refreshError.response && [400, 401, 403].includes(refreshError.response.status)) {
            localStorage.removeItem('access_token');
            localStorage.removeItem('refresh_token');
            localStorage.removeItem('user');
            window.location.href = '/';
          }
          return Promise.reject(refreshError);
        }
      }
    }
    return Promise.reject(error);
  }
);

export default api;
