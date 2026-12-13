import { checkApiUrl, InsecureApiUrlError, requestBaseUrl } from '../api';

const mockExtra: Record<string, unknown> = { apiUrl: 'http://localhost:4180' };
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra: mockExtra } } }));

// S9 (13 Dec 2026 retest): a release build refuses a non-https API URL; plain http is for
// development builds (__DEV__) and the local synthetic API only.
describe('API URL guard', () => {
  it('accepts https in any build', () => {
    expect(checkApiUrl('https://api.example.test', false)).toBe('https://api.example.test');
    expect(checkApiUrl('https://api.example.test/', true)).toBe('https://api.example.test');
  });

  it('accepts http only in a development build', () => {
    expect(checkApiUrl('http://localhost:4180', true)).toBe('http://localhost:4180');
    expect(checkApiUrl('http://192.0.2.10:4180', false)).toBeNull();
    expect(checkApiUrl('http://localhost:4180', false)).toBeNull();
  });

  it('refuses other schemes, credentials in the URL and unparsable values', () => {
    expect(checkApiUrl('ftp://api.example.test', true)).toBeNull();
    expect(checkApiUrl('https://user:pass@api.example.test', false)).toBeNull();
    expect(checkApiUrl('api.example.test', true)).toBeNull();
    expect(checkApiUrl('', true)).toBeNull();
  });

  it('requests throw before any network call or token read in a release build', () => {
    const before = mockExtra.apiUrl;
    try {
      mockExtra.apiUrl = 'http://api.example.test';
      expect(() => requestBaseUrl(false)).toThrow(InsecureApiUrlError);
      expect(requestBaseUrl(true)).toBe('http://api.example.test');
      mockExtra.apiUrl = 'https://api.example.test';
      expect(requestBaseUrl(false)).toBe('https://api.example.test');
    } finally {
      mockExtra.apiUrl = before;
    }
  });
});
