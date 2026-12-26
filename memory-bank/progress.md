# İlerleme Durumu (Progress)

## Aşamalar (Madde 33)
- [x] **Aşama 1:** Ortak taş mantığı + `RuleConfig` + maç sonucu tipi + Düz Okey kuralları, testleriyle
- [x] **Aşama 2:** 101 Okey kuralları ve puanlama, testleriyle
- [x] **Aşama 3:** Arayüz + ayar ekranı + botlar (tek cihazda iki mod), testleriyle
- [ ] **Aşama 4:** Çok oyunculu bağlantı (PeerJS eşler arası ağ + yürütücü + kopyalama) + maç kaydı (IndexedDB & senkronizasyon)
- [ ] **Aşama 5:** Leaderboard, karşılaşma ekranı ve grafik

## Tamamlananlar
- Tüm 33 kural, gerçek okey masası arayüz kararları ve 4. aşama eşler arası yürütücü kuralları Memory Bank'e işlendi.
- Aşama 1 (`src/core`, `src/config`, `src/match`, `src/modes/duz-okey`) ve Aşama 2 (`src/modes/okey-101`, standart katlamalı açık) tamamlandı.
- Aşama 3 (`src/ui`, `src/ai`, `index.html`, `src/main.ts`, `tests/ui-helpers.test.ts`, `tests/bots.test.ts`) tamamlandı; 6 test dosyasında 61 test (her mod için 200'er ellik bot testleri dahil) yeşil, `tsc --noEmit` ve `vite build` hatasız.

## Bilinen Sorunlar / Notlar
- Node.js v22.14.0 kullanıcı dizinine (`~/.local/node/bin`) kuruldu.
- Çalışma dizinindeki önceden var olan `README.md` (Fedora kurulum notu) dokunulmadan bırakıldı.
