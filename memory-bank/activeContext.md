# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 1–5 tamamlandı (`colokey101` + PWA + GitHub Pages hazır).**

## Aşama 5 Kapanış Özeti
- **Proje Adı, Modlar ve 3 Özel Bot Karakteri (`src/config/`):**
  - Proje **`colokey101`** olarak adlandırıldı (`package.json`, `index.html`, lobi ve PWA manifesti).
  - Otomatik `"Sıralama dışı"` kavramı kaldırıldı; maç öncesi elle seçilen **`Kapışma`** (sıralamaya dahil, varsayılan `ranked: true`) ve **`Isınma`** (sıralamasız, `ranked: false`) modları eklendi. Çevrimdışı tek kişilikte de serbestçe seçilebilir, tüm ayarlar (`Kapışma`/`Isınma` dahil) yerelde hatırlanır ve 1v3 bot maçından çıkıldığında maç doğrudan iptal olur (firar cezası yok).
  - Ana lobi ve açılan tüm alt pencereler (`Ayarlar`, `Sıralama`, `Profil & Yedek`, `Aç`, `Puan Tablosu`, `El/Maç Sonu`, `Çıkış Onayı`) sabit `1280×720` sahneye yakın tek ortak `1240×688` çerçeve boyutunda ve 5 sütunlu kaydırmasız ayar ızgarasıyla birleştirildi.
  - Sabit kimlikli 3 bot karakteri ([bots.ts](file:///home/velitegin/.antigravity/src/config/bots.ts)) eklendi: **`Polat Perimdar`**, **`Joker Ziya`**, **`Gösterge Necmi`**. `Kapışma` maçlarında gerçek karakterler olarak sıralamaya katılırlar.
- **P2P Kayıt Bütünlük Sertleştirmesi (`src/core/hash.ts`, `src/match/scoring.ts`, `src/storage/matchStore.ts`, `src/net/matchSync.ts`, `src/net/roomNode.ts`):**
  - Her `MatchRecord` bitişte SHA-256 `recordHash` ile mühürlenir; `verifyMatchRecordIntegrity` hem SHA-256 özetini hem el-toplam / ceza-toplam / takım-toplam / kazanan tutarlılığını doğrular.
  - P2P eşitleme yalnızca eklemeli (union-only) + in-flight tekilleştirmelidir; yerelde sağlam kayıt asla ezilmez, bozuk kayıt varsa sağlam eşten otomatik onarılır (self-heal). Maç sonu hamlesinde yürütücü düşse bile devralan yürütücü son `finalMatchRecord` kaydını güvenceye alır.
- **Sıralama, Karşılaşma ve Puan Grafiği (`src/stats/`, `src/ui/statsModal.ts`):**
  - **Az puan daha iyi (*fewer is better*):** Oyuncular arası çıkarma/toplama olmadan doğrudan 101 Okey puanı kullanılır; ana sıralama ölçütü **Ortalama Puan (`Toplam Puan / Toplam Maç`)** (artan sıra — en düşük ortalama 1. sırada), ayrıca toplam puan, toplam maç, galibiyet %, en iyi/kötü maç, son 5 maç, bitiş türleri ve yenen ceza gösterilir.
  - Bireysel (`Tümü / Eşsiz / Eşli`), Takım (`Ali+Ayşe` = `Ayşe+Ali`), Karşılaşma (eş olunan maçlar oyuncu karşılaşmasına girmez) ve renk körü uyumlu saf SVG Puan Grafiği (ters Y ekseni: düşük/iyi puan yukarıda, farklı çizgi stili + nokta şekli + ad etiketi) eklendi.
- **PWA ve GitHub Pages (`public/`, `.github/workflows/deploy-pages.yml`):**
  - `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, PeerJS trafiğine dokunmayan `sw.js` ve otomatik GitHub Pages yayın iş akışı eklendi.
- **Doğrulama:** **10 test dosyasında 84 test yeşil**, `tsc --noEmit` ve `vite build` hatasız.
