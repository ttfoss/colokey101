# Sistem Mimarisi ve Tasarım Desenleri (System Patterns)

## Katmanlı Dizin Yapısı
```
src/
├── core/            # Ortak taş mantığı (106 taş, gösterge, okey, sahte okey, seri/grup/çift doğrulama, deste)
├── config/          # RuleConfig tipleri, standart ayar sabiti (tek kaynak), standart karşılaştırma
├── match/           # Maç sonucu (MatchRecord), el kaydı, bireysel/takım net puan hesaplayıcıları
├── modes/
│   ├── duz-okey/    # Düz Okey durum makinesi, 14/15 akışı, bitiş doğrulama, puanlama
│   └── okey-101/    # 101 Okey durum makinesi, açış/katlamalı, işleme, okey alma, ceza, puanlama
├── ai/              # Düz Okey ve 101 için kurallara uyan bot stratejileri (1-2 sn gecikme UI/host katmanında)
├── ui/              # Theme (tek dosyada sabit renkler), taş bileşeni, ıstaka, masa, ayar ekranı, leaderboard, grafik
├── net/             # PeerJS host-authoritative protokol, PlayerView filtreleme, reconnect & koltuk devralma
└── storage/         # localStorage (host masa yedeği + profil) ve IndexedDB (MatchRecord deposu + P2P sync)
```

## Temel Mimari Desenler
1. **UI'dan Bağımsız Saf Motor:** `core/`, `config/`, `match/` ve `modes/` tamamen saf TypeScript'tir; DOM, tarayıcı API'si veya ağ katmanına bağımlılığı yoktur. Deterministik RNG (`() => number`) enjekte edilerek testler %100 tekrarlanabilir tutulur.
2. **Tek Kaynak `RuleConfig`:** Tüm puanlar, cezalar, çarpanlar, barajlar ve kural bayrakları `RuleConfig` nesnesinden okunur; motor içinde sabit sayı gömülmez. `STANDARD_RULE_CONFIG` tek dosyada `as const` / `Object.freeze` ile korunur.
3. **Taş Temsili:** Her taşın benzersiz `id` değeri (0..105), `kind` (`'number' | 'fake_joker'`), renk (`'black' | 'blue' | 'red' | 'yellow'`), sayı (`1..13`) ve kopya indeksi (`0 | 1`) vardır. Okey ve sahte okey çözünürlüğü göstergeye göre saf yardımcı fonksiyonlarla yapılır.
4. **Düz Okey El Bölümleme (Partitioning):** 14 taşlık bir elin geçerli perlere (seri/grup) bölünüp bölünemediği, 0/1/2 gerçek okeyin tüm olası atamaları ve tekrarlı arama (backtracking + memoization) ile kesin olarak doğrulanır. 7 çift kontrolü de `Taş+Taş`, `Taş+Okey`, `Okey+Okey` kombinasyonlarını kapsar.
5. **Host-Authoritative Çok Oyunculu:** Host tek gerçek durumu (`GameState`) tutar ve `localStorage`'a anlık yedekler. İstemciler yalnızca niyet (`Action`) gönderir; host doğrular ve her koltuğa filtrelenmiş `PlayerView` yayınlar.
6. **Sunucusuz Maç Kaydı Senkronizasyonu:** Her maç benzersiz `matchId` (UUID) taşır. PeerJS bağlantısı kurulduğunda iki taraf mevcut `matchId` listelerini değiş tokuş eder ve eksik kayıtları IndexedDB'ye tekil olarak ekler.
