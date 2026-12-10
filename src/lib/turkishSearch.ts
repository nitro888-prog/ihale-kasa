/**
 * Türkçe Büyük/Küçük Harf ve Arama Eşleştirme Yardımcıları
 *
 * JavaScript'teki standart .toLowerCase(), İngilizce/Unicode kuralı uyguladığı için
 * 'İ' karakterini 'i\u0307' (noktalı combining char) olarak dönüştürür ve 'I' karakterini
 * 'ı' yerine 'i' yapar. Bu modül Türkçe alfabe kurallarına göre birebir eşleşme sağlar.
 */

export function trLower(value: string | null | undefined): string {
  if (!value) return '';
  return String(value)
    .normalize('NFC')
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLocaleLowerCase('tr-TR')
    .replace(/\u0307/g, '');
}

export function trUpper(value: string | null | undefined): string {
  if (!value) return '';
  return String(value)
    .normalize('NFC')
    .replace(/i/g, 'İ')
    .replace(/ı/g, 'I')
    .toLocaleUpperCase('tr-TR');
}

export function normalizeTurkishSearch(value: string | null | undefined): string {
  return trLower(value).replace(/\s+/g, ' ').trim();
}

export function trIncludes(
  haystack: string | null | undefined,
  query: string | null | undefined
): boolean {
  const q = normalizeTurkishSearch(query);
  if (!q) return true;
  const target = normalizeTurkishSearch(haystack);
  if (!target) return false;
  return target.includes(q);
}

export function trEquals(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  return normalizeTurkishSearch(a) === normalizeTurkishSearch(b);
}
