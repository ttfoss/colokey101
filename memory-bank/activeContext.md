# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 2 tamamlandı** — kullanıcı onayı bekleniyor.

## Aşama 2'de Tamamlananlar
- 101 Okey netleştirilen kuralları (çift açanın işleme/okey alma/seri açamama kuralı, 0 taşla bitiş reddi, 3'lü grup/seri/çiftten okey alma, barajsız elden bitme ve bitemeyince geri alma, deste bitiş anı) `memory-bank/projectbrief.md` içine işlendi.
- `src/modes/okey-101/`:
  - `types.ts`: 101 Okey el/maç durum tipleri, masa perleri/çiftleri, tur geri alma anlık görüntüleri (`Okey101TurnSnapshot`) ve tüm hamle tipleri.
  - `table.ts`: Masadaki perlere tek/çoklu taş işleme (`allowWrap12131` destekli, `13-1-2` reddi), 3'lü/4'lü grup, seri ve çiftten okey alma, işlek taş kontrolü (`isTileIslekOnTable`).
  - `scoring.ts`: Elde kalan taş puanı (gerçek okey `101`, sahte okey temsil ettiği sayı), bitiş türleri ve çarpılan çarpanlar (`okey`, `pairs`, `elden` ve kombinasyonları `x2/x4/x8`), sabit cezalar (`+101`), deste bitişi ve eşli oyun (`0-2` vs `1-3`) puanlaması.
  - `engine.ts`: 101 Okey durum makinesi (22/21 dağıtım, seri/çift açış, bağımsız katlamalı barajlar, barajsız elden bitme ve tur sonu baraj sağlanmazsa otomatik geri alma, yandan alma ve geri bırakma, 0 taşla bitiş reddi, otomatik ceza, çok elli maç bitişi).
- `tests/okey-101.test.ts`: 19 kapsamlı birim testi (toplam 4 test dosyasında 50 test yeşil, `tsc --noEmit` hatasız).

## Sonraki Adım
Kullanıcı onayından sonra `xdo` ile **Aşama 3** (arayüz + ayar ekranı + botlar, tek cihazda iki mod) geliştirilecek.
