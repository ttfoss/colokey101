# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 3 tamamlandı; oyun yalnızca 101 Okey olacak şekilde sadeleştirildi** (Düz Okey kaldırılmadan önceki nokta `duz-okey-son` etiketiyle işaretlendi).

## Son Tamamlananlar
- **Yalnızca 101 Okey:** `src/modes/duz-okey`, Düz Okey botu, testleri, ayarları, mod seçimi, `"Bitir"` alanı ve yalnızca Düz Okey'in kullandığı çekirdek yardımcılar (`isIndicatorMatch`, `canPartitionIntoMelds`, `canPartitionIntoPairs`) kaldırıldı. `RuleConfig` ve `MatchRecord` yalnızca 101'e göre sadeleştirildi (`mode: "101"`).
- **Aşama 3 101 Okey Özellikleri:** Sabit `1280×720` gerçek masa sahnesi, 4 katmanlı sürükleme izolasyonu, çift işleme, okey çaldırma cezası, 101'lik ceza stepper ayarları, 12-13-1 standart açık, ceza hariç sıralama dışı kuralı ve 200 ellik 101 bot dayanıklılık testi yeşil.

## Sonraki Adım
Yandan alınan taş cezası (10 kat / 20 kat kuralı) uygulanacak; ardından kullanıcı onayı ve `xdo` ile **Aşama 4** (101 Okey PeerJS eşler arası ağ + yürütücü + kopyalama + IndexedDB `mode: "101"` maç kaydı) geliştirilecek.
