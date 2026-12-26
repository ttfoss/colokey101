# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 3 tamamlandı ve oynanış geri bildirimleri/kural güncellemeleri uygulandı** — kullanıcı onayı bekleniyor.

## Aşama 3 ve Son Güncellemelerde Tamamlananlar
- **Geri Al Kaldırıldı & Yandan Geri Bırakma:** `"Geri al"` düğmesi tamamen kaldırıldı; desteden çekilen taş geri konamıyor. Yandan alınıp kullanılamayan taş sol alt köşeye geri sürüklenip (veya seçilip dokunularak) bırakılınca o tur yapılan açış/işlemeler eski ıstaka dizilimi korunarak ele dönüyor, desteden çekiliyor ve aynı tur tekrar yandan alınamıyor.
- **Çift İşleme (`pairLayoffEnabled`, standart açık):** Seri/grupla açmış oyuncu (ve botlar) elindeki geçerli bir çifti çift açmış oyuncunun alanına işleyebilir (`layoff_pair_to_pairs_player`); kendi adına çift açmış sayılmaz, çarpanı değişmez, yandan alınan taş kullanılmış sayılır. Ayar ekranından açılıp kapatılabilir.
- **Okey Çaldırma Cezası (`okeyStolenPenalty`) & 101'lik Ceza Stepper Ayarları:** Masadaki per/çiftten başka bir oyuncunun koyduğu okeyi alan oyuncuya değil, o okeyi masaya koyan oyuncuya sabit ceza yazılır (kendi okeyini geri alana ve eşli oyunda eşinin okeyini alana ceza yok). İşlek taş atma, okey atma ve okey çaldırma cezalarının her biri ayar ekranında yalnızca `−` / `+` düğmeleriyle `Kapalı, 101, 202 .. 1010` arasında değişir; her ihlalde seçili tutar büyümeden ve çarpansız eklenir, el sonu dökümünde her ceza ayrı satırda görünür.
- **12-13-1 Standart Açık (101 Okey):** `STANDARD_OKEY_101_CONFIG.allowWrap12131 = true` (`12-13-1 = 26`, `13-1-2` geçersiz, 13 ile biten seriye 1 işlenir ve işlek taş sayılır).
- **Sıralama Dışı Kuralı:** Yalnızca ceza ayarları (veya eşli/eşsiz tercihi) değiştiğinde maç yine standart (sıralamaya dahil) sayılır; diğer herhangi bir kural değişimi `"Sıralama dışı"` işaretlenir.
- **Istaka & Sürükleme Katman İzolasyonu:** `gameApp.ts` 4 ayrı katmana (`tableLayer`, `rackLayer`, `overlayLayer`, `dragLayer`) ayrıldı. Bot hamlelerinde yalnızca masa ve sıra göstergesi güncelleniyor; ıstaka DOM'u yeniden çizilmiyor, aktif sürükleme kesilmiyor ve `pointercancel`/`blur` anında taş eski yuvasına dönüyor.
- **Testler:** `tests/drag-during-bot-turn.test.ts` (bot hamlesi sırasında sürükleme kesilmeme ve `pointercancel` testi), `tests/okey-101.test.ts` (yeni kuralların tümü), `tests/config-and-match.test.ts` (ceza hariç sıralama dışı testi), `tests/ui-helpers.test.ts` ve `tests/bots.test.ts` (200 Düz Okey + 200 101 Okey bot eli) dahil **7 test dosyasında 67 test yeşil**, `tsc --noEmit` ve `vite build` hatasız.

## Sonraki Adım
Kullanıcı onayından sonra `xdo` ile **Aşama 4** (PeerJS eşler arası ağ + arka plan yürütücüsü + sürüm/özet kopyalama + kopma/devir/mola/oylama + IndexedDB maç kaydı ve senkronizasyon) geliştirilecek.
