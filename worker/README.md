# colokey101 Cloudflare Worker + D1 Kurulumu (3 Dakika)

Bu klasör, `colokey101` için ücretsiz **Cloudflare Workers + D1 (SQLite)** hesap ve maç eşitleme sunucusunu içerir.

## 1. Ücretsiz Cloudflare Hesabı ve Giriş
```bash
cd worker
npx wrangler login
```

## 2. D1 Veritabanını Oluştur ve Tabloları Kur
```bash
npx wrangler d1 create colokey101
```
Çıktıdaki `database_id` değerini `worker/wrangler.toml` içindeki `BURAYA_D1_DATABASE_ID_YAZ` yerine yapıştır. Sonra şemayı uygula:
```bash
npx wrangler d1 execute colokey101 --remote --file=./schema.sql
```

## 3. Gizli Anahtarları (Secrets) Tanımla
```bash
# Oturum imzalama anahtarı (uzun rastgele bir metin)
npx wrangler secret put AUTH_SECRET

# Arkadaşlarının kayıt olurken gireceği Kayıt Parolası
npx wrangler secret put REGISTER_SECRET

# Şifresini unutan arkadaşların şifresini sıfırlamak için yönetici anahtarı
npx wrangler secret put ADMIN_SECRET
```

## 4. Yayınla (Deploy)
```bash
npx wrangler deploy
```
Çıktıda gelen `https://colokey101-api.<altalan>.workers.dev` adresini:
- **GitHub Pages için:** Repo → *Settings → Secrets and variables → Actions → Variables* → `VITE_CLOUD_API_URL` olarak ekle.
- **Yerel geliştirme için:** Kök dizinde `.env.local` dosyasına `VITE_CLOUD_API_URL=https://...` yaz.

## Şifre Unutan Arkadaşı Sıfırlama (2 Saniye)
```bash
CLOUD_API_URL="https://colokey101-api.<altalan>.workers.dev" \
ADMIN_SECRET="<ADMIN_SECRET>" \
./worker/reset-password.sh ali gecici123
```
Arkadaşın `gecici123` ile giriş yapıp `Profil & Yedek → Şifre Değiştir`den kendi şifresini belirleyebilir.
