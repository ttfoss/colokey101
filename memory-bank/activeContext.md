# Aktif Bağlam (Active Context)

## Mevcut Aşama
**Aşama 1–5 + Cloudflare Worker + D1 Merkezi Hesap ve Otomatik Eşitleme Altyapısı tamamlandı.**

## Bulut Hesap & Eşitleme Özeti (Cloudflare Worker + D1 — Varsayılan Sunucusuz Sağlayıcı Seçimi)
- **İlk Açılış ve Sağlayıcı Seçimi (`src/ui/gameApp.ts`, `src/storage/cloudSync.ts`):**
  - Varsayılan sunucu gömülü değildir; ilk açılışta yalnızca **`Hesap Oluştur`**, **`Giriş Yap`** ve **`P2P Oyna`** seçenekleri çıkar.
  - Kısa Cloudflare subdomain adı (`velitegin`) girildiğinde otomatik `https://colokey101-api.velitegin.workers.dev/api/info` sorgulanır; bulunamazsa tam adres istenir. `?server=<ad>` davet linki de desteklenir.
  - Bağlanılan sunucuda `REGISTER_SECRET` varsa açık metin **Kayıt Parolası** alanı otomatik açılır, yoksa gizlenir.
- **P2P (Sıralamasız) vs Bulut Sağlayıcı (İzole Depolar):**
  - `P2P Oyna` serbest/sıralamasızdır (sıralama ve bulut eşitleme yalnızca bulut hesaplarında aktiftir); aynı odada çakışan P2P adları `Ad-3b2x` biçiminde ayrılır.
  - Her bulut sağlayıcı cihazda kendi izole `IndexedDB` deposunu (`okey_101_cloud_<hash>`) kullanır; bulut + P2P veya farklı sağlayıcıların karıştığı odalar otomatik sıralamasız (`Isınma`) oynanır.
- **Worker (`worker/`):** Artımlı `since` eşitleme (`WHERE created_at >= ?`) eklendi; `PBKDF2-SHA256`, `HMAC-SHA256`, şifre değiştirme, yönetici sıfırlama ve `verifyMatchRecordIntegrity` doğrulaması aktif.
- **Açık Kaynak & Belgeleme:** `LICENSE` (**GNU GPLv3**) ve `@sematurkoz` + `@velitegin` (`ttfoss`) atıflı `README.md` eklendi; eski Fedora notu `~/fedora-notlari.md` olarak korundu.
- **Doğrulama:** **11 test dosyasında 108 test yeşil**, `tsc --noEmit` (worker dahil) ve `vite build` hatasız.

