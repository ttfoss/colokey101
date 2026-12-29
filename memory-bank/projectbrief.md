# Proje Özeti — colokey101

## Amaç
TypeScript + Vite ile 4 kişilik, Türkçe, sabit `1280×720` ölçeklenen gerçek okey masası görünümüyle masaüstü ve yatay mobil tarayıcıda çalışan (responsive/cihaza özel yerleşim yok), backend olmadan GitHub Pages + PWA üzerinde statik çalışan 101 Okey oyunu (`colokey101`).

## Ekran, Masa ve Arayüz Kararları
- **İki Parçalı Yerleşim (Dikey/Yatay Menü + Sabit Yatay Oyun Masası):** Ana menü, lobi, ayarlar, sıralama ve profil ekranları (`.fixed-stage--fluid`) yüzdelik ekran oranlarıyla masaüstü, yatay mobil ve dikey mobilde (gölgesiz, büyük dokunma hedefleriyle) çalışır. Oyun masası (`fixed-game`) sabit `1280×720` sahne olarak oranı bozulmadan ölçeklenir; boşluklar masa renginde (`#24384A`) kalır.
- **Mobil Yatay ve Geri Tuşu:** Oyun masası (`fixed-game`) telefonda yalnızca yatay ekranda oynanır; dikeyde yalnızca oyun içindeyken `"Telefonu yatay çevir"` uyarısı gösterilir (menü/lobi/ayarlar/sıralama dikeyde serbestçe kullanılabilir). Sürüklerken sayfa kaymaz veya yakınlaşmaz (`touch-action: none`, Pointer Events; HTML5 drag-and-drop API kullanılmaz). Telefonda geri tuşu ve geri kaydırma hareketi oyundan veya odadan asla çıkarmaz (History API ile yönetilir, oda linki bozulmaz): açık panel, menü veya pencere varsa yalnızca en üsttekini kapatır; hiçbiri açık değilse hiçbir şey yapmaz. Odadan çıkış yalnızca menüden ve kompakt, ortalı, büyük simetrik `Kal`/`Çık` onay penceresiyle yapılır.
- **Gerçek Okey Masası Yerleşimi:** Üst şerit, işlem şeridi, oyuncu kutuları ve çerçeveler yoktur.
  - Tam ortada deste (üstünde kalan taş sayısı) ve gösterge durur; okey ayrıca gösterilmez. Yanında küçük yazıyla güncel açma limiti yazar (ör. `"Açma 136 · Çift 6"`).
  - Köşelerde yalnızca atılan taşlar bulunur (isim yoktur): sağ alt ben, sağ üst sağımdaki, sol üst karşımdaki, sol alt solumdaki (alabileceğim taş).
  - **Rakip Istakaları, İsimler ve Oda Puanı:** Diğer üç oyuncunun ıstakasının dış yüzü masanın üst, sol ve sağ kenarında ince ahşap şerit olarak görünür; ad, mevcut odadaki güncel maç puanı (`Xp`) ve kalan taş sayısı şeridin üstünde ıstakaya paralel yazar (üstteki düz, yandakiler dik). Oyuncunun kendi adı, oda puanı ve taş sayısı kendi ıstakasının kenarında durur. El bazlı puan tablosu menüden açılır.
  - Eli başlatanın adının yanında el boyunca zar simgesi durur. İlk el başlayan rastgele seçilir, sonraki ellerde sağdaki oyuncu başlar.
