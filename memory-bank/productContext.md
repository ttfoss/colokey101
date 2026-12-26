# Ürün Bağlamı (Product Context)

## Neden Bu Proje?
Arkadaş gruplarının kurulum veya sunucu gerektirmeden, yalnızca bir tarayıcı linkiyle masaüstü tarayıcıda gerçek masa kurallarına sadık Düz Okey ve 101 Okey oynayabilmesi; renk körlüğü yaşayan kullanıcılar dahil herkesin taşları ve oyun durumunu hatasız ayırt edebilmesi.

## Kullanıcı Deneyimi İlkeleri
- **Masaüstü Odaklı Sürükle-Bırak:** 2 sıralı geniş ıstaka, 22 taşın rahatça dizilebildiği ferah yerleşim, hızlı "Seri diz" / "Çift diz" düğmeleri ve anlık el puanı göstergesi (101).
- **Tam Erişilebilirlik:** Hiçbir oyun bilgisi yalnızca renkle iletilmez. Taşlarda her renk sabit bir harf (`A/B/C/D`) veya sembol (`▲/●/■/★`) taşır; sıra göstergesi, geçerli/geçersiz hamleler ve grafik çizgileri de renk dışı işaretlerle (ikon, metin, çizgi stili) ayrılır.
- **Gerçek Masa Esnekliği:** Host maç öncesi tüm kural ve puanları özelleştirebilir, standart ayar dışındaki maçlar otomatik olarak "sıralama dışı" etiketlenir. Kopma veya mola durumunda bot devreye girer; gerçek masadaki gibi koltuk devralma (puanı devral / devralma) yapılabilir.
- **Kalıcı ve Sunucusuz İstatistik:** Tüm maç kayıtları IndexedDB'de tutulur, oyuncular birbirine bağlandığında maç kimliği üzerinden otomatik ve çiftsiz senkronize olur; profil ve maç arşivi JSON ile yedeklenebilir.