## Öncelik 1 Güvenlik, Ağ & Bulut Sertleştirmesi
- **XSS Koruması (`src/ui/html.ts`, `gameApp.ts`, `lobbyView.ts`, `settingsModal.ts`, `statsModal.ts`, `youtubePopup.ts`):** Ortak `escapeHtml` yardımcısı eklendi; oyuncu/oda/şablon/yayın sahibi adları tüm `innerHTML` şablonlarında kaçışlandı.
- **Maç Bütünlüğü & Kural Doğrulama (`src/match/scoring.ts`, `src/config/ruleConfig.ts`, `worker/src/index.ts`):** `verifyMatchRecordIntegrity` içine `requireHands`/`requireHash` seçenekleri, eşli takım koltuk sınır/çakışma ve `isWinner` tutarlılığı eklendi (Worker `hands: []` ve hash'siz sahte kayıtları reddeder); `parseRuleConfig` tip ve aralık doğrulamasıyla sertleştirildi; `/api/auth/register` `UNIQUE` yarışında 409 döner; `worker/reset-password.sh` güvenli JSON kodlamasına geçirildi.
- **RoomNode, PeerJS & Bulut Sync (`src/net/roomNode.ts`, `src/net/types.ts`, `src/net/peerJsTransport.ts`, `src/storage/cloudSync.ts`, `worker/schema.sql`, `src/ui/gameApp.ts`):**
  - `enableMatchArchiveSync: false` iken gelen `match_sync_*` mesajları engellenerek sağlayıcı izolasyonu kapatıldı.
  - Zincirleme yürütücü düşmesinde eksik yürütücü algılanarak oda kilitlenmesi giderildi; aynı epoch içinde geciken eski `state_proposal` mesajlarının yerel `snapshotStore`'u ezmesi engellendi.
  - Koltuk devralma (`request_takeover`/`vote_takeover`/`complete_takeover`) `providerUrl` bilgisini taşır; karışık odalarda başlayan maç `ranked: false` olarak başlar; `vote_bot_continue` sonrası `hand_over`/`mola` hazır durumları otomatik ilerler.
  - Çok oyunculu maç bitiminde `onMatchRecordSaved` olayıyla IndexedDB yazması tamamlandıktan sonra bulut yükleme/sync tetiklenir; Worker `since` imleci sorgudan önce (2 sn güvenlik örtüşmesiyle) alınır, `matches(created_at)` indeksi ve `rejectedIds` takibi eklendi; PeerJS slot taraması 4 kişilik odada `< 3` eş koşuluna çekildi.

## Öncelik 2 Oyun Motoru & Bot AI İyileştirmeleri
- **Elden Bitiş Kontrolü (`src/modes/okey-101/engine.ts`):** `canFinishEldenAfterOpening` sınırlı geri izleme (backtracking DFS + durum tekilleştirme) ile yenilendi; gerçek okeyin her iki seri ucuna (`'end'`/`'start'`) yerleştirilmesini, masadan okey aldıktan sonra veya elde kalanlarla `add_meld`/`add_pairs`/`layoff_pair_to_pairs_player` yapılmasını ve yandan alınan taş (`mustUseTileId`) zorunluluğunu eksiksiz doğrular.
- **Bot AI (`src/ai/okey101Bot.ts`):**
  - `generateCandidateMelds` artık aynı renk+sayıdaki ikinci kopya taşları (`requiredTileId` öncelikli) hem seride hem grupta değerlendirir; `findBestMeldCombination` `requiredTileId` içeren adayları havuz kesmesinde korur ve baraj altı doğrudan elden bitişleri (`eldenMelds` / 1 taş bırakan çiftler) yakalar.
  - `estimateDiscardPenaltyRisk` sabit `×10` yerine dinamik `meldMult`/`pairMult` kullanır ve zaten açmış (`melds`/`pairs`) sıradaki oyuncunun `add_meld`/`add_pairs`/`layoff_pair_to_pairs_player` ceza riskini de hesaba katar; açmış bot son taşı gerçek okeyle işleyip bitirebiliyorsa yerden okey alabilir.

## Öncelik 3 Mimari Modülerleştirme
- **Saf Oda İndirgeyicisi (`src/net/roomStateReducer.ts`):** `RoomNode` içindeki tüm yan etkisiz oda komut geçişleri (`applyRoomCommandPure`) ve yardımcı fonksiyonlar ayrı modüle taşındı (`roomNode.ts` ~1.155 satır kısaldı, mevcut tüm dışa aktarımlar korundu).
- **UI Modüler Ayrımı (`src/ui/authProfileModals.ts`, `src/ui/gameModals.ts`, `src/ui/meldPanelView.ts`):** `gameApp.ts` içindeki kimlik doğrulama/profil pencereleri, "Aç"/el sonu/puan tablosu/çıkış onayı pencereleri ile per paneli/oylamalar/duraklatma şeridi bağımsız tip-güvenli bileşenlere ayrıldı (`gameApp.ts` ~1.365 satır kısaldı).

## Öncelik 4 Worker Oturum Süresi, PWA Offline Güvenliği & Sıralama Kontrolleri
- **Worker Oturum Süresi & Yenileme (`worker/src/index.ts`, `src/storage/cloudSync.ts`, `src/ui/gameApp.ts`):** Oturum token'larına 90 günlük `exp` süresi eklendi; 30 günden az kalan veya eski (`exp`'siz) token'lar `/api/auth/me` ve `/api/matches/sync` yanıtlarında `refreshedToken` ile sessizce yenilenir, süresi dolanlar 401 ile reddedilir.
- **PWA Service Worker (`public/sw.js`):** `CACHE_NAME` `colokey101-v2`'ye çıkarıldı; hem navigasyon hem statik dosya isteklerinde ağ+önbellek birlikte başarısız olursa `undefined` yerine geçerli `503` çevrimdışı yanıtı döner.
- **Sıralama & Grafik Seçenekleri (`src/ui/statsModal.ts`):** Genel sıralamaya `Tümü / Eşsiz / Eşli` filtresi ve `Ortalama / Toplam / Galibiyet %` sıralama çubuğu, Takım sekmesine sıralama çubuğu ve Grafik sekmesine `Ortalama / Toplam` ölçüt geçişi eklendi.
- **`12-13-1` Döngüsel Seri Puanı (`src/core/melds.ts`):** `12-13-1` (ve `10-11-12-13-1` gibi) serilerde `13`'ten sonra sonda gelen `1` taşı artık `14` puan sayılır (`12-13-1 = 39`, `10-11-12-13-1 = 60`); baştaki `1` (`1-2-3`), elde kalan `1` ve işlek `1` cezası `1` puan olarak korundu.

