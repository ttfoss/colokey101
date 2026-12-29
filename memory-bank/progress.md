# İlerleme Durumu (Progress)

## Aşamalar (Madde 33)
- [x] **Aşama 1:** Ortak taş mantığı + `RuleConfig` + maç sonucu tipi, testleriyle
- [x] **Aşama 2:** 101 Okey kuralları ve puanlama, testleriyle
- [x] **Aşama 3:** 101 Okey arayüz + ayar ekranı + botlar (tek cihazda 1 insan + 3 bot) + oynanış/kural düzeltmeleri, testleriyle
- [x] **Aşama 4:** 101 Okey çok oyunculu bağlantı (PeerJS eşler arası ağ + yürütücü + kopyalama) + maç kaydı (`mode: "101"`, IndexedDB & senkronizasyon)
- [x] **Aşama 5:** `colokey101` sıralama (bireysel + takım, ortalama puan / fewer is better, `Kapışma`/`Isınma`, 3 özel bot karakteri), karşılaşma ekranı, puan grafiği, P2P kayıt bütünlük sertleştirmesi ve PWA + GitHub Pages dağıtımı
- [x] **Bulut Hesap & Eşitleme (Cloudflare Worker + D1):** Benzersiz kullanıcı adı + şifre + kayıt parolası, şifre değiştirme & yönetici sıfırlama, yerel/hesapsız mod ve otomatik offline-first maç eşitleme

## Tamamlananlar
- Tüm 5 aşama ve `colokey101` PWA + GitHub Pages dağıtım hazırlığı tamamlandı.
- P2P kayıt deposu SHA-256 `recordHash`, el-toplam doğrulaması, in-flight tekilleştirme ve bozuk kayıt otomatik onarımı (self-heal) ile sertleştirildi.
- **11 test dosyasında 108 test** yeşil, `tsc --noEmit` (worker dahil) ve `vite build` (PWA varlıkları dahil) hatasız.
- Öncelik 1 güvenlik, bütünlük ve ağ sertleştirmesi tamamlandı: ortak `escapeHtml` XSS koruması, `verifyMatchRecordIntegrity` (`requireHands`/`requireHash`/eşli koltuk tutarlılığı) ve `parseRuleConfig` aralık doğrulaması, `RoomNode` sağlayıcı izolasyonu / zincirleme yürütücü devri / eski `state_proposal` koruması / `takeover` `providerUrl` akışı / karışık oda `ranked: false` / `vote_bot_continue` sonrası `hand_over`+`mola` ilerletmesi, `onMatchRecordSaved` ile yarışmasız çok oyunculu bulut yükleme, Worker `since` sorgu-öncesi imleç + `created_at` indeksi + `rejectedIds` + `UNIQUE` 409 koruması ve `reset-password.sh` güvenli JSON kodlaması.
- Öncelik 2 oyun motoru ve Bot AI iyileştirmeleri tamamlandı: `canFinishEldenAfterOpening` geri izlemeli (backtracking) + `add_meld`/`add_pairs` + `mustUseTileId` doğrulamalı arama; Bot AI çift kopya taş & `requiredTileId` havuz koruması, doğrudan elden bitiş algılama, dinamik `meldMult`/`pairMult` ile açmış rakiplere karşı geliştirilmiş ceza riski modeli.
- Öncelik 3 mimari modülerleştirme tamamlandı: `roomNode.ts`'den saf `roomStateReducer.ts` ayrıldı; `gameApp.ts`'den `authProfileModals.ts`, `gameModals.ts` ve `meldPanelView.ts` ayrıldı.
- Öncelik 4 tamamlandı: Worker 90 günlük oturum süresi (`exp`) + otomatik `refreshedToken` yenileme, `public/sw.js` `colokey101-v2` güvenli çevrimdışı `503` fallback ve `statsModal.ts` filtre/sıralama/grafik ölçüt kontrolleri.
- PeerJS JSON kanalı `16.300` bayt sınırı için UTF-8+Base64 parçalama (`encodeWireFrames`/`WireChunkReassembler`), `conn.on('error')` zombi kanal temizliği, `dropPeer` heartbeat kapanışı ve `RoomNode` lobide yeniden oturma (`autoJoinInFlight`) düzeltmeleri eklendi.
- PeerJS `pendingOutbound` yeniden deneme kilidi, `iceConnectionState` takibi, çoklu STUN, `RoomNode` epoch/`autoJoinSent`/`listId` düzeltmeleri, canlı bağlantı teşhis ekranı (`Tekrar Dene` + VPN uyarısı) ve opsiyonel Cloudflare Worker `/api/turn` desteği eklendi.
- Oyun içi kalıcı yüzen YouTube penceresi (üst çubukta canlı deste/gösterge/baraj HUD'ı, 8 kenardan görünmez boyutlandırma, `controls=0` hızlı kapanan 0.18 sn özel kontrol çubuğu) ve PeerJS bant dışı `media_sync` ile Seviye 2 canlı senkron birlikte izleme (`▶` rakip rozeti + 4 sn kayma düzeltmesi) eklendi.
- `LICENSE` (GNU GPLv3), `README.md` (`@sematurkoz` & `@velitegin`, sağlayıcı kurulum ve hesap türleri rehberi), varsayılan sunucusuz 3 seçenekli giriş, akıllı sağlayıcı çözümleme, izole sağlayıcı depoları, P2P `Ad-3b2x` ayrımı, karışık oda sıralamasız koruması, artımlı `since` sync, anında baraj kontrolü ve arka plan bot/ses iyileştirmeleri tamamlandı.
- Aşama 5 sonrası iyileştirmeler tamamlandı: 4×3 sade ayar ekranı + aynı alanda `Gelişmiş Ayarlar`, iki ayrı yandan taş çarpanı (`seri ×10` / `çift ×20`), `add_meld`/`add_pairs` ve `layoff_pair_to_pairs_player` ceza akışları, el sonu döküm mükerrer satır düzeltmesi, sade genel sıralama, 4 ıstakada oda içi mevcut puan, kompakt simetrik `Kal`/`Çık` onay popupı, gölgesiz yüzdelik mobil dostu menü ve iki parçalı dikey menü + yatay oyun desteği.

## Bilinen Sorunlar / Notlar
- Node.js v22.14.0 kullanıcı dizinine (`~/.local/node/bin`) kuruldu.
- Eski Fedora kurulum notu `~/fedora-notlari.md` olarak güvenle taşındı; repo kökünde proje `README.md` ve `LICENSE` (GPLv3) eklendi.
