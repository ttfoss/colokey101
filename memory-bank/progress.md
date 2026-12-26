# İlerleme Durumu (Progress)

## Aşamalar (Madde 33)
- [x] **Aşama 1:** Ortak taş mantığı + `RuleConfig` + maç sonucu tipi, testleriyle
- [x] **Aşama 2:** 101 Okey kuralları ve puanlama, testleriyle
- [x] **Aşama 3:** 101 Okey arayüz + ayar ekranı + botlar (tek cihazda 1 insan + 3 bot) + oynanış/kural düzeltmeleri, testleriyle
- [ ] **Aşama 4:** 101 Okey çok oyunculu bağlantı (PeerJS eşler arası ağ + yürütücü + kopyalama) + maç kaydı (`mode: "101"`, IndexedDB & senkronizasyon)
- [ ] **Aşama 5:** 101 Okey leaderboard (bireysel + takım + `"Botlara karşı"` sekmesi), karşılaşma ekranı ve net puan grafiği

## Tamamlananlar
- Düz Okey modu tamamen kaldırıldı (öncesi `duz-okey-son` git etiketiyle saklandı, ayrı commit `f8d153a`); proje yalnızca 101 Okey odaklı sadeleştirildi (`mode: "101"`).
- Yandan alınan taş cezası (10× / 20×, tur sonunda kesinleşme, sahte okey değeri, ayar anahtarı, el sonu döküm hesabı ve bot risk stratejisi) eklendi.
- Ayar ekranında ilk açış barajı alanları kaldırıldı ve tüm sayısal alanlar `−` / `+` düğmeli biçime alındı.
- **Aşama 1–3 kapatıldı;** **6 test dosyasında 61 test** (200 ellik 101 bot testi dahil) yeşil, `tsc --noEmit` ve `vite build` hatasız.

## Bilinen Sorunlar / Notlar
- Node.js v22.14.0 kullanıcı dizinine (`~/.local/node/bin`) kuruldu.
- Çalışma dizinindeki önceden var olan `README.md` (Fedora kurulum notu) dokunulmadan bırakıldı.
