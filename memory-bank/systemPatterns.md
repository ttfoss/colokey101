# Sistem Mimarisi ve Tasarım Desenleri (System Patterns)

## Katmanlı Dizin Yapısı
```
src/
├── core/            # Ortak taş mantığı (106 taş, gösterge, okey, sahte okey, seri/grup/çift doğrulama, deste, saf SHA-256 hash)
├── config/          # RuleConfig tipleri (`ranked`: Kapışma/Isınma), standart ayar sabiti, 3 özel bot karakteri (Polat Perimdar, Joker Ziya, Gösterge Necmi)
├── match/           # Maç sonucu (MatchRecord + SHA-256 recordHash & matematiksel bütünlük doğrulaması), el kaydı, takım anahtarı
├── modes/
│   └── okey-101/    # 101 Okey durum makinesi, açış/katlamalı, işleme, okey alma, ceza, puanlama
├── ai/              # 101 Okey için kurallara uyan bot stratejisi (1-2 sn gecikme UI/yürütücü katmanında)
├── stats/           # (Aşama 5) Ortalama puan (fewer is better) bireysel/takım sıralaması, karşılaşma ve puan serisi motoru
├── ui/              # Theme (sabit renkler), sabit 1280x720 sahne, taş bileşeni, gerçek masa yerleşimi (gameApp), per paneli/oylamalar (meldPanelView), oyun modalları (gameModals), auth/profil modalları (authProfileModals), ıstaka ("Diz"), geri tuşu koruması, ayar ve sıralama ekranları
├── net/             # (Aşama 4) PeerJS tam eşler arası ağ, arka plan yürütücüsü + devir (roomNode), saf oda komut indirgeyicisi (roomStateReducer), sürüm+özet kopyalama, mola/oylama/koltuk devralma, sertleştirilmiş P2P maç sync
└── storage/         # (Aşama 4-5) Yerel sürüm+özet durum yedeği, profil, özel ayarlar ve SHA-256 doğrulamalı IndexedDB MatchRecord deposu
```

## Temel Mimari Desenler
1. **UI'dan Bağımsız Saf Motor:** `core/`, `config/`, `match/`, `modes/` ve `stats/` tamamen saf TypeScript'tir; DOM, tarayıcı API'si veya ağ katmanına bağımlılığı yoktur. Deterministik RNG (`() => number`) enjekte edilerek testler %100 tekrarlanabilir tutulur.
2. **Tek Kaynak `RuleConfig` ve `Kapışma`/`Isınma`:** Tüm puanlar, cezalar, çarpanlar, barajlar ve kural bayrakları `RuleConfig` nesnesinden okunur; motor içinde sabit sayı gömülmez. `STANDARD_OKEY_101_CONFIG` tek dosyada `Object.freeze` ile korunur (`ranked = true` [Kapışma], `katlamali = true`, `allowWrap12131 = true`, `pairLayoffEnabled = true`, `discardTenFoldPenaltyEnabled = true`, üç ceza türü `101`). Otomatik sıralama dışı yoktur; sıralamaya dahil olma maç öncesi elle seçilen `Kapışma`/`Isınma` (`ranked`) bayrağıyla belirlenir.
3. **Taş Temsili:** Her taşın benzersiz `id` değeri (0..105), `kind` (`'number' | 'fake_joker'`), renk (`'black' | 'blue' | 'red' | 'yellow'`), sayı (`1..13`) ve kopya indeksi (`0 | 1`) vardır. Okey ve sahte okey çözünürlüğü göstergeye göre saf yardımcı fonksiyonlarla yapılır.
4. **Sabit 1280×720 Gerçek Masa Sahnesi, Katman İzolasyonu, Pointer Events ve Geri Tuşu Koruması:** Tüm arayüz tek sabit `1280×720` koordinat sisteminde tasarlanır ve `transform: scale(...)` ile orantılı ölçeklenir; sürükleme koordinatları `stage` koordinatlarına dönüştürülür (HTML5 DnD kullanılmaz). Sahne 4 ayrı katmana (`tableLayer`, `rackLayer`, `overlayLayer`, `dragLayer`) bölünür: başkasının hamlesi yalnızca masa/katmanını günceller, yerel ıstaka DOM'unu yeniden çizmez ve aktif sürüklemeyi kesmez. History API geri tuşu koruması açık en üst katmanı kapatır, oyun/odadan çıkışı engeller ve oda URL'sini korur.
5. **Eşler Arası Ağ ve Arka Plan Yürütücüsü (Aşama 4):** Yetkili host yoktur; tüm cihazlar PeerJS ile doğrudan bağlanır ve telefonlar da oda kurabilir. Arka planda tek yürütücü (arayüzde görünmez) hamleleri doğrular, sıralar ve botları yönetir. Her hamle sonrası tam durum sürüm numarası ve özet (hash) ile tüm cihazlara kopyalanıp yerelde saklanır (bağlı başka cihaz varsa en az birine kopyalanınca kesinleşir). Yürütücü düşerse giriş sırasındaki ilk bağlı bilgisayar, yoksa ilk bağlı telefon devralır; çifte yürütücü önlenir. Bozuk özet veya 106 taş sayımı hatalı kopya yok sayılır; sağlam kopyalar en yüksek sürüm → çoğunluk → yürütücü sırasıyla uzlaştırılır, hiç sağlam kopya yoksa el önceki puanlarla yeniden dağıtılır.
6. **Sunucusuz Doğrulamalı Maç Kaydı Senkronizasyonu (Aşama 4–5):** Her 101 Okey maçı benzersiz `matchId` (UUID), `mode: "101"` ve SHA-256 `recordHash` mührü taşır. Yalnızca özet ve el-toplam tutarlılığı geçen kayıtlar kabul edilir. PeerJS bağlantısı kurulduğunda cihazlar yalnızca eklemeli (union-only, in-flight deduplication ile) `matchId`/digest listelerini paylaşır; yereldeki sağlam kayıt asla ezilmez, bozuk yerel kayıt varsa sağlam kopyayla otomatik onarılır.