- **Sıra Gösterimi:** Sırası gelenin ıstaka şeridinde ok ve beyaz çerçeve bulunur. Sıra oyuncudaysa kendi ıstakası da kalın beyaz çerçeveyle yavaşça parlayıp söner. Sıra bildirimi için popup veya bildirim kullanılmaz; ayardan kapatılabilen kısa, hafif bir ses çalar.
- **Açılan Perler ve Per Paneli:**
  - Herkesin perleri masada kendi tarafında ve kendi yönünde görünür: benimkiler düz, karşımdaki ters, yandakiler yatık. Masadaki perler yalnızca görüntüdür.
  - Dizilim ve boyut otomatiktir: `48px` taşla başlar, alan dolunca `32px`'e kadar küçülür; perler üst üste binmez, deste ve köşelere taşmaz.
  - Bir oyuncunun per grubuna dokununca o oyuncunun sekmesi açılır (sıra oyuncuda değilken de açılabilir): arkadaki masa hafif görünür, içeride ikinci oyuncu adı ve saran kutu yoktur. Her sekmede ad, taş sayısı ve durum (`"Açtı"`, `"Çift açtı"`, `"Açmadı"` / kendi sekmemde `"Açmadınız"`) yazar. Perler kaydırma olmadan paneli dolduracak şekilde büyüyüp sıralara yayılır.
  - İşleme ve okey alma panelden yapılır (taşı seçip pere dokunarak veya sürükleyerek); hangi pere işlenebileceği önceden belli edilmez. Taş otomatik doğru yere işlenir; yalnızca iki uca da uyuyorsa o perin sağında ve solunda `"İşle"` düğmeleri çıkar. Çift işleme açıksa, seri/grupla açmış oyuncu panelde çift açmış oyuncunun sekmesinde iki taşı seçip alana dokunarak veya sürükleyerek çift işleyebilir. Istaka panel açıkken görünür ve kullanılabilir kalır; panel işlemeden sonra açık kalır.
- **Istaka, Açma ve Sürükleme İzolasyonu:**
  - 2 sıra × 15 yuva, `80px` geniş taşlar; sürükleme ve dokunma Pointer Events ile çalışır. Istaka dizilimi tamamen yereldir; başkasının hamlesi ıstaka DOM'unu yeniden çizmez ve aktif sürüklemeyi kesmez. Sürükleme yarıda kalırsa taş eski yuvasına döner (kayıp/çoğalma olmaz).
  - `"Seri diz"`, `"Çift diz"` ve `"Geri al"` yoktur; tek `"Diz"` düğmesi vardır. Oyuncu taşlara sırayla dokunur, `"Diz"` onları seçilen sırayla yan yana blok yapar; yer yoksa diğer blokları bozmadan kaydırır. Per aramaz, önermez.
  - Desteden çekilen taş hiçbir şekilde geri konamaz. Tek istisna: yandan alınıp kullanılamayan taş alındığı yere (sol alt köşeye) geri sürüklenip (veya seçilip dokunularak) bırakılabilir ve desteden çekilir; o tur açılan/işlenen taşlar da eski ıstaka dizilimi korunarak ele döner, geri bırakılan taş aynı tur yeniden alınamaz.
  - Per hesabını oyuncu yapar: per toplamı, çift sayısı, per çizgisi veya geçerlilik ipucu hiçbir yerde gösterilmez.
  - `"Aç"` düğmesi sıra oyuncudayken taş çektikten sonra hep görünür. Basınca ıstakadaki her sıra soldan sağa okunur ve geçerli perler/çiftler boşluk gerekmeden algılanır (taş sırası değiştirilmez, boş yuva böler, üst ve alt sıra bağlanmaz; birden fazla ayırma varsa en çok taşı kullanan, eşitlikte en yüksek puanlı seçilir). Pencerede `"Per aç"` ve `"Çift aç"` seçenekleri bulunur, istenmeyenler çıkarılabilir, toplam puan yazmaz. Geçersiz açışta taşlar eski ıstaka dizilimi korunarak ele döner, ceza olmaz; yalnızca `"Baraj tutmuyor"` veya `"Geçersiz per var"` yazar.
