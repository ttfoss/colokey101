# İlerleme Durumu (Progress)

## Aşamalar (Madde 33)
- [x] **Aşama 1:** Ortak taş mantığı + `RuleConfig` + maç sonucu tipi + Düz Okey kuralları, testleriyle
- [x] **Aşama 2:** 101 Okey kuralları ve puanlama, testleriyle
- [x] **Aşama 3:** Arayüz + ayar ekranı + botlar (tek cihazda iki mod) + oynanış/kural düzeltmeleri, testleriyle
- [ ] **Aşama 4:** Çok oyunculu bağlantı (PeerJS eşler arası ağ + yürütücü + kopyalama) + maç kaydı (IndexedDB & senkronizasyon)
- [ ] **Aşama 5:** Leaderboard, karşılaşma ekranı ve grafik

## Tamamlananlar
- Tüm kurallar, gerçek okey masası arayüz kararları (çift işleme, okey çaldırma cezası, 101'lik ceza stepper ayarları, 101'de 12-13-1 standart açık, ceza hariç sıralama dışı, katmanlı sürükleme izolasyonu) ve 4. aşama eşler arası yürütücü kuralları Memory Bank'e işlendi.
- Aşama 1–3 tamamlandı; **7 test dosyasında 67 test** (bot hamlesi sırasında sürükleme testi ve her mod için 200'er ellik bot testleri dahil) yeşil, `tsc --noEmit` ve `vite build` hatasız.

## Bilinen Sorunlar / Notlar
- Node.js v22.14.0 kullanıcı dizinine (`~/.local/node/bin`) kuruldu.
- Çalışma dizinindeki önceden var olan `README.md` (Fedora kurulum notu) dokunulmadan bırakıldı.
