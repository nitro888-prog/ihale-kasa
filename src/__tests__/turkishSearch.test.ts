import { describe, expect, it } from 'vitest';
import { trEquals, trIncludes, trLower, trUpper } from '../lib/turkishSearch';

describe('Turkish case-insensitive search helpers', () => {
  it('matches İ/i correctly without combining-dot mismatch', () => {
    expect(trLower('DENİZ KUVVETLERİ')).toBe('deniz kuvvetleri');
    expect(trIncludes('DENİZ KUVVETLERİ KOMUTANLIĞI', 'deniz')).toBe(true);
    expect(trIncludes('Bakım İhalesi 2026', 'ihale')).toBe(true);
    expect(trIncludes('bakım ihalesi', 'İHALE')).toBe(true);
  });

  it('matches I/ı correctly under Turkish orthography', () => {
    expect(trLower('IŞIK SİSTEMLERİ')).toBe('ışık sistemleri');
    expect(trIncludes('IŞIK SİSTEMLERİ A.Ş.', 'ışık')).toBe(true);
    expect(trIncludes('ışık sistemleri', 'IŞIK')).toBe(true);
    expect(trIncludes('ISPARTA BELEDİYESİ', 'ısparta')).toBe(true);
    expect(trIncludes('ISPARTA BELEDİYESİ', 'izmir')).toBe(false);
  });

  it('handles NFC/NFD decomposed combining dots (i + \\u0307) safely', () => {
    const decomposed = 'DENI\u0307Z';
    expect(trIncludes(decomposed, 'deniz')).toBe(true);
  });

  it('handles trEquals and trUpper accurately', () => {
    expect(trEquals('  Tiniatech İhale   A.Ş. ', 'tiniatech ihale a.ş.')).toBe(true);
    expect(trUpper('izmir ısparta')).toBe('İZMİR ISPARTA');
  });
});
