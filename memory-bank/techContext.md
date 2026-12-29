# Teknik Bağlam (Tech Context)

## Teknoloji Yığını
- **Dil:** TypeScript (strict mode)
- **Derleyici / Geliştirme Sunucusu:** Vite (statik build, GitHub Pages + PWA uyumlu `base: './'`)
- **PWA & Dağıtım:** `public/manifest.webmanifest` (`colokey101`, `standalone`, `orientation: "any"`), `public/sw.js` (aynı-origin statik önbellekleme, PeerJS trafiğine dokunmaz), `public/icons/`, `.github/workflows/deploy-pages.yml`
- **Test Çatısı:** Vitest
- **Ağ (Aşama 4):** PeerJS (WebRTC tam eşler arası ağ, yetkili host yok, backend yok)
- **Depolama (Aşama 4–5):** `localStorage` (profil, sürüm+özetli tam oyun durumu kopyası, özel ayar şablonları) + IndexedDB (kalıcı maç kayıtları)

## Çalışma Ortamı ve Araçlar
- İşletim Sistemi: Linux (Fedora)
- Git: `/usr/bin/git`
- Node.js / npm: Kullanıcı dizinine kurulu LTS (`~/.local/node/bin`)

## Geliştirme ve Commit Kuralları
- Her aşama (`xdo`) tek başına uygulanır, testler çalıştırılır, Memory Bank güncellenir ve commit atılır.
- Commit mesajlarında yapay zekâ imzası veya `Co-Authored-By` satırı kesinlikle bulunmaz.
- Renk paleti tek dosyada sabit tutulur, tonlar değiştirilmez.