## Ağ / PeerJS Sertleştirmesi & Opsiyonel Cloudflare TURN
- **PeerJS Taşıyıcısı (`src/net/peerJsTransport.ts`):**
  - **JSON Kanalı Parçalama (`encodeWireFrames` + `WireChunkReassembler`):** PeerJS `serialization: 'json'` kanalı `16.300` bayt (`chunkedMTU`) üstündeki mesajlarda `message-too-big` hatası fırlatıp bağlantıyı düşürüyordu; 106 taşlı oyun başlangıcı / el içi `state_proposal` mesajları `16–40 KB` olduğundan herkes "Hazır" dediğinde eş düşüyordu. `11.000` baytı aşan tüm `NetMessage`'lar artık UTF-8 + Base64 parçalarla (`~8.1 KB` çerçeve) şeffaf biçimde gönderilip birleştirilir; küçük mesajlar tek çerçevede gider.
  - **Hata/Zombi Kanal Temizliği & `dropPeer`:** `conn.on('error')` artık yarı-açık zombi kanal bırakmadan `conn.close()` çağırır; `dropPeer` heartbeat zaman aşımında ölü WebRTC kanalını temizce kapatıp yeniden bağlanmayı tetikler.
  - `pendingOutbound` zaman aşımı (`7.5 sn`), `peer-unavailable` hedef çözümleme (`extractUnavailablePeerId`) ve `RTCPeerConnection` `iceconnectionstatechange` (`failed`) takibiyle takılı kalma (deadlock) giderildi; hiç eş yokken 3.5 sn'de bir hızlı yeniden deneme yapılır.
  - Çoklu STUN (`stun.l.google.com`, `stun1`, `stun2`, `stun.cloudflare.com`) + opsiyonel TURN `extraIceServers` eklendi; sinyal sunucusu hatası ile dolu yuva ayrıldı.
