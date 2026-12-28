# colokey101

> *Every ware must be free, even the hard ones.* — **ttfoss**

**colokey101**, renk körlüğü dostu taş tasarımıyla masaüstü ve mobil tarayıcılarda (PWA) çalışan, arka uç gerektirmeden eşler arası (P2P) oynanabilen ve isteyen herkesin kendi ücretsiz bulut sağlayıcısını bağlayabildiği **4 kişilik 101 Okey** oyunudur.

- **Canlı Oyun:** https://ttfoss.github.io/colokey101/
- **Fikir ve Konsept:** [@sematurkoz](https://github.com/sematurkoz)
- **Geliştirme:** [@velitegin](https://github.com/velitegin)
- **Lisans:** [GNU GPLv3](./LICENSE)

---

## Öne Çıkan Özellikler

- **Renk Körü Dostu Tasarım:** Tüm renkler sabit yüksek kontrastlı palettedir; her taşta renkli yuvarlak içinde harf (`A / B / C / D`) veya sembol (`▲ / ● / ■ / ★`) bulunur. Hiçbir bilgi yalnızca renkle verilmez.
- **Gerçek Okey Masası & 101 Kuralları:** Katlamalı baraj, `12-13-1` serisi, çift işleme, elden bitiş, yandan alınan taş cezaları (`seri ×10` / `çift ×20`), okey çaldırma, özelleştirilebilir puan/ceza ayarları ve JSON ayar şablonları.
- **Tek Başına veya Çok Oyunculu (P2P):** 3 bot karakteriyle (`Polat Perimdar`, `Joker Ziya`, `Gösterge Necmi`) anında tek başına oynayabilir veya tek tıkla oda kurup arkadaşlarına link atarak doğrudan tarayıcıdan tarayıcıya (PeerJS) oynayabilirsin.
- **PWA (Uygulama Olarak Yükle):** Telefon ve bilgisayarda ana ekrana uygulama olarak kurulabilir; menü dikey/yatay çalışır, oyun masası sabit yatay sahnede ölçeklenir.

---

## Hesap Türleri ve Farkları

İlk açılışta hiçbir varsayılan sunucuya bağlı olmadan **3 seçenek** karşılar: **`Hesap Oluştur`**, **`Giriş Yap`** ve **`P2P Oyna`**.

| Özellik | P2P Oyna (Hesapsız) | Bulut Sağlayıcı (`Hesap Oluştur` / `Giriş Yap`) |
|---|---|---|
| Kurulum / Kayıt | Gerekmez — adını yazıp hemen oyna | Bir sağlayıcıya (ör. arkadaş grubunun sunucusuna) kayıt ol |
| Tek Başına (Botlarla) & Çok Oyunculu Odalar | Evet | Evet |
| Kalıcı Sıralama, Karşılaşma ve Puan Grafiği | Yok *(serbest oyun)* | Var *(ortalama puana göre — az puan daha iyi)* |
| Telefon / Tablet / PC Arası Senkron | Yok | Otomatik *(offline-first)* |
| Kullanıcı Adı | Serbest *(aynı odada çakışırsa `Ad-3b2x` ile ayrılır)* | Sağlayıcı içinde benzersiz (`kullanıcı adı + şifre`) |
| Karışık Odalar (Bulut + P2P veya Farklı Sağlayıcı) | Herkes aynı odaya girebilir | Herkes aynı odaya girebilir; oda otomatik **Isınma (Sıralamasız)** oynanır |

> Her bulut sağlayıcının cihazdaki yerel önbelleği ayrıdır; farklı sağlayıcılar arasında geçiş yaptığında sıralamalar ve maçlar asla birbirine karışmaz.

---

## Kendi Sağlayıcını Kurma (Cloudflare Workers + D1 — 3 Dakika)

Arkadaş grubun veya topluluğun için kendi kalıcı sıralama ve hesap sunucunu **ücretsiz** (kredi kartı gerekmeden) Cloudflare Workers + D1 üzerinde çalıştırabilirsin.

### 1. Cloudflare'e Giriş Yap
```bash
cd worker
npx wrangler login
```
*(Tarayıcıda ücretsiz Cloudflare hesabınla onay ver.)*

### 2. D1 Veritabanını Oluştur ve Tabloları Kur
```bash
npx wrangler d1 create colokey101
```
Çıktıdaki `database_id` değerini `worker/wrangler.toml` dosyasındaki `database_id` alanına yaz. Ardından tabloları oluştur:
```bash
npx wrangler d1 execute colokey101 --remote --file=./schema.sql
```

### 3. Gizli Anahtarları (Secrets) Tanımla
```bash
# Oturum token imzalama anahtarı (uzun rastgele metin, ör. openssl rand -hex 24)
npx wrangler secret put AUTH_SECRET

# Şifre unutan oyuncuyu sıfırlamak için sadece sende duracak yönetici anahtarı
npx wrangler secret put ADMIN_SECRET

# (İsteğe bağlı) Yalnızca parolayı bilenler kayıt olabilsin istersen:
npx wrangler secret put REGISTER_SECRET
```
> `REGISTER_SECRET` tanımlamazsan sağlayıcın herkese açık kayıt kabul eder ve arayüzdeki *"Kayıt parolası"* kutusu otomatik gizlenir.

### 4. Yayınla ve Paylaş
```bash
npx wrangler deploy
```
Yayın sonrası sana `https://colokey101-api.<subdomain>.workers.dev` şeklinde bir adres verilir.

- Arkadaşların oyunda **Sağlayıcı** kutusuna yalnızca **`<subdomain>`** (ör. `velitegin`) yazarsa oyun otomatik olarak `https://colokey101-api.<subdomain>.workers.dev` adresini bulur (özel bir alan adın varsa tam adres de yazılabilir).
- Tek tık davet linki olarak şunu da paylaşabilirsin:
  ```text
  https://ttfoss.github.io/colokey101/?server=<subdomain>
  ```

### Şifresini Unutan Arkadaşı Sıfırlama
```bash
CLOUD_API_URL="https://colokey101-api.<subdomain>.workers.dev" \
ADMIN_SECRET="<ADMIN_SECRET>" \
./worker/reset-password.sh <kullanici_adi> <gecici_sifre>
```
Arkadaşın geçici şifreyle giriş yapıp `Profil → Şifre Değiştir` bölümünden kendi yeni şifresini belirleyebilir.

---

## Yerel Geliştirme

```bash
npm install
npm run dev       # Geliştirme sunucusu
npm test          # Vitest test paketi
npm run typecheck # TypeScript tip kontrolü
npm run build     # Üretim derlemesi (dist/)
```

---

## Lisans

Bu proje **GNU General Public License v3.0 (GPLv3)** ile lisanslanmıştır. Ayrıntılar için [LICENSE](./LICENSE) dosyasına bakın.
