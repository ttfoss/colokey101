# İlerleme Durumu (Progress)

## Aşamalar (Madde 33)
- [x] **Aşama 1:** Ortak taş mantığı + `RuleConfig` + maç sonucu tipi + Düz Okey kuralları, testleriyle
- [x] **Aşama 2:** 101 Okey kuralları ve puanlama, testleriyle
- [ ] **Aşama 3:** Arayüz + ayar ekranı + botlar (tek cihazda iki mod)
- [ ] **Aşama 4:** Çok oyunculu bağlantı (PeerJS) + maç kaydı (IndexedDB & senkronizasyon)
- [ ] **Aşama 5:** Leaderboard, karşılaşma ekranı ve grafik

## Tamamlananlar
- Tüm 33 kural ve ürün kararı netleştirildi ve Memory Bank oluşturuldu.
- TypeScript + Vite + Vitest proje iskeleti kuruldu.
- Aşama 1 kodları (`src/core`, `src/config`, `src/match`, `src/modes/duz-okey`) ve 31 birim testi tamamlandı.
- Aşama 2 kodları (`src/modes/okey-101`: durum makinesi, işleme, okey alma, katlamalı, elden bitme/geri alma, cezalar, eşli/eşsiz puanlama) ve 19 birim testi (toplam 50 test) tamamlandı.

## Bilinen Sorunlar / Notlar
- Node.js v22.14.0 kullanıcı dizinine (`~/.local/node/bin`) kuruldu.
- Çalışma dizinindeki önceden var olan `README.md` (Fedora kurulum notu) dokunulmadan bırakıldı.