- **RoomNode & Bütünlük Düzeltmeleri (`src/net/roomNode.ts`, `src/net/integrity.ts`):**
  - `reconcileWithKnownEnvelopes` içindeki ölü `winner.epoch > this.currentEpoch` karşılaştırması `prevEpoch` ile düzeltildi; `reconcileSnapshots` aynı sürüm ve eşit oy durumunda daha yüksek `epoch` kopyasını seçer (ağ bölünmesi sonrası eski yürütücü kopyasının yeni `epoch`'u ezmesi engellendi).
  - Kalıcı kilitlenen `autoJoinSent` yerine `autoJoinInFlight` + `intentionallyLeft` kullanıldı; lobide kısa süreli kopup koltuğu boşalan misafir yeniden bağlanınca otomatik tekrar oturur. Heartbeat zaman aşımı (`12 sn`) ve öneri zaman aşımı (`6 sn`) mobil/TURN uyumlu esnetildi; `media_sync` oynatma listesi (`listId`) yayınlarını da destekler.
- **Bağlantı Ekranı & Opsiyonel TURN (`src/ui/lobbyView.ts`, `src/ui/gameApp.ts`, `worker/src/index.ts`, `src/storage/cloudSync.ts`):**
  - Canlı geçen süre, sinyal/ICE durumu, 8 sn sonrası (veya ICE `failed` anında) VPN/Opera/güvenlik duvarı uyarısı ve **`Tekrar Dene`** düğmesi eklendi.
  - Worker'da opsiyonel `/api/turn` (`CF_TURN_TOKEN_ID` + `CF_TURN_API_TOKEN` tanımlıysa Cloudflare Calls TURN ICE döner, değilse boş dizi) eklendi.

## Oyun İçi Yüzen YouTube Penceresi & Seviye 2 Canlı Senkron İzleme
- **Kalıcı Medya Katmanı (`src/ui/youtubePopup.ts`, `src/ui/gameApp.ts`, `src/ui/styles.css`):**
  - `stage-media-layer`, `tableLayer` ve `rackLayer`'dan ayrı kalıcı bir kardeş katman olarak bağlanır (`z-index: 420`); bot/uzak hamlelerde YouTube oynatıcısı asla yenilenmez. Açılan Perler paneli (`.meld-panel`) `stage-overlay-layer` (`z-index: 500`) içinde çizilerek video oynatıcının üstünde görünür (sürükleme katmanı `z-index: 900` en üstte, ıstaka görünür ve kullanılabilir kalır).
  - Sağ üst `☰` menü düğmesinin altındaki Oylama kısayolu kaldırılıp yerine 5 adet 3'lü taş sembollü (`.corner-melds-btn`) **Açılan Perler** düğmesi eklendi; **Oylamalar** açılır menüde eski Perler satırına taşındı (aktif oy/mola varsa menü düğmesinde rozet görünür).
  - Pencere üst çubuğunda kompakt **Kalan Taş Sayısı** (tıklanınca desteden taş çeker), renk körü uyumlu mini **Gösterge**, alt alta **`Açma` / `Çift` barajları**, açılır-kapanır **`🔗` link çubuğu** (video yüklenince otomatik kapanır), küçültme (aynı genişlikte `38px` çubuk) ve 8 kenar/köşe görünmez yeniden boyutlandırma tutamaçları yer alır.
- **YouTube IFrame API + Hızlı Kapanan Özel Kontrol Çubuğu (`controls=0`) & Kalite Menüsü:**
  - Resmi YouTube IFrame Player API (`controls: 0`) tembel yüklenir; oynatıcı altındaki 32px `.yt-controls` çubuğu (`⏯`, zaman çubuğu, `dd:ss / dd:ss`, sessiz, ses kaydırıcısı ve yukarı açılan YouTube tarzı **`⚙` Kalite Menüsü** [`1080p / 720p / 480p / 360p / Otomatik` + canlı `getPlaybackQuality()` etiketi]) imleç ayrılınca `0.18s` içinde gizlenir.
  - Seçilen kalite modu sanal iframe ölçekleme (`computeYouTubeVirtualFrameLayout`, `transform: translate(-50%, -50%) scale(...)`) ile videoyu kesmeden ABR'yi yönlendirir; pencere küçültülünce iframe `256×144`'e çekilerek veri tüketimi düşürülür.
- **Seviye 2 Canlı Senkron İzleme (`src/net/types.ts`, `src/net/roomNode.ts`):**
  - `RoomState` ve `stateHash`'e dokunmayan bant dışı PeerJS `media_sync` mesajlarıyla odaya yayın yapılır (sonradan katılanlara mevcut yayın anlık güncel saniyesiyle iletilir, kopunca temizlenir). Alıcı cihaz kendi yerel `receivedAtMs` damgasını kaydettiği için iki cihaz arasındaki sistem saati farklarından etkilenmeden kaymasız senkron çalışır.
  - Video açan oyuncunun rakip ıstakasındaki isminin yanında tıklanabilir **`▶`** rozeti görünür; tıklanınca `Senkron: <Ad>` modunda canlı takip başlar (video değişimi, oynat/duraklat, ileri-geri sarma ve 4 sn heartbeat ile `> 1.8 sn` kayma/reklam düzeltmesi). Kendi linkini yapıştırma veya oynat/duraklat/sarma eylemi izleyiciyi temiz biçimde bağımsız yayına geçirir.

## Aşama 5 Kapanış Özeti
- **Proje Adı, Modlar ve 3 Özel Bot Karakteri (`src/config/`):**
  - Proje **`colokey101`** olarak adlandırıldı (`package.json`, `index.html`, lobi ve PWA manifesti).
  - Otomatik `"Sıralama dışı"` kavramı kaldırıldı; maç öncesi elle seçilen **`Kapışma`** (sıralamaya dahil, varsayılan `ranked: true`) ve **`Isınma`** (sıralamasız, `ranked: false`) modları eklendi. Çevrimdışı tek kişilikte de serbestçe seçilebilir, tüm ayarlar (`Kapışma`/`Isınma` dahil) yerelde hatırlanır ve 1v3 bot maçından çıkıldığında maç doğrudan iptal olur (firar cezası yok).
  - Ana lobi ve açılan tüm alt pencereler (`Ayarlar`, `Sıralama`, `Profil & Yedek`, `Aç`, `Puan Tablosu`, `El/Maç Sonu`, `Çıkış Onayı`) sabit `1280×720` sahneye yakın tek ortak `1240×688` çerçeve boyutunda ve 5 sütunlu kaydırmasız ayar ızgarasıyla birleştirildi.
  - Sabit kimlikli 3 bot karakteri (`src/config/bots.ts`) eklendi: **`Polat Perimdar`**, **`Joker Ziya`**, **`Gösterge Necmi`**. `Kapışma` maçlarında gerçek karakterler olarak sıralamaya katılırlar.
- **P2P Kayıt Bütünlük Sertleştirmesi (`src/core/hash.ts`, `src/match/scoring.ts`, `src/storage/matchStore.ts`, `src/net/matchSync.ts`, `src/net/roomNode.ts`):**
  - Her `MatchRecord` bitişte SHA-256 `recordHash` ile mühürlenir; `verifyMatchRecordIntegrity` hem SHA-256 özetini hem el-toplam / ceza-toplam / takım-toplam / kazanan tutarlılığını doğrular.
  - P2P eşitleme yalnızca eklemeli (union-only) + in-flight tekilleştirmelidir; yerelde sağlam kayıt asla ezilmez, bozuk kayıt varsa sağlam eşten otomatik onarılır (self-heal). Maç sonu hamlesinde yürütücü düşse bile devralan yürütücü son `finalMatchRecord` kaydını güvenceye alır.
- **Sıralama, Karşılaşma ve Puan Grafiği (`src/stats/`, `src/ui/statsModal.ts`):**
  - **Az puan daha iyi (*fewer is better*):** Oyuncular arası çıkarma/toplama olmadan doğrudan 101 Okey puanı kullanılır; ana sıralama ölçütü **Ortalama Puan (`Toplam Puan / Toplam Maç`)** (artan sıra — en düşük ortalama 1. sırada), ayrıca toplam puan, toplam maç, galibiyet %, en iyi/kötü maç, son 5 maç, bitiş türleri ve yenen ceza gösterilir.
  - Bireysel (`Tümü / Eşsiz / Eşli`), Takım (`Ali+Ayşe` = `Ayşe+Ali`), Karşılaşma (eş olunan maçlar oyuncu karşılaşmasına girmez) ve renk körü uyumlu saf SVG Puan Grafiği (ters Y ekseni: düşük/iyi puan yukarıda, farklı çizgi stili + nokta şekli + ad etiketi) eklendi.
- **PWA ve GitHub Pages (`public/`, `.github/workflows/deploy-pages.yml`):**
  - `manifest.webmanifest`, `icon.svg`, `icon-192.png`, `icon-512.png`, PeerJS trafiğine dokunmayan `sw.js` ve otomatik GitHub Pages yayın iş akışı eklendi.
- **Doğrulama:** **10 test dosyasında 88 test yeşil**, `tsc --noEmit` ve `vite build` hatasız.

## Son Güncellemeler (Arayüz, Ayarlar, Ceza Çarpanları & El Sonu Dökümü)
- **İki Ayrı Yandan Taş Çarpanı (`src/config/ruleConfig.ts`, `src/modes/okey-101/engine.ts`, `src/ai/okey101Bot.ts`):**
  - `discardPickupMeldMultiplier` (varsayılan `×10`, `0..50`, 5'er) ve `discardPickupPairMultiplier` (varsayılan `×20`, `0..50`, 5'er; `0 = Kapalı`) iki ayrı çarpan olarak eklendi.
  - Zaten açmış oyuncunun yandan taş alıp yeni kendi seri (`add_meld`) veya yeni çift (`add_pairs`) açması da artık ilgili çarpana göre ceza yazar; seri açanın çift açana çift işlemesi (`layoff_pair_to_pairs_player`) ve okey çaldırma/işleme cezaları testlerle doğrulandı.
- **El Sonu Döküm Mantık Düzeltmesi (`src/modes/okey-101/scoring.ts`):**
  - Çift açan veya bitiş çarpanlı satırlarda önce `+29`, ardından `+58` gibi mükerrer görünen satırlar kaldırıldı; her kalem tek net satırda (`29 × 2 = +58`, `-101 × 2 = -202`) ve doğrudan `totalHandScore` toplamına eşit gösterilir.
- **Sadeleştirilmiş Ayar Ekranı (`src/ui/settingsModal.ts`):**
  - Ana alanda tam **4 × 3 (12 adet)** `−`/`+` puan ve çarpan ayarı; hemen altında ortalı **`Gelişmiş Ayarlar`** düğmesi. Açıldığında yukarıdaki 12'lik alanın tam üzerine oturur (`Okeyle bitiş çarpanı`, `Katlamalı baraj` [varsayılan açık], `Çift işleme açık` [varsayılan açık], `12-13-1 serisi açık`, `Eşli oyun`, `Kapışma modu`).
- **Sade Sıralama & Oda İçi Istaka Puanı (`src/ui/statsModal.ts`, `src/ui/gameApp.ts`):**
  - Genel sıralama sadeleştirildi (`#`, `Oyuncu`, `Ortalama Puan`, `Toplam Puan`, `Maç`, `Galibiyet` — en düşük ortalama en üstte).
  - Mevcut odadaki maç puanı (`m.scores[seat]`) doğrudan 4 oyuncunun ıstaka etiketlerine (`opp-rack__score`, `self-rack-tag__score`) eklendi.
- **İki Parçalı Dikey/Yatay Destek, Gölgesiz Yüzdelik Menü & Kompakt Onay Popupları (`src/ui/stage.ts`, `src/ui/styles.css`):**
  - `fluid-menu` (ana menü, lobi, ayarlar, sıralama, profil) telefonda hem **dikey** hem **yatay** modda tam kullanılır; `"Telefonu yatay çevir"` uyarısı yalnızca oyun masasında (`fixed-game`, `1280×720`) gösterilir.
  - Mobilde kolay dokunmak için menü öğeleri büyütüldü; çıkış/hoş geldin popupları kompakt, ortalı, gölgesiz ve büyük simetrik **`Kal` / `Çık`** düğmeli (`.modal-card--confirm`) hale getirildi.
