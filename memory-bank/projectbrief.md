# Proje Özeti — Okey & 101 Okey

## Amaç
TypeScript + Vite ile 4 kişilik, Türkçe, masaüstü tarayıcı odaklı (fareyle sürükle-bırak, mobil uyum gerekmiyor), backend olmadan GitHub Pages üzerinde statik çalışan Düz Okey ve 101 Okey oyunu.

## Temel Gereksinimler
- **Bağlantı:** PeerJS. Masayı kuran host olur, diğerleri linkle katılır. Tek doğru durum host'tadır; host her hamleyi doğrular, oyunculara yalnızca kendi taşlarını ve masadaki açık bilgiyi gönderir.
- **Modülerlik:** Ortak taş mantığı (106 taş, gösterge, okey, sahte okey, seri/grup) tek yerde; Düz Okey ve 101 ayrı modüllerdir. `12-13-1` Düz Okey'de standart açık, 101'de standart kapalı; `13-1-2` ikisinde de geçersiz.
- **Taş Görünümü (Erişilebilirlik / Renk Körü Dostu):**
  - Tüm taşlar sabit krem `#FBF3DC`, ince gri kenarlık, en az `56px` genişlik. 101'de 22 taş iki sıralı ıstakaya sığar.
  - Sayı büyük ve kalın; altında aynı renkte dolu büyük yuvarlak, içinde her zaman görünen harf:
    - Siyah `#000000` = `A` (beyaz harf)
    - Mavi `#0049F2` = `B` (beyaz harf)
    - Kırmızı `#BF2600` = `C` (beyaz harf)
    - Sarı `#FFBE26` = `D` (siyah harf)
  - Ayarlardan harf yerine sembol seçilebilir: `A ▲`, `B ●`, `C ■`, `D ★`.
  - Sayıda ve yuvarlakta kontur olmaz.
  - Renkler tek dosyada sabit durur, tonları değiştirilmez.
  - Oyunda hiçbir bilgi yalnızca renkle verilmez (sıra kimde, geçerli/geçersiz hamle vb.).

---

## Kararlar (1–33)

### A. Ortak Taş Mantığı
1. Gösterge yalnızca 104 sayılı taş arasından rastgele seçilir, sahte okey gösterge olamaz (yeniden çekme mantığı yoktur). Gösterge masada açık kalır, sahte okeyler dahil kalan 105 taş karıştırılıp dağıtılır.
2. Bir perde iki gerçek okey kullanılabilir.
3. Çift = aynı renk + aynı sayı. `Taş + Okey` ve `Okey + Okey` de çift sayılır.

### B. Düz Okey
4. Çok elli oyun. Herkes 20 puanla başlar; normal bitişte diğerlerinden 2, okey atarak veya çiftle bitişte 4, ikisi birdense 8 düşer. Biri `<= 0` olunca oyun biter, en yüksek puan kazanır. Göstergenin eşini ilk hamlesinden önce gösteren diğerlerinden 1 düşürür (ayardan kapatılabilir).
5. Bitiş taşı ayrı bir "Bitir" alanına bırakılır. El geçersizse taş geri döner, ceza yoktur.
6. Deste biterse el berabere biter, puan değişmez.

