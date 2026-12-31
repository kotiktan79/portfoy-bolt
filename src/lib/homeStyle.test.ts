import { describe, expect, it } from 'vitest';
import { readHomeStyle } from './homeStyle';

describe('ana sayfa stil seçimi', () => {
  it('sorgu parametresinden a2, b ve c okur', () => {
    expect(readHomeStyle('?stil=a2')).toBe('a2');
    expect(readHomeStyle('?stil=b')).toBe('b');
    expect(readHomeStyle('?stil=c')).toBe('c');
    expect(readHomeStyle('?stil=karanlik')).toBe('b');
  });
});
