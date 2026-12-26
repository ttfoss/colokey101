# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 3 tamamlandı** — kullanıcı onayı bekleniyor.

## Aşama 3'te Tamamlananlar
- **Kural Güncellemesi:** `STANDARD_OKEY_101_CONFIG.katlamali = true` standart yapıldı; `tests/config-and-match.test.ts` ve `tests/okey-101.test.ts` (`135 → 136`, `5 çift → 6 çift`) güncellendi.
- **El Sonu Satır Satır Açıklama Motor Yardımcıları:** `buildOkey101HandBreakdown` (`src/modes/okey-101/scoring.ts`) ve `buildDuzOkeyHandBreakdown` (`src/modes/duz-okey/engine.ts`) eklendi; arayüzde kural hesabı tekrar yazılmadı.
- **Sabit 1280×720 Gerçek Okey Masası Arayüzü (`src/ui/`):**
  - `theme.ts` & `styles.css`: Kilitli taş renkleri (`A/B/C/D` ve `▲/●/■/★`), `#24384A` masa, gerçek okey kalın altın şerit (iç/dış ince koyu çizgi), büyük siyah yonca benzeri sahte okey motifi, kırmızı-yeşil renk körü uyumlu arayüz, yatay mobil & dikey `"Telefonu yatay çevir"` uyarısı, hover titremesiz CSS.
  - `stage.ts`: Orantılı `1280×720` ölçekleme ve `clientToStage` koordinat dönüştürücü.
  - `rackLogic.ts`: 2×15 ıstaka yönetimi, seçilen sırayla blok yapan tek `"Diz"` düğmesi, boşluksuz soldan sağa DP per/çift tarama (`scanRackMeldsInOrder`, `scanRackPairsInOrder` — en çok taş → en yüksek puan, boş yuva böler, üst/alt satır ayrık).
  - `tableLayout.ts`: 4 yönlü açılan per alanları ve kaydırmasız per paneli için otomatik taş boyutlandırma (`48px → 32px` ve panelde tam sığdırma).
  - `backGuard.ts`: History API geri tuşu koruması (oda linkini bozmaz, en üst katmanı kapatır, art arda basmaya dayanıklı, `beforeunload` destekli).
  - `settingsStore.ts`, `settingsModal.ts`, `lobbyView.ts`, `sound.ts`: Madde 24 ayar ekranı (tüm kural/puanlar, adla kayıt, JSON dışa/içe aktarım, standarda dönüş, `"Sıralama dışı"` etiketi, oyun sırasında kilit, harf/sembol ve sıra sesi ayarları) ve lobi ekranı.
  - `gameApp.ts`: Tek cihazda 1 insan + 3 bot için tam 101 Okey ve Düz Okey oynanışı (rakip ıstaka ahşap şeritleri, köşelerde yalnızca atılan taşlar, sekmeli kaydırmasız per paneli, otomatik/çift-uçlu `"İşle"`, Pointer Events sürükleme + dokunma, 1–2 sn bot bekleme, satır satır el sonu ve maç sonu özeti).
- **Botlar (`src/ai/`):**
  - `duzOkeyBot.ts` ve `okey101Bot.ts`: Yalnızca kendi ellerini ve açık masa bilgisini kullanan, geçersiz hamle üretmeyen botlar (101 botu açar, işler, okey alır ve cezalı taş atmaktan kaçınır).
- **Testler:** `tests/ui-helpers.test.ts` (boşluksuz iki per, bitişik fazlalık taş, okeyli per, boşluksuz 11 çift, birden fazla ayırma, `"Diz"`, otomatik boyut, art arda geri tuşu) ve `tests/bots.test.ts` (Düz Okey 200 el + 101 Okey 200 el arayüzsüz takılmama ve 106 taş korunum testi) dahil **6 test dosyasında 61 test yeşil**, `tsc --noEmit` ve `vite build` hatasız.

## Sonraki Adım
Kullanıcı onayından sonra `xdo` ile **Aşama 4** (PeerJS eşler arası ağ + arka plan yürütücüsü + sürüm/özet kopyalama + kopma/devir/mola/oylama + IndexedDB maç kaydı ve senkronizasyon) geliştirilecek.
