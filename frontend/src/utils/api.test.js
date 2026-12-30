import { getBaseUrl, API_BASE_URL, syncToken } from './api';

describe('api utils', () => {
  afterEach(() => {
    localStorage.clear();
    syncToken(null);
  });

  test('getBaseUrl always ends with /api', () => {
    const url = getBaseUrl();
    expect(url.endsWith('/api')).toBe(true);
    expect(url.endsWith('/api/api')).toBe(false);
  });

  test('API_BASE_URL never ends with /api or trailing slash', () => {
    expect(API_BASE_URL.endsWith('/api')).toBe(false);
    expect(API_BASE_URL.endsWith('/')).toBe(false);
  });

  test('syncToken persists and clears token in localStorage', () => {
    syncToken('test-token-value');
    expect(localStorage.getItem('token')).toBe('test-token-value');

    syncToken(null);
    expect(localStorage.getItem('token')).toBeNull();
  });
});
