import { describe, expect, it } from 'vitest';
import { parseConnectionCode } from './connectionCode';

const URL = 'https://script.google.com/macros/s/AKfycbx123/exec';

describe('parseConnectionCode', () => {
  it('splits the code the Sheet shows into web app URL and token', () => {
    expect(parseConnectionCode(`  ${URL}#Ab3dEf9hJk2mNp4qRs7tUv8wXy  `)).toEqual({ url: URL, token: 'Ab3dEf9hJk2mNp4qRs7tUv8wXy' });
  });

  it('keeps a token that itself contains #', () => {
    expect(parseConnectionCode(`${URL}#a#b`)).toEqual({ url: URL, token: 'a#b' });
  });

  it('refuses a URL with no token, a /dev test link, or another site', () => {
    expect(parseConnectionCode(URL)).toBeNull();
    expect(parseConnectionCode(`${URL}#`)).toBeNull();
    expect(parseConnectionCode('https://script.google.com/macros/s/AKfycbx123/dev#tok')).toBeNull();
    expect(parseConnectionCode('https://evil.example/exec#tok')).toBeNull();
  });
});