- **Taş Görünümü (Erişilebilirlik / Renk Körü Dostu):**
  - Tüm taşlar sabit krem `#FBF3DC`, ince gri kenarlık. Sayı büyük ve kalın; altında aynı renkte dolu büyük yuvarlak, içinde her zaman görünen harf:
    - Siyah `#000000` = `A` (beyaz harf)
    - Mavi `#0049F2` = `B` (beyaz harf)
    - Kırmızı `#BF2600` = `C` (beyaz harf)
    - Sarı `#FFBE26` = `D` (siyah harf)
  - Ayarlardan harf yerine sembol seçilebilir: `A ▲`, `B ●`, `C ■`, `D ★`.
  - Sayıda ve yuvarlakta kontur olmaz. Taşların üstünde `"OKEY"` veya `"SAHTE"` metin etiketi bulunmaz:
    - **Gerçek Okey:** Normal taş görünümü + taşın çevresinde kalın altın şerit; krem üstünde kaybolmaması için şeridin iç ve dış kenarında ince koyu çizgi bulunur. Bu şerit başka hiçbir taşta kullanılmaz.
    - **Sahte Okey:** Sayı, harf, renkli yuvarlak, altın şerit ve ek metin yoktur; ortasında büyük, siyah, klasik yonca benzeri özgün bir motif bulunur (`★` kullanılmaz).
  - Renkler tek dosyada sabit durur, tonları değiştirilmez.
  - Kırmızı-yeşil renk körlüğü uyumu: hiçbir bilgi yalnızca renkle verilmez; uyarı ve seçimde kırmızı/yeşil kullanılmaz. Kalın beyaz çerçeve yalnızca sıra, seçili taş ve bırakma alanı için kullanılır.

---

