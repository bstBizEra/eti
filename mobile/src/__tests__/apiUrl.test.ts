import { checkApiUrl, InsecureApiUrlError, requestBaseUrl } from '../api';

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

  it('requests use the configured URL only when the guard allows it', () => {
    expect(() => requestBaseUrl(false, 'http://api.example.test')).toThrow(InsecureApiUrlError);
    expect(requestBaseUrl(true, 'http://api.example.test')).toBe('http://api.example.test');
    expect(requestBaseUrl(false, 'https://api.example.test/')).toBe('https://api.example.test');
  });
});
