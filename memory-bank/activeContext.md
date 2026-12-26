# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 3 tamamlandı; yalnızca 101 Okey sadeleştirmesi ve yandan alınan taş 10×/20× ceza kuralı uygulandı** — kullanıcı onayı bekleniyor.

## Son Tamamlananlar
- **Yalnızca 101 Okey (`duz-okey-son` etiketi ve ayrı commit `f8d153a`):** Düz Okey motoru, botu, testleri, ayarları, mod seçimi, `"Bitir"` alanı ve yalnızca Düz Okey'in kullandığı çekirdek yardımcılar silindi. `RuleConfig` ve `MatchRecord` yalnızca 101'e göre sadeleştirildi (`mode: "101"`).
- **Yandan Alınan Taş Cezası (10× / 20×) ve Bot Stratejisi:**
  - Atılan taş için ceza sıradaki oyuncunun turu bitince kesinleşir (tek taş = tek ceza): ilk kez açışta veya masaya işlemede `sayı × 10`, çift açışında `sayı × 20`, alınmayan/geri bırakılan işlek taşta sabit `discardIslekPenalty` (`101`), sıradaki oynamadan el biterse işlek taş cezası hemen yazılır.
  - Bitiş taşı ceza almaz; gerçek okey atma cezası aynen kalır (10× uygulanmaz); sahte okeyde yerine geçtiği taşın sayısı kullanılır.
  - `discardTenFoldPenaltyEnabled` ayar ekranından açılıp kapatılabilir (standart açık); kapalıyken işlek taş her durumda sabit tutarı yazar.
  - El sonu dökümünde nedeni ve hesabı görünür (`"Attığın 7 ile açıldı: 7 x 10 = 70"`).
  - 101 botları açmamış sıradakine yüksek canlı taş atmaktan kaçınır ve mecburen işlek taş atarken düşük sayılıyı tercih eder.
  - **6 test dosyasında 61 test yeşil** (200 ellik 101 bot testi dahil), `tsc --noEmit` ve `vite build` hatasız.

## Sonraki Adım
Kullanıcı onayından sonra `xdo` ile **Aşama 4** (101 Okey PeerJS eşler arası ağ + yürütücü + kopyalama + kopma/devir/mola/oylama + IndexedDB `mode: "101"` maç kaydı ve senkronizasyon) geliştirilecek.