## Temel Gereksinimler ve Modülerlik
- **Modülerlik:** Ortak taş mantığı (106 taş, gösterge, okey, sahte okey, seri/grup/çift doğrulama) `src/core/` altında, 101 Okey kural ve puanlama motoru `src/modes/okey-101/` altında ayrılmıştır. `12-13-1` standart ayarda AÇIKTIR (`13`'ten sonra sonda gelen `1` taşı `14` puan sayılır: `12-13-1 = 39`, `10-11-12-13-1 = 60`; elde kalan veya işlek atılan `1` yine `1` puandır; 13 ile biten seriye 1 işlenebilir ve işlek taş sayılır); `13-1-2` geçersizdir.
- **Çok Oyunculu (Aşama 4 — Eşler Arası Ağ ve Yürütücü):** PeerJS üzerinden herkes birbirine doğrudan bağlanır; yetkili host yoktur (ayrıntılar Bölüm C'de).

---

## Kararlar

### A. Ortak Taş Mantığı
1. Gösterge yalnızca 104 sayılı taş arasından rastgele seçilir, sahte okey gösterge olamaz (yeniden çekme mantığı yoktur). Gösterge masada açık kalır, sahte okeyler dahil kalan 105 taş karıştırılıp dağıtılır.
2. Bir perde iki gerçek okey kullanılabilir.
3. Çift = aynı renk + aynı sayı. `Taş + Okey` ve `Okey + Okey` de çift sayılır.

### B. 101 Okey Kuralları
7. **Katlamalı standart ayarda AÇIKTIR.** Önceki en yüksek açış + 1 gerekir (ör. `135` açılırsa sonraki en az `136`). Çiftte `5 → 6 → 7`. İki baraj birbirinden bağımsızdır. Elden bitmede baraj aranmaz.
8. Açmamış veya açmış oyuncu yandan taş alabilir ama o tur o taşı kullanarak açmak/işlemek zorundadır. Kullanamazsa aldığı taşı sol alt köşeye geri bırakıp desteden çeker; o tur yaptığı açış/işlemeler de eline döner, ceza yoktur. Geri bırakılan taş aynı tur yeniden alınamaz. Desteden çekilen taş hiçbir şekilde geri konamaz.
9. Oyuncu ilk kez açtığı turda masadaki perlere işleme yapabilir ve perdeki okeyi alabilir.
10. **Cezalar (Yandan Alınan Taş 10×/20×, İşlek Taş Atma, Okey Atma, Okey Çaldırma):**
    - **Yandan alınan taş cezası (her zaman taşı atana yazılır, standartta açık, ayardan kapatılabilir):**
      - Sıradaki oyuncu atılan taşı alıp onunla elini ilk kez açarsa veya masadaki bir pere işlerse (okey alma ve çift işleme dahil): `taşın sayısı × 10` (ör. `7` için `70`).
      - Sıradaki oyuncu o taşı çift açışında kullanırsa: `taşın sayısı × 20` (ör. `7` için `140`).
      - Atılan taş işlekse (13 ile biten seriye 1 işlenebildiği için o 1 de işlek sayılır) ve sıradaki oyuncu almazsa veya alıp geri bırakırsa: işlek taş cezası (ayardaki tutar, standart `101`).
      - Aynı taş için bu cezalardan yalnızca biri yazılır; bu nedenle ceza sıradaki oyuncunun turu bitince kesinleşir. El, sıradaki oynamadan biterse (deste son taşı atılınca) işlek taş cezası hemen yazılır.
      - Bitiş taşı olarak atılan taş ceza almaz. Gerçek okey atma cezası aynen kalır, 10 kat uygulanmaz (çifte ceza olmaz). Sahte okeyde yerine geçtiği taşın sayısı kullanılır.
      - 10 kat kuralı ayardan kapatılırsa işlek taş her durumda ayardaki sabit tutarı yazar.
    - **Okey çaldırma cezası:** Masadaki bir perden veya çiftten okeyi başka bir oyuncu alırsa, o okeyi masaya koyan oyuncuya ceza yazılır. Kendi okeyini geri alana ve eşli oyunda eşinin okeyini alana ceza yazılmaz.
    - **Ceza tutarları, ayarları ve el sonu dökümü:** İşlek taş atma, okey atma ve okey çaldırma cezalarının her biri ayar ekranında yalnızca `"-"` ve `"+"` düğmeleriyle 101'er artar/azalır: `Kapalı (0), 101, 202, 303 ... 1010` (standart `101`); 10 kat kuralı açılıp kapatılabilir (standart açık). Her ihlalde seçili tutar/hesap aynen eklenir; aynı oyuncunun sonraki cezaları büyümez, bitiş çarpanları cezayı etkilemez. El sonu dökümünde her ceza nedeni ve hesabıyla ayrı satırda görünür (ör. `"Attığın 7 ile açıldı: 7 x 10 = 70"`).
11. Çarpanlar çarpılır: çift açan (`x2`), okeyle bitişte (`x2`) toplam `x4` yer.
12. Çiftle veya okeyle bitişte biten `-202`, açmayan `404` alır. İkisi birdense `-404` ve `808`.
13. Elden bitme ayrı bir `x2`'dir. Elden bitmede baraj (101 veya katlamalı barajı) aranmaz; aynı turda en az bir geçerli kendi perini açıp (gerekirse masadaki perlere de işleme yaparak) tüm elini kapatıp son taşı atması geçerlidir. Tur sonunda eli bitmiyorsa normal baraj geçerlidir; barajı geçmeyen açış kabul edilmez ve taşlar oyuncunun eline geri döner. Masada açılmış per varsa `10 çift + masaya işlenen 1 taş + atılan 1 taş = 22` ile elden çiftle bitmek de geçerlidir; hem elden hem çift çarpanı uygulanır (biten `-404`, açmayan `808`; okey atılırsa `x8`).
14. Deste biterse el hemen biter (son taşı çeken oyuncu taşını attığında sıradaki oyuncunun yerden alma hakkı olmaz). Kimse `-101` almaz; açmayan `202`, açan el toplamı, çift açan `x2` alır.
15. Elde kalan gerçek okey `101` puan sayılır (açmamış oyuncuda sabit `unopenedScore x çarpan` uygulanır, ek `101` eklenmez; açmış oyuncuda el toplamına girip çarpanla çarpılır). Sahte okey, temsil ettiği taşın sayısı kadar puan sayılır.
16. Eşli oyunda eşler `0-2` ve `1-3` koltuklarıdır. Her oyuncu masaya işlemek için kendisi açmalıdır. (Eşli puan ve ceza kaydı Madde 27'ye göre yapılır.)
16a. **Çift açan ve çift işleme kuralları:** Çiftle açan oyuncu, açtığı tur dahil, masadaki seri/grup perlerine taş işleyebilir, okey alabilir ve yeni çift açabilir; ancak yeni seri/grup peri hiçbir zaman açamaz. Seri/grupla açmış oyuncu kendi adına çift açamaz, ancak **çift işleme** ayarı açıksa (standartta açık) elindeki geçerli bir çifti çift açmış herhangi bir oyuncunun alanına işleyebilir: bu hamle kendi adına çift açış sayılmaz, puan çarpanı değişmez; yandan alınan taş bu çiftte kullanılırsa kullanılmış sayılır.
16b. **Son taş zorunluluğu:** Bitmek için elde atılacak son 1 taş kalması zorunludur; 0 taşla bitiş geçersizdir. Oyuncunun elinde atacak taş bırakmayan açış, yeni per/çift veya işleme hamlesine izin verilmez ve nedenini belirten hata mesajı döndürülür.
16c. **Perden ve çiftten okey alma:** Okey alabilmek için oyuncunun açmış olması gerekir (ilk kez açtığı tur dahil). 3'lü gruptan okey almak için eksik renklerden herhangi birini koymak yeterlidir (okey alındıktan sonra per geçerli kalmalıdır). Seride ve çiftten okey yalnızca yerine geçtiği taşın aynısıyla alınır. Alınan okey o tur kullanılmak zorunda değildir, elde tutulabilir (el sonunda elde kalırsa `101` sayılır).

### C. Masa, Bot, Çok Oyunculu Bağlantı (Aşama 4) ve İş Akışı
17. **Yetkili Host Yok & Eşler Arası Yürütücü (Aşama 4):**
    - Yetkili host yoktur. Odayı kuran yalnızca maç ayarlarını seçer; telefon da oda kurabilir. Herkes `"Hazır"` deyince oyun başlar, boş koltuklara bot oturur.
    - Herkes birbirine doğrudan bağlanır (PeerJS tam ağ). Arka planda tek bir cihaz **yürütücü** olur: hamleleri doğrular, sıralar ve botları oynatır. Yürütücünün arayüzde hiçbir ayrıcalığı veya belirtisi yoktur.
    - Başkasının taşı arayüzde gösterilmez; hileye karşı başka önlem gerekmez.
18. **Durum Kopyalama, Yürütücü Devri ve Bozuk Kopya Kurtarma (Aşama 4):**
    - Her hamleden sonra tam oyun durumu sürüm numarası ve özetle (hash) tüm bağlı cihazlara kopyalanıp yerelde saklanır. Bağlı başka cihaz varsa hamle, en az bir diğer cihaza kopyalanınca kesinleşir.
    - Yürütücü düşerse giriş sırasındaki ilk bağlı bilgisayar, yoksa ilk bağlı telefon otomatik olarak yürütücülüğü devralır. Aynı anda iki yürütücü oluşması engellenir.
    - Özeti tutmayan veya 106 taş sayımı bozuk olan kopya yok sayılıp sağlam cihazdan yenilenir. Sağlam kopyalarda en yüksek sürüm geçerlidir; aynı sürümde fark varsa çoğunluk, eşitlikte yürütücünün kopyası geçerli sayılır. Hiç sağlam kopya yoksa el iptal edilip önceki ellerin puanlarıyla yeniden dağıtılır.
    - Oda linki, odayı kuran kişi düşse de çalışır. Herkes düşse bile kopyası olan biri linke dönünce oyun kaldığı yerden kurulabilir.
19. `xdo` yalnızca sıradaki tek aşamayı uygular, sonra durur. Her aşama sonunda Memory Bank güncellenir ve commit atılır; commit'lere yapay zekâ imzası veya `Co-Authored-By` eklenmez.
20. **Kopma, Botla Devam, Mola ve Oylamalar (Aşama 4):**
    - Hamle süresi yoktur. Oyuncu düşünce (ekran kilitlenmesi veya uygulama değişimi dahil) oyun hemen durur; oyuncu aynı linke dönünce koltuğuna otomatik oturup devam eder.
    - Kopmadan 1 dakika sonra kalan oyunculara `"Botla devam"` seçeneği çıkar; çoğunluk isterse geçici bot oturur, istemezse beklenir. Asıl oyuncu dönünce koltuğunu bottan geri alır. Geçici bot maçı botlu yapmaz, sonuç asıl oyuncuya yazılır.
    - **Mola:** En az 2 insan isterse oyun 1 dakika durur ve tekrar tekrar istenebilir; herkes `"Hazır"` derse erken biter. Tek insan varsa kendi isteği yeterlidir.
    - Oylamalar oyunu kapatmayan küçük bir düğmede durur.
21. **Koltuk Devralma (Aşama 4):**
    - Oyuncu ayrılınca veya kopunca çoğunluk onayıyla geçici bot geçebilir; maç botla biterse puan ve cezaların tamamı ayrılana yazılır. Koltuk botta olduğu sürece asıl oyuncu dönüp devam edebilir.
    - Başkası oturmak isterse **çoğunluk onayı** gerekir (host onayı yerine). Oturan kişiye o anki puan gösterilir ve seçim yaptırılır:
      - **(a) Puanı devral:** Maçın tüm sonucu oturana yazılır, ayrılana hiçbir şey yazılmaz.
      - **(b) Devralma:** Oturan yalnızca oynar, maçın tüm sonucu ayrılana yazılır.
    - Seçim oturduktan sonra değiştirilemez. Başkası oturduysa asıl oyuncu o koltuğa ancak koltuk yeniden boşalırsa dönebilir.
    - Eşli oyunda takım sonucu, sonucun yazıldığı kişiye göre belirlenir: (a)'da yeni ikiliye, (b)'de eski ikiliye.
    - Maçta zaten oturan biri ikinci bir koltuğu alamaz. Devralma maçı botlu yapmaz.
    - Baştan bota ait koltuklarda sonradan oturan oynar ancak o maç istatistiğine yazılmaz. Uygun koltuk yoksa yeni gelen `"masa dolu"` mesajı görür.
21a. **Aşama 4 Zorunlu Dayanıklılık Testleri:** Yürütücünün hamle ortasında düşmesi, aynı anda iki kişinin düşmesi, 3 kişinin düşüp dönmesi, iki yürütücü oluşma ihtimali ve bozuk kopya kurtarma senaryoları test edilmelidir.
22. Kalıcı botların özel karakter adları vardır: **`Polat Perimdar`**, **`Joker Ziya`**, **`Gösterge Necmi`** (sabit kalıcı `playerId`, arayüzde `BOT` etiketi, 1–2 saniye hamle gecikmesi). Geçici kopma botları `"Bot (AsılAd)"` biçiminde gösterilir. Kalıcı 3 bot karakteri `Kapışma` sıralamasında gerçek karakterler olarak yer alır.

### D. Kural Yapılandırması, Sıralama ve Kayıt
23. Hiçbir ceza, ödül, çarpan veya baraj koda gömülmez; hepsi tek bir `RuleConfig`'den gelir (`mode: "101"`). Standart ayar tek dosyada sabit durur: önceki maddelerdeki değerler, 5 el, `ranked: true` (`Kapışma`), `12-13-1` açık, çift işleme açık, katlamalı açık, yandan alınan taş 10 kat/20 kat cezası açık, üç ceza türü `101`.
24. Ayar ekranı ve `Kapışma` / `Isınma` modları: Odayı kuran maçtan önce kuralları ve puanları değiştirebilir (ilk seri/çift açış barajları ayar ekranında yoktur, 101 / 5 sabit kalır; tüm sayısal alanlar ve cezalar elle yazılmadan `"-"`/`"+"` düğmeleriyle değişir — puanlar/cezalar 101'er, yandan taş seri/çift çarpanları ayrı ayrı 5'er, el sayısı ve diğer çarpanlar 1'er), adla kaydedip JSON olarak dışa/içe aktarabilir, standarda dönebilir. Ana ayar ekranında tam **4 × 3 (12 adet)** temel puan/çarpan ayarı yer alır; hemen altında ortalı **`Gelişmiş Ayarlar`** düğmesine basılınca aynı 12'lik alan üzerinde `Okeyle bitiş çarpanı`, `Katlamalı baraj`, `Çift işleme açık`, `12-13-1 serisi açık`, `Eşli oyun` ve `Kapışma modu` açılır. Ayarlar lobide herkese görünür, oyun başlayınca kilitlenir ve yerelde hatırlanır (`Kapışma`/`Isınma` dahil). **Otomatik `"Sıralama dışı"` kavramı yoktur:** kural veya puan değiştirmek maçı sıralama dışı yapmaz; çevrimdışı tek kişilikte de `Kapışma` seçilebilir (1v3 bot maçından çıkılınca maç iptal olur, firar cezası yoktur).
25. Sıralama kalıcıdır; lig, sezon veya sıfırlama yoktur ve yalnızca 101 Okey `Kapışma` maçlarını toplar. Maç spamlama avantajını engellemek için sıralama **maç başı ortalama puana** göre yapılır; bu nedenle 1v3 bot dahil tüm `Kapışma` maçları tek ana sıralamada toplanır ve 3 bot karakteri (`Polat Perimdar`, `Joker Ziya`, `Gösterge Necmi`) de sıralamada gerçek karakterler olarak listelenir. Baştan bot koltuğunu sonradan devralan insanın o maçı kendi istatistiğine yazılmaz (`excludeFromStats: true`).
26. Puanlama yönü (**az puan daha iyi / fewer is better**, oyuncular arası çıkarma/toplama yok):
    - Her oyuncunun her `Kapışma` maçındaki puanı kendi gerçek 101 Okey maç puanıdır (`totalScore`).
    - **Ana sıralama ölçütü:** **Ortalama Puan** = `Toplam Puan / Toplam Maç` (en düşük / en eksi ortalama **1. sırada**). Örnek: `Ben: -101 toplam | 1 maç | -101 ort.` > `Sen: 400 toplam | 2 maç | 200 ort.`
    - Toplam puan ve toplam maç ayrıca gösterilir.
27. Eşli oyunda herkesin puanı ve cezası kendine yazılır. Takım puanı iki eşin puanının toplamıdır (`pA + pB`); takım tablosunda **takım ortalama puanı** (`Takım Toplam Puan / Takım Maç`) ile artan (en düşük 1. sırada) sıralanır. Biri bitince eşinin o eldeki taş puanı `0`'dır, cezaları kalır. Takım tablosu yalnızca o ikilinin eş olduğu maçları toplar. `Ali+Ayşe` ile `Ayşe+Ali` aynı takımdır.
28. Yarıda çıkanın yerine (çoğunluk isterse) geçici bot geçer, maç tamamlanır ve (Madde 21'deki (a) seçeneğiyle devralınmadıysa) sonuç çıkana yazılır; maç bitmeden dönerse devam eder. Baştan botlu koltuğa sonradan oturan insan oynayabilir ama o maç onun istatistiğine yazılmaz (`excludeFromStats: true`).
29. Sıralama (Leaderboard — yalnızca `Kapışma` 101 Okey maçları): **Bireysel** ve **Takım** tabloları. Bireysel tabloda eşli ve eşsiz maçlar tek tabloda toplanır ve `"Tümü / Eşsiz / Eşli"` filtresi bulunur (varsayılan: `"Tümü"`). Varsayılan sıralama **Ortalama Puan** (az olan iyi), isteğe bağlı **Toplam Puan** (az olan iyi) veya **Kazanma Yüzdesi**. Ayrıca toplam puan, toplam maç, galibiyet, kazanma yüzdesi, en iyi maç (en düşük puan), en kötü maç (en yüksek puan), son 5 maç, bitiş türleri ve yenen ceza gösterilir.
30. Karşılaşma ekranı: İki oyuncu veya iki takım seçilince aralarındaki `Kapışma` 101 Okey galibiyet, ortalama puan ve toplam puan farkı gösterilir. Eş oldukları maçlar oyuncu karşılaşmasına girmez.
31. Grafik: Maç maç **ortalama puan** (isteğe bağlı toplam puan) gidişi (düşük/iyi puan yukarıda). Çizgiler renk körü uyumlu paletin yanında farklı çizgi stili, nokta şekli ve ad etiketiyle de ayrılır.
32. Kayıt, Hesap ve Merkezi Bulut Eşitleme (Cloudflare Worker + D1):
    - **Hesap sistemi (Cloudflare Worker + D1 — `worker/`):**
      - Benzersiz `username_key` + `PBKDF2-SHA256` tuzlu şifre özeti + kalıcı `playerId` (`users` tablosu).
      - Kayıt sırasında `Kullanıcı Adı`, `Şifre` ve sunucu gizli anahtarıyla korunan **Kayıt Parolası** (`REGISTER_SECRET`) istenir.
      - Giriş yapıldığında `HMAC-SHA256` imzalı oturum tokenı (`AUTH_SECRET`) tarayıcıda saklanır; telefon, tablet ve bilgisayar arasında yalnızca kullanıcı adı ve şifre girerek aynı hesap ve tüm maç geçmişi otomatik taşınır.
      - Oyuncu kendi şifresini `Profil & Yedek` içinden değiştirebilir (`POST /api/auth/change-password`). Şifresini unutan oyuncunun şifresi yönetici tarafından `ADMIN_SECRET` ile tek komutta geçici şifreye sıfırlanır (`POST /api/admin/reset-password`, `worker/reset-password.sh`).
      - Hesap açmak istemeyen veya çevrimdışı ilk açılışta olan oyuncu **`Hesapsız devam et (Yerel)`** ile tamamen yerel/P2P modda oynayabilir.
    - **Maç Kaydı, Bütünlük ve Offline-First Otomatik Eşitleme:**
      - Biten her maç benzersiz kimlik (`matchId`), tarih, `mode: "101"`, ayarlar, oyuncular, takımlar, el el puanlar, cezalar ve **SHA-256 `recordHash`** ile önce yerel IndexedDB'ye yazılır.
      - Bulut oturumu aktifse açılışta, girişte, maç bitiminde, internet geri gelince (`online`) ve `Sıralama` açıldığında arka planda otomatik çift yönlü eşitleme yapılır (manuel "Eşitle" düğmesi yoktur). Worker tarafında da `verifyMatchRecordIntegrity` ile SHA-256 ve el-toplam doğrulaması yapılır ve `INSERT OR IGNORE` ile çift kayıt/çakışma önlenir.
      - P2P eşitleme ve manuel JSON maç yedeği (`İndir / Yükle`) yerelde korunmaya devam eder. GitHub API veya token kullanılmaz.
33. Aşamalar:
    1. Ortak taş mantığı + `RuleConfig` + maç sonucu tipi (arayüzden bağımsız, testleriyle)
    2. 101 Okey kuralları ve puanlama (arayüzden bağımsız, testleriyle)
    3. 101 Okey arayüz + ayar ekranı + botlar (tek cihazda 1 insan + 3 bot)
    4. 101 Okey çok oyunculu bağlantı (PeerJS eşler arası ağ + yürütücü + kopyalama + mola/oylama/koltuk devralma) + maç kaydı (`mode: "101"`, IndexedDB & P2P senkronizasyon)
    5. `colokey101` sıralama (bireysel + takım, ortalama puan / fewer is better, `Kapışma`/`Isınma`, 3 özel bot karakteri), karşılaşma ekranı, puan grafiği, P2P kayıt bütünlük sertleştirmesi ve PWA + GitHub Pages dağıtımı
