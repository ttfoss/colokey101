# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 1 tamamlandı** — kullanıcı onayı bekleniyor.

## Aşama 1'de Tamamlananlar
- `src/core/`: 106 taş, gösterge (yalnızca 104 sayılı taştan), okey, sahte okey, seri/grup/çift doğrulayıcıları (`allowWrap12131`, çift okeyli perler, `13-1-2` reddi), kesin el bölümleme (`canPartitionIntoMelds`, `canPartitionIntoPairs`).
- `src/config/`: Tek kaynak `RuleConfig`, sabit `STANDARD_DUZ_OKEY_CONFIG` ve `STANDARD_OKEY_101_CONFIG`, `isStandardRuleConfig` (101'de eşli/eşsiz ikisi de standart), JSON serileştirme.
- `src/match/`: `MatchRecord`, `HandRecord`, `MatchPlayerRecord`, `MatchTeamRecord`, `normalizeTeamKey`, bireysel ve takım net puan hesaplayıcıları (Karar #26 & #27).
- `src/modes/duz-okey/`: Çok elli Düz Okey durum makinesi (14/15 taş, çek-at, gösterge gösterme, ayrı bitiş alanı, okey/çift/ikisi birden puanlama, deste bitişi, `<= 0` maç bitişi).
- `tests/`: 3 test dosyasında 31 birim testi (tamamı yeşil) ve `tsc --noEmit` hatasız.

## Sonraki Adım
Kullanıcı onayından sonra `xdo` ile **Aşama 2** (101 Okey kuralları ve puanlama, testleriyle) geliştirilecek.
