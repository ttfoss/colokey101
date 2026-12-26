# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 4 kapatıldı.** Aşama 5'e geçmek için hazır (`xdo` bekleniyor).

## Aşama 4 Kapanış Özeti
- **Eşler Arası Ağ ve Arka Plan Yürütücüsü (`src/net/`):**
  - PeerJS tam eşler arası ağ (`PeerJsMeshTransport`) ve sabit 8 slotlu (`s0..s7`) sunucusuz oda keşfi kuruldu; odayı kuran düşse bile oda linki çalışmaya devam eder, glare koruması yanlış kopma üretmez.
  - Yetkili host olmadan arka plan yürütücüsü (`RoomNode`) hamleleri doğrular, sıralar ve botları 1–2 sn gecikmeyle oynatır; arayüzde yürütücü belirtisi veya ayrıcalığı yoktur.
  - Her hamle sonrası tam durum sürüm numarası ve senkron SHA-256 özetiyle tüm bağlı cihazlara kopyalanıp yerelde saklanır; bağlı başka cihaz varsa en az 1 diğer cihaz onaylayınca (ACK) kesinleşir.
  - Yürütücü düşerse giriş sırasındaki ilk bağlı masaüstü, yoksa ilk bağlı telefon devralır; epoch + deterministik öncelik ile çift yürütücü (split-brain) engellenir.
  - Özeti tutmayan veya 106 taş sayımı bozuk kopyalar yok sayılıp sağlam cihazdan yenilenir; aynı sürümde çoğunluk, eşitlikte yürütücü kopyası geçerli sayılır; hiç sağlam kopya yoksa `redealOkey101CurrentHand` ile el önceki ellerin puanlarıyla yeniden dağıtılır.
  - Ekran kilidi/uygulama değişimi (`visibilitychange`/`pagehide`) ve kopmalarda oyun anında durur; 60 sn sonra `"Botla devam"` çoğunluk oylaması açılır; mola (2+ insan veya tek insanda 1 istek, 1 dk, erken bitirme, tekrarlanabilir) ve koltuk devralma (çoğunluk onayı, (a) puanı devral / (b) devralma, baştan bot koltuğu istatistik dışı, `"Masa dolu"`) eklendi.
- **Profil, IndexedDB Maç Kaydı ve P2P Senkronizasyon (`src/storage/`, `src/net/matchSync.ts`):**
  - İlk girişte ad seçimi ve kalıcı `playerId`, profil dışa/içe aktarımı, `IndexedDbMatchStore` (`mode: "101"`, `matchId` tekilliği), tam JSON yedek alma/yükleme ve eşler bağlanınca çiftsiz P2P maç kaydı birleştirme eklendi.
  - Sıralama içi / dışı ayrımı tamamen kaldırıldı (`isStandardRuleConfig`, `isRanked`, `isStandardConfig` ve ilgili rozetler silindi); her maç kural ayarından bağımsız olarak sıralamaya dahildir (4 insan maçları ana tabloda, botlu maçlar `"Botlara karşı"` sekmesinde).
- **Arayüz Entegrasyonu (`src/ui/`):**
  - Masa, ıstaka, köşe taşları, per alanları ve per paneli aktif koltuk (`mySeat`) perspektifine göre döndürüldü; başkasının hamlesinde ıstaka DOM izolasyonu korundu.
  - Çok oyunculu oda lobisi, link kopyalama, küçük `"Oylamalar"` düğmesi/penceresi, kompakt duraklatma/mola şeridi ve koltuk devralma ekranı kırmızı/yeşil kullanmadan eklendi.
- **Doğrulama:** **9 test dosyasında 78 test yeşil** (Madde 21a zorunlu dayanıklılık testleri, `fake-indexeddb` ve P2P senkronizasyon testleri dahil), `tsc --noEmit` ve `vite build` hatasız.

## Sonraki Adım
`xdo` ile **Aşama 5** (101 Okey leaderboard — bireysel + takım + `"Botlara karşı"` sekmesi, karşılaşma ekranı ve maç maç net puan grafiği) başlatılacak.
