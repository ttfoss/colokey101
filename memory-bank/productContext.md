# Ürün Bağlamı (Product Context)

## Neden Bu Proje?
Arkadaş gruplarının kurulum veya sunucu gerektirmeden, yalnızca bir tarayıcı linkiyle (veya PWA olarak ana ekrana ekleyerek) masaüstü ve yatay mobil tarayıcıda gerçek masa kurallarına sadık `colokey101` oynayabilmesi; renk körlüğü yaşayan kullanıcılar dahil herkesin taşları, oyun durumunu ve istatistikleri hatasız ayırt edebilmesi.

## Kullanıcı Deneyimi İlkeleri
- **Sade Gerçek Okey Masası (Sabit 1280×720):** Üst şerit, işlem şeridi veya oyuncu kutusu kalabalığı yoktur. Tek sabit `1280×720` sahne oranı korunarak ekrana ölçeklenir, boşluklar `#24384A` masa renginde kalır. Mobilde yalnızca yatay ekran desteklenir (dikeyde `"Telefonu yatay çevir"`), geri tuşu/kaydırma oyundan çıkarmaz.
- **Gerçek Masa Hissi ve Zihinsel Hesap:** Per toplamı, çift sayısı, per çizgisi veya geçerlilik ipucu hiçbir yerde gösterilmez; per hesabını oyuncu yapar. Tek `"Diz"` düğmesi seçilen taşları seçilen sırayla yan yana blok yapar, öneri yapmaz. Masadaki perler her oyuncunun kendi tarafında ve yönünde görüntülenir; işleme ve okey alma büyük, düz per panelinden yapılır (ıstaka görünür ve kullanılabilir kalır).
- **Tam Erişilebilirlik:** Hiçbir oyun bilgisi yalnızca renkle iletilmez; uyarı ve seçimlerde kırmızı/yeşil kullanılmaz. Taşlarda her renk sabit bir harf (`A/B/C/D`) veya sembol (`▲/●/■/★`) taşır; gerçek okey kalın altın şeritle (iç/dış ince koyu çizgi), sahte okey ortada büyük siyah yonca benzeri motifle ayrılır. Kalın beyaz çerçeve yalnızca sıra, seçili taş ve bırakma alanında kullanılır.
- **Dayanıklı Sunucusuz Çok Oyunculu ve Kalıcı İstatistik (Aşama 4–5):** Yetkili host olmadan eşler arası ağda arka plan yürütücüsü, sürüm+özet kopyalama, kopmada otomatik duraklatma/devralma, çoğunluk onayı ve IndexedDB üzerinden çiftsiz maç arşivi senkronizasyonu.