### C. 101 Okey
7. Katlamalı ayarı açıksa önceki en yüksek açış + 1 gerekir. Çiftte `5 → 6 → 7`. İki baraj birbirinden bağımsızdır.
8. Açmamış oyuncu yandan taş alabilir ama o tur o taşı kullanarak açmak zorundadır. Açamazsa taşı geri bırakır, desteden çeker, ceza yoktur. (Açmış oyuncu da yandan aldığı taşı o tur kullanmak zorundadır; kullanamazsa geri bırakıp desteden çeker, ceza yoktur.)
9. Oyuncu ilk kez açtığı turda masadaki perlere işleme yapabilir ve perdeki okeyi alabilir.
10. İşlek taş cezası açmamış oyuncu için de geçerlidir. Bitiş taşı olarak okey veya işlek taş atmak ceza değildir, okeyle bitiş puanı katlar. Cezalar sabit `+101`'dir, bitiş çarpanlarından etkilenmez. Ceza atış anında otomatik uygulanır; masada per varken gerçek okey atılırsa yalnızca okey atma cezası (`+101`) yazılır (çifte ceza olmaz). Sahte okey, temsil ettiği taş masada işlekse işlek taş cezası yer.
11. Çarpanlar çarpılır: çift açan (`x2`), okeyle bitişte (`x2`) toplam `x4` yer.
12. Çiftle veya okeyle bitişte biten `-202`, açmayan `404` alır. İkisi birdense `-404` ve `808`.
13. Elden bitme ayrı bir `x2`'dir. Elden bitmede baraj (101 veya katlamalı barajı) aranmaz; aynı turda en az bir geçerli kendi perini açıp (gerekirse masadaki perlere de işleme yaparak) tüm elini kapatıp son taşı atması geçerlidir. Tur sonunda eli bitmiyorsa normal baraj geçerlidir; barajı geçmeyen açış kabul edilmez ve taşlar oyuncunun eline geri döner. Masada açılmış per varsa `10 çift + masaya işlenen 1 taş + atılan 1 taş = 22` ile elden çiftle bitmek de geçerlidir; hem elden hem çift çarpanı uygulanır (biten `-404`, açmayan `808`; okey atılırsa `x8`).
14. Deste biterse el hemen biter (son taşı çeken oyuncu taşını attığında sıradaki oyuncunun yerden alma hakkı olmaz). Kimse `-101` almaz; açmayan `202`, açan el toplamı, çift açan `x2` alır.
15. Elde kalan gerçek okey `101` puan sayılır (açmamış oyuncuda sabit `unopenedScore x çarpan` uygulanır, ek `101` eklenmez; açmış oyuncuda el toplamına girip çarpanla çarpılır). Sahte okey, temsil ettiği taşın sayısı kadar puan sayılır.
16. Eşli oyunda eşler `0-2` ve `1-3` koltuklarıdır. Her oyuncu masaya işlemek için kendisi açmalıdır. (Eşli puan ve ceza kaydı Madde 27'ye göre yapılır.)
16a. **Çift açan oyuncunun hamleleri:** Çiftle açan oyuncu, açtığı tur dahil, masadaki seri/grup perlerine taş işleyebilir, okey alabilir ve yeni çift açabilir; ancak yeni seri/grup peri hiçbir zaman açamaz. (Seri/grup ile açan da yeni çift açamaz.)
16b. **Son taş zorunluluğu:** Bitmek için elde atılacak son 1 taş kalması zorunludur; 0 taşla bitiş geçersizdir. Oyuncunun elinde atacak taş bırakmayan açış, yeni per/çift veya işleme hamlesine izin verilmez ve nedenini belirten hata mesajı döndürülür.
16c. **Perden ve çiftten okey alma:** Okey alabilmek için oyuncunun açmış olması gerekir (ilk kez açtığı tur dahil). 3'lü gruptan okey almak için eksik renklerden herhangi birini koymak yeterlidir (okey alındıktan sonra per geçerli kalmalıdır). Seride ve çiftten okey yalnızca yerine geçtiği taşın aynısıyla alınır. Alınan okey o tur kullanılmak zorunda değildir, elde tutulabilir (el sonunda elde kalırsa `101` sayılır).

### D. Masa, Bot, Bağlantı ve İş Akışı
17. Hamle süresi yoktur. Host, bekleten oyuncunun koltuğunu geçici olarak bota verebilir; maç botlu sayılmaz, sonuç oyuncuya yazılır, dönünce devam eder.
18. Host sayfayı yanlışlıkla yenilerse masa kaybolmaz: tam durum `localStorage`'a kaydedilir, aynı oda koduyla devam edilir.
19. `xdo` yalnızca sıradaki tek aşamayı uygular, sonra durur. Her aşama sonunda Memory Bank güncellenir ve commit atılır; commit'lere yapay zekâ imzası veya `Co-Authored-By` eklenmez.
20. Oyun, host "Başlat"a basınca başlar; o an boş olan koltuklara bot oturur. Host başlatmadan önce koltukların yerini değiştirebilir.
21. Koltuk devralma ve bağlantı kopması:
    - Oyuncu ayrılınca veya kopunca yerine bot geçer. Maç botla biterse puan ve cezaların tamamı ayrılana yazılır.
    - Koltuk botta olduğu sürece asıl oyuncu dönüp devam edebilir.
    - Başkası oturmak isterse host onaylar. Oturan kişiye o anki puan gösterilir ve seçim yaptırılır:
      - **(a) Puanı devral:** Maçın tüm sonucu oturana yazılır, ayrılana hiçbir şey yazılmaz.
      - **(b) Devralma:** Oturan yalnızca oynar, maçın tüm sonucu ayrılana yazılır.
    - Seçim oturduktan sonra değiştirilemez. Başkası oturduysa asıl oyuncu o koltuğa ancak koltuk yeniden boşalırsa dönebilir.
    - Eşli oyunda takım sonucu, sonucun yazıldığı kişiye göre belirlenir: (a)'da yeni ikiliye, (b)'de eski ikiliye.
    - Maçta zaten oturan biri ikinci bir koltuğu alamaz. Devralma maçı botlu yapmaz.
    - Baştan bota ait koltuklarda sonradan oturan oynar ancak o maç istatistiğine yazılmaz. Uygun koltuk yoksa yeni gelen "masa dolu" mesajı görür.
22. Botların adında "Bot" yazar ve hamleleri 1-2 saniye beklemelidir.

### E. Kural Yapılandırması, Sıralama ve Kayıt
23. Hiçbir ceza, ödül, çarpan veya baraj koda gömülmez; hepsi tek bir `RuleConfig`'den gelir. Standart ayar tek dosyada sabit durur: önceki maddelerdeki değerler, 101'de 5 el, `12-13-1` kapalı, katlamalı kapalı, cezalar açık. 101'de eşli oyun açık olduğunda diğer kurallar standartsa yine standart (sıralamaya dahil) sayılır.
24. Ayar ekranı: Host maçtan önce tüm kuralları ve puanları değiştirebilir, adla kaydedip JSON olarak dışa/içe aktarabilir, standarda dönebilir. Ayarlar lobide herkese görünür, oyun başlayınca kilitlenir. Standarttan farklı ayarla oynanan maçta "sıralama dışı" yazar.
25. Sıralama kalıcıdır; lig, sezon veya sıfırlama yoktur. Düz Okey ve 101 ayrı tutulur. Standart ayarla, 4 insanla başlayan maçlar ana sıralamaya girer. Standart ayarlı botlu maçlar ayrı "Botlara karşı" sekmesinde aynı istatistiklerle tutulur, botlar listelenmez.
26. Bireysel net puan (artı her zaman iyi):
    - **101 eşsiz:** `diğer üç oyuncunun puan ortalaması - kendi puanı`
    - **101 eşli:** `iki rakibin puan ortalaması - kendi puanı`
    - **Düz Okey:** `kendi puanı - diğer üç oyuncunun puan ortalaması`
27. Eşli oyunda herkesin puanı ve cezası kendine yazılır. Takım puanı iki eşin puanının, takım net puanı da net puanlarının toplamıdır (ayrı hesap yazılmaz). Biri bitince eşinin o eldeki taş puanı `0`'dır, cezaları kalır. Takım tablosu yalnızca o ikilinin eş olduğu maçları toplar. `Ali+Ayşe` ile `Ayşe+Ali` aynı takımdır.
28. Yarıda çıkanın yerine bot geçer, maç tamamlanır ve (Madde 21'deki (a) seçeneğiyle devralınmadıysa) sonuç çıkana yazılır; maç bitmeden dönerse devam eder. Devralma maçı botlu yapmaz. Baştan botlu maça sonradan giren kişi oynayabilir ama o maç onun istatistiğine yazılmaz.
29. Leaderboard: bireysel ve takım tabloları. 101 bireysel tablosunda eşli ve eşsiz maçlar tek tabloda toplanır ve "Tümü / Eşsiz / Eşli" filtresi bulunur (varsayılan: "Tümü"). Varsayılan sıralama toplam net puan, isteğe bağlı maç başına ortalama. Ayrıca maç, galibiyet, kazanma yüzdesi, en iyi ve en kötü maç, son 5 maç, bitiş türleri, yenen ceza gösterilir.
30. Karşılaşma ekranı: İki oyuncu veya iki takım seçilince aralarındaki galibiyet ve toplam puan farkı gösterilir. Eş oldukları maçlar oyuncu karşılaşmasına girmez.
31. Grafik: Maç maç toplam net puan. Çizgiler renkle birlikte ad etiketi ve çizgi stiliyle de ayrılır.
32. Kayıt: İlk girişte ad seçilir, kalıcı `playerId` üretilir, profil dışa/içe aktarılabilir. Biten her maç benzersiz kimlik, tarih, mod, ayarlar, oyuncular, takımlar, el el puanlar ve cezalarla IndexedDB'ye yazılır. Oyuncular bağlanınca kayıtlar maç kimliğine göre çift oluşmadan birleştirilir. JSON yedek alma/yükleme vardır. GitHub API veya token kullanılmaz.
33. Aşamalar:
    1. Ortak taş mantığı + `RuleConfig` + maç sonucu tipi + Düz Okey (arayüzden bağımsız, testleriyle)
    2. 101 Okey kuralları ve puanlama (arayüzden bağımsız, testleriyle)
    3. Arayüz + ayar ekranı + botlar (tek cihazda iki mod)
    4. Çok oyunculu bağlantı (PeerJS) + maç kaydı (IndexedDB & senkronizasyon)
    5. Leaderboard, karşılaşma ekranı ve grafik
