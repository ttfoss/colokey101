# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 3 kapatıldı.** Aşama 4'e geçmek için hazır (`xdo` bekleniyor).

## Aşama 3 Son Kapanış Özeti
- **Yalnızca 101 Okey (`duz-okey-son` etiketi ve commit `f8d153a`):** Düz Okey motoru, botu, testleri, ayarları, mod seçimi, `"Bitir"` alanı ve yalnızca Düz Okey'in kullandığı çekirdek yardımcılar silindi. `RuleConfig` ve `MatchRecord` yalnızca 101'e göre sadeleştirildi (`mode: "101"`).
- **Yandan Alınan Taş Cezası (10× / 20×) ve Bot Stratejisi (commit `62055a4`):**
  - Ceza sıradaki oyuncunun turu bitince kesinleşir (tek taş = tek ceza): ilk kez açışta veya masaya işlemede `sayı × 10`, çift açışında `sayı × 20`, alınmayan/geri bırakılan işlek taşta sabit `discardIslekPenalty`, sıradaki oynamadan el biterse işlek taş cezası hemen yazılır. Bitiş taşı ceza almaz; gerçek okey atma cezası aynen kalır; sahte okeyde yerine geçtiği taşın sayısı kullanılır.
  - `discardTenFoldPenaltyEnabled` ayardan açılıp kapatılabilir (standart açık); el sonu dökümünde nedeni ve hesabı görünür (`"Attığın 7 ile açıldı: 7 x 10 = 70"`). Botlar taş atarken bunu hesaba katar.
- **Ayar Ekranı Son Düzenlemesi:** İlk seri/çift açış barajları ayar ekranından kaldırıldı (standart `101` / `5` sabit); tüm sayısal ayarlar elle sayı girişi olmadan `−` / `+` düğmeli adımlayıcıya dönüştürüldü.
- **Doğrulama:** **6 test dosyasında 61 test yeşil** (200 ellik 101 bot testi ve sürükleme izolasyonu testi dahil), `tsc --noEmit` ve `vite build` hatasız.

## Sonraki Adım
`xdo` ile **Aşama 4** (101 Okey PeerJS eşler arası ağ + arka plan yürütücüsü + sürüm/özet kopyalama + kopma/devir/mola/oylama + IndexedDB `mode: "101"` maç kaydı ve P2P senkronizasyon) başlatılacak.
