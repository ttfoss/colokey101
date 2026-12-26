# Sistem Mimarisi ve Tasarım Desenleri (System Patterns)

## Katmanlı Dizin Yapısı
```
src/
├── core/            # Ortak taş mantığı (106 taş, gösterge, okey, sahte okey, seri/grup/çift doğrulama, deste)
├── config/          # RuleConfig tipleri, standart ayar sabiti (tek kaynak; 101'de katlamalı açık), standart karşılaştırma
├── match/           # Maç sonucu (MatchRecord), el kaydı, bireysel/takım net puan hesaplayıcıları
├── modes/
│   ├── duz-okey/    # Düz Okey durum makinesi, 14/15 akışı, bitiş doğrulama, puanlama
│   └── okey-101/    # 101 Okey durum makinesi, açış/katlamalı, işleme, okey alma, ceza, puanlama
├── ai/              # Düz Okey ve 101 için kurallara uyan bot stratejileri (1-2 sn gecikme UI/yürütücü katmanında)
├── ui/              # Theme (sabit renkler), sabit 1280x720 sahne, taş bileşeni, gerçek masa yerleşimi, per paneli, ıstaka ("Diz"), geri tuşu koruması, ayar ekranı
├── net/             # (Aşama 4) PeerJS tam eşler arası ağ, arka plan yürütücüsü + devir, sürüm+özet kopyalama, mola/oylama/koltuk devralma
└── storage/         # (Aşama 4-5) Yerel sürüm+özet durum yedeği, profil, özel ayarlar ve IndexedDB MatchRecord deposu + P2P sync
```

## Temel Mimari Desenler
1. **UI'dan Bağımsız Saf Motor:** `core/`, `config/`, `match/` ve `modes/` tamamen saf TypeScript'tir; DOM, tarayıcı API'si veya ağ katmanına bağımlılığı yoktur. Deterministik RNG (`() => number`) enjekte edilerek testler %100 tekrarlanabilir tutulur.
2. **Tek Kaynak `RuleConfig`:** Tüm puanlar, cezalar, çarpanlar, barajlar ve kural bayrakları `RuleConfig` nesnesinden okunur; motor içinde sabit sayı gömülmez. `STANDARD_RULE_CONFIG` tek dosyada `Object.freeze` ile korunur (`okey101.katlamali = true`, `allowWrap12131 = true`, `pairLayoffEnabled = true`, üç ceza türü `101`). Yalnızca ceza ayarlarının veya eşli/eşsiz seçiminin değişmesi maçı sıralama dışı yapmaz.
3. **Taş Temsili:** Her taşın benzersiz `id` değeri (0..105), `kind` (`'number' | 'fake_joker'`), renk (`'black' | 'blue' | 'red' | 'yellow'`), sayı (`1..13`) ve kopya indeksi (`0 | 1`) vardır. Okey ve sahte okey çözünürlüğü göstergeye göre saf yardımcı fonksiyonlarla yapılır.
4. **Düz Okey El Bölümleme (Partitioning):** 14 taşlık bir elin geçerli perlere (seri/grup) bölünüp bölünemediği, 0/1/2 gerçek okeyin tüm olası atamaları ve tekrarlı arama (backtracking + memoization) ile kesin olarak doğrulanır. 7 çift kontrolü de `Taş+Taş`, `Taş+Okey`, `Okey+Okey` kombinasyonlarını kapsar.
5. **Sabit 1280×720 Gerçek Masa Sahnesi, Katman İzolasyonu, Pointer Events ve Geri Tuşu Koruması:** Tüm arayüz tek sabit `1280×720` koordinat sisteminde tasarlanır ve `transform: scale(...)` ile orantılı ölçeklenir; sürükleme koordinatları `stage` koordinatlarına dönüştürülür (HTML5 DnD kullanılmaz). Sahne 4 ayrı katmana (`tableLayer`, `rackLayer`, `overlayLayer`, `dragLayer`) bölünür: başkasının hamlesi yalnızca masa/katmanını günceller, yerel ıstaka DOM'unu yeniden çizmez ve aktif sürüklemeyi kesmez. History API geri tuşu koruması açık en üst katmanı kapatır, oyun/odadan çıkışı engeller ve oda URL'sini korur.
6. **Eşler Arası Ağ ve Arka Plan Yürütücüsü (Aşama 4):** Yetkili host yoktur; tüm cihazlar PeerJS ile doğrudan bağlanır ve telefonlar da oda kurabilir. Arka planda tek yürütücü (arayüzde görünmez) hamleleri doğrular, sıralar ve botları yönetir. Her hamle sonrası tam durum sürüm numarası ve özet (hash) ile tüm cihazlara kopyalanıp yerelde saklanır (bağlı başka cihaz varsa en az birine kopyalanınca kesinleşir). Yürütücü düşerse giriş sırasındaki ilk bağlı bilgisayar, yoksa ilk bağlı telefon devralır; çifte yürütücü önlenir. Bozuk özet veya 106 taş sayımı hatalı kopya yok sayılır; sağlam kopyalar en yüksek sürüm → çoğunluk → yürütücü sırasıyla uzlaştırılır, hiç sağlam kopya yoksa el önceki puanlarla yeniden dağıtılır.
7. **Sunucusuz Maç Kaydı Senkronizasyonu (Aşama 4–5):** Her maç benzersiz `matchId` (UUID) taşır. PeerJS bağlantısı kurulduğunda iki taraf mevcut `matchId` listelerini değiş tokuş eder ve eksik kayıtları IndexedDB'ye tekil olarak ekler.
