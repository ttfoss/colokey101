# İlerleme Durumu (Progress)

## Aşamalar (Madde 33)
- [x] **Aşama 1:** Ortak taş mantığı + `RuleConfig` + maç sonucu tipi, testleriyle
- [x] **Aşama 2:** 101 Okey kuralları ve puanlama, testleriyle
- [x] **Aşama 3:** 101 Okey arayüz + ayar ekranı + botlar (tek cihazda 1 insan + 3 bot) + oynanış/kural düzeltmeleri, testleriyle
- [x] **Aşama 4:** 101 Okey çok oyunculu bağlantı (PeerJS eşler arası ağ + yürütücü + kopyalama) + maç kaydı (`mode: "101"`, IndexedDB & senkronizasyon)
- [ ] **Aşama 5:** 101 Okey leaderboard (bireysel + takım + `"Botlara karşı"` sekmesi), karşılaşma ekranı ve net puan grafiği

## Tamamlananlar
- PeerJS tam eşler arası ağ, arka plan yürütücüsü + devir, SHA-256 + 106 taş bütünlük doğrulaması, 1 eş onaylı (ACK) kopyalama, split-brain koruması ve bozuk kopya kurtarma (tümü bozuksa önceki puanlarla el yeniden dağıtma) tamamlandı.
- Kopma duraklatması (ekran kilidi/uygulama değişimi dahil), 60 sn sonra `"Botla devam"` çoğunluk oylaması, mola, koltuk devralma ((a)/(b) puan seçimi, eşli takım kredisi, baştan bot koltuğu istatistik dışı, `"Masa dolu"`), kalıcı profil (`playerId`), `IndexedDbMatchStore` (`mode: "101"`), JSON yedek ve P2P maç kaydı senkronizasyonu tamamlandı.
- **Aşama 1–4 kapatıldı;** **9 test dosyasında 78 test** (Madde 21a zorunlu dayanıklılık testleri, 200 ellik bot testi ve sürükleme izolasyonu dahil) yeşil, `tsc --noEmit` ve `vite build` hatasız.

## Bilinen Sorunlar / Notlar
- Node.js v22.14.0 kullanıcı dizinine (`~/.local/node/bin`) kuruldu.
- Çalışma dizinindeki önceden var olan `README.md` (Fedora kurulum notu) dokunulmadan bırakıldı.
