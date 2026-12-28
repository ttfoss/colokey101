# İlerleme Durumu (Progress)

## Aşamalar (Madde 33)
- [x] **Aşama 1:** Ortak taş mantığı + `RuleConfig` + maç sonucu tipi, testleriyle
- [x] **Aşama 2:** 101 Okey kuralları ve puanlama, testleriyle
- [x] **Aşama 3:** 101 Okey arayüz + ayar ekranı + botlar (tek cihazda 1 insan + 3 bot) + oynanış/kural düzeltmeleri, testleriyle
- [x] **Aşama 4:** 101 Okey çok oyunculu bağlantı (PeerJS eşler arası ağ + yürütücü + kopyalama) + maç kaydı (`mode: "101"`, IndexedDB & senkronizasyon)
- [x] **Aşama 5:** `colokey101` sıralama (bireysel + takım, ortalama puan / fewer is better, `Kapışma`/`Isınma`, 3 özel bot karakteri), karşılaşma ekranı, puan grafiği, P2P kayıt bütünlük sertleştirmesi ve PWA + GitHub Pages dağıtımı

## Tamamlananlar
- Tüm 5 aşama ve `colokey101` PWA + GitHub Pages dağıtım hazırlığı tamamlandı.
- P2P kayıt deposu SHA-256 `recordHash`, el-toplam doğrulaması, in-flight tekilleştirme ve bozuk kayıt otomatik onarımı (self-heal) ile sertleştirildi.
- **10 test dosyasında 84 test** yeşil, `tsc --noEmit` ve `vite build` (PWA varlıkları dahil) hatasız.

## Bilinen Sorunlar / Notlar
- Node.js v22.14.0 kullanıcı dizinine (`~/.local/node/bin`) kuruldu.
- Çalışma dizinindeki önceden var olan `README.md` (Fedora kurulum notu) dokunulmadan bırakıldı.
