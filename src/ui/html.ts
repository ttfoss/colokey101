/**
 * Kullanıcı veya uzak eş kaynaklı metinleri innerHTML içine yerleştirmeden önce
 * HTML özel karakterlerinden arındırır (XSS koruması).
 */
export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
