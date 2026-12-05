# Omah (Family Media Dashboard)

Dashboard web *mobile-first* yang ringan dan aman untuk melihat, mengunggah, dan mengunduh foto/video keluarga dari storage HP Android (Termux + Node.js) melalui Tailscale.

Dirancang khusus untuk HP Android dengan sumber daya terbatas:
- **Zero native dependencies**: Tidak ada paket yang butuh kompilasi (`bcryptjs`, `busboy`, `archiver`, `jimp`, `jsonwebtoken`, `helmet`, semuanya pure JS).
- **Satu proses Node.js**: Backend Express sekaligus menyajikan hasil build React/Vite (`web/dist`) pada satu port.
- **Hemat CPU/RAM/baterai**:
  - Upload besar (>1 GB) di-stream langsung ke disk via `busboy` tanpa buffering di RAM.
  - Download banyak file sekaligus sebagai ZIP di-stream langsung via `archiver` dengan mode `STORE` (`zlib level: 0`), tanpa menulis file ZIP sementara ke disk dan tanpa memeras CPU untuk mengompres ulang JPEG/MP4.
  - Thumbnail di-cache di disk dan dibatasi maksimal 2 proses konversi bersamaan (`THUMB_CONCURRENCY=2`). Menggunakan `ffmpeg` jika tersedia, atau fallback otomatis ke `jimp` (pure JS) untuk foto dan placeholder SVG untuk video jika `ffmpeg` tidak terpasang.
- **PWA siap untuk iPhone**: Mendukung *Add to Home Screen* di Safari iOS (`manifest.webmanifest`, `apple-touch-icon.png`, tanpa service worker yang rumit).

---

## Struktur Proyek

```text
/server
  index.js              # Entrypoint Express + static serving web/dist
  config.js             # Loader konfigurasi .env & default path
  routes/
    auth.js             # Login (rate-limited), logout, /me
    media.js            # Browse, thumb, range video streaming, zip, upload, delete
  middleware/
    auth.js             # Verifikasi JWT cookie httpOnly & role admin
  utils/
    pathSecurity.js     # Validasi path traversal, encoding, & symlink escape
    thumbnails.js       # Cache & antrean thumbnail (ffmpeg -> jimp -> placeholder)
    storage.js          # Cek sisa disk (fs.statfs)
    users.js            # Manajemen users.json (bcryptjs)
    mediaTypes.js       # Klasifikasi foto/video & format browser-playable
  scripts/
    add-user.js         # CLI interaktif tambah/ubah user
  tests/
    pathSecurity.test.js
    api.test.js
  .env.example
/web                    # Frontend React + Vite + TypeScript + Tailwind
  public/
    manifest.webmanifest
    icons/
/scripts
  dev.js                # Menjalankan server (--watch) + Vite dev server bersamaan
  build.js              # Build frontend /web
  deploy.ps1            # Build, staging, dan adb push ke /sdcard/family-dashboard
/sample-media           # Media contoh untuk development di Windows
```

---

## Konfigurasi (`.env`)

Salin `server/.env.example` menjadi `server/.env` (atau `.env` di root) dan sesuaikan:

| Variabel | Default | Keterangan |
|---|---|---|
| `HOST` | `127.0.0.1` | Alamat bind. Gunakan `100.126.139.91` (IP Tailscale) di Termux. |
| `PORT` | `8080` | Port HTTP server. |
| `MEDIA_ROOT` | `./sample-media` (Windows) / `/storage/emulated/0` (Linux/Termux) | Folder akar media. Di Termux bisa juga `/data/data/com.termux/files/home/storage/shared`. |
| `ALLOWED_DIRS` | `DCIM,Movies,Pictures,Documents,Download` | Subfolder dalam `MEDIA_ROOT` yang boleh diakses (folder `Uploads` juga otomatis aktif untuk upload & browse hasil upload). |
| `CACHE_DIR` | `./.cache/thumbnails` | Folder penyimpanan cache thumbnail. |
| `SESSION_SECRET` | *(acak saat dev)* | **Wajib diisi** string acak panjang di produksi agar sesi login 7 hari tidak reset saat server restart. |
| `COOKIE_SECURE` | `false` | Biarkan `false` saat diakses lewat HTTP Tailscale IP (`http://100.126.139.91:8080`) atau `localhost`. Set `true` hanya jika memakai HTTPS reverse proxy. |
| `MAX_UPLOAD_BYTES` | `5368709120` (5 GB) | Batas ukuran maksimum per upload. |
| `MIN_FREE_SPACE_GB` | `20` | Upload otomatis ditolak (HTTP 507) jika sisa storage di bawah batas ini. |
| `THUMB_CONCURRENCY` | `2` | Batas proses thumbnail bersamaan (disarankan 1–2 di HP). |

Generate `SESSION_SECRET` yang kuat:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

---

## Menjalankan & Testing di Windows (Development)

### 1. Install dependencies (jika belum)
```powershell
cd server; npm.cmd install; cd ..
cd web; npm.cmd install; cd ..
```
*(Jika PowerShell memblokir `npm`, gunakan `npm.cmd`.)*

### 2. Buat user awal
```powershell
node server/scripts/add-user.js suami admin
node server/scripts/add-user.js istri member
```
Role yang tersedia:
- `admin`: lihat, download, upload, dan **hapus** file.
- `member`: lihat, download, dan upload (tidak bisa menghapus file).
- Hapus = pindah ke **Sampah** (bisa dipulihkan 30 hari). Hanya `admin` yang melihat dan mengelola Sampah.

### 3. Jalankan mode development (`npm run dev`)
```powershell
npm.cmd run dev
```
- Backend berjalan di `http://127.0.0.1:8080` menggunakan `./sample-media`.
- Frontend Vite dev server berjalan di `http://127.0.0.1:5173` (otomatis mem-proxy `/api` ke port `8080`).

### 4. Jalankan test keamanan & integrasi
```powershell
npm.cmd test
```
Test mencakup:
- `server/tests/pathSecurity.test.js`: kasus `../`, encoded `%2e%2e` / `%252e%252e`, path absolut (`/etc/passwd`, `C:\...`), prefix folder jebakan (`DCIM_evil`), symlink/junction escape keluar root, dan sanitasi nama file upload.
- `server/tests/api.test.js`: proteksi auth semua `/api/*`, login + rate limit, cookie `HttpOnly; SameSite=Strict`, browse, thumbnail JPEG & fallback SVG, HTTP `Range` (`206 Partial Content`), upload streaming + anti-overwrite suffix + cleanup file setengah jadi saat dibatalkan + batas ruang minimum (`507`), streaming ZIP, role `admin` vs `member` saat delete, dan serving build statis dalam satu port.

### 5. Build & jalankan mode produksi (1 port)
```powershell
npm.cmd run build
npm.cmd start
```
Lalu buka `http://127.0.0.1:8080`.

---

## Deploy ke HP Android via ADB & Termux

### Langkah 1: Push bundle dari Windows ke HP
Pastikan USB Debugging aktif dan HP terhubung (`adb devices`):
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\deploy.ps1
```
Script ini akan:
1. Menjalankan `npm.cmd run build` di `/web`.
2. Mengumpulkan source `/server` (tanpa `node_modules`, `.env`, `users.json`, `tests`) dan `/web/dist` ke folder staging.
3. Mengirim bundle ke `/sdcard/family-dashboard` via `adb push`.

### Langkah 2: Setup di dalam Termux (HP Android)
Pastikan Termux sudah punya izin storage (`termux-setup-storage`), `nodejs-lts`, `tmux`, dan opsional `ffmpeg` (untuk thumbnail video):
```bash
pkg update && pkg upgrade -y
pkg install -y nodejs-lts tmux termux-api ffmpeg
termux-setup-storage
```

Salin bundle dari `/sdcard` ke home Termux (karena filesystem internal Termux mendukung symlink/permission `npm install` dengan baik):
```bash
rm -rf ~/family-dashboard
cp -r ~/storage/shared/family-dashboard ~/family-dashboard
cd ~/family-dashboard/server
npm install --omit=dev
```

Buat konfigurasi `.env`:
```bash
cp .env.example .env
nano .env
```
Contoh isi `.env` produksi di Termux:
```env
HOST=100.126.139.91
PORT=8080
MEDIA_ROOT=/storage/emulated/0
ALLOWED_DIRS=DCIM,Movies,Pictures
CACHE_DIR=/data/data/com.termux/files/home/family-dashboard/.cache/thumbnails
SESSION_SECRET=<paste-hasil-randomBytes-32-hex>
COOKIE_SECURE=false
MAX_UPLOAD_BYTES=5368709120
MIN_FREE_SPACE_GB=20
THUMB_CONCURRENCY=2
```

Buat akun suami & istri:
```bash
node scripts/add-user.js suami admin
node scripts/add-user.js istri member
```

Jalankan dengan `termux-wake-lock` + `tmux` agar tidak mati saat layar HP terkunci:
```bash
termux-wake-lock
tmux new -s media
cd ~/family-dashboard/server && node index.js
```
Tekan `Ctrl+B` lalu `D` untuk detach dari `tmux` tanpa mematikan server.

### Tes cepat dari laptop via USB (tanpa Tailscale)
Jika ingin mengetes server di HP langsung lewat kabel USB sebelum/tanpa menyalakan Tailscale:
```powershell
adb forward tcp:8080 tcp:8080
```
*(Jika server di HP sementara di-bind ke `127.0.0.1` atau `0.0.0.0`, buka `http://localhost:8080` di browser laptop.)*

### Opsional: Auto-start dengan Termux:Boot
1. Install aplikasi **Termux:Boot** (dari F-Droid) dan buka sekali agar aktif.
2. Buat file `~/.termux/boot/start-dashboard.sh`:
```bash
#!/data/data/com.termux/files/usr/bin/sh
termux-wake-lock
cd /data/data/com.termux/files/home/family-dashboard/server || exit 1
tmux kill-session -t media 2>/dev/null || true
tmux new-session -d -s media "node index.js >> /data/data/com.termux/files/home/family-dashboard/server.log 2>&1"
```
3. Beri izin eksekusi:
```bash
chmod +x ~/.termux/boot/start-dashboard.sh
```

### Add to Home Screen di iPhone
1. Buka `http://100.126.139.91:8080` di Safari iPhone (pastikan Tailscale aktif).
2. Ketuk tombol **Share** -> **Add to Home Screen**.

---

## Arsitektur Keamanan

1. **Pencegahan Path Traversal & Symlink Escape** (`server/utils/pathSecurity.js`):
   - Menolak null byte, karakter kontrol, backslash, drive letter, path absolut, serta traversal mentah (`..`) maupun ter-encode (`%2e%2e`, `%2f`, `%252e`, dll).
   - Me-resolve path absolut dan memvalidasi keterikatan direktori menggunakan `path.relative()` (bukan `startsWith()` string biasa sehingga terhindar dari bug prefix seperti `DCIM` vs `DCIM_evil`).
   - Memeriksa setiap komponen path yang ada dengan `fs.lstatSync` dan `fs.realpathSync` untuk menolak symlink/junction yang mengarah ke luar `MEDIA_ROOT` atau `ALLOWED_DIRS`.
   - Tidak pernah mengirimkan path absolut server ke client; seluruh API hanya memakai path relatif.
2. **Autentikasi & Sesi**:
   - Seluruh endpoint `/api/*` (kecuali `POST /api/auth/login`) dilindungi middleware `requireAuth`.
   - Password di-hash menggunakan `bcryptjs` (salt round 10).
   - Session JWT berlaku 7 hari dan disimpan dalam cookie `httpOnly; SameSite=Strict`.
   - Endpoint login dibatasi rate-limit maksimal 5 percobaan gagal per menit per IP dan diberi jeda ~550ms setiap kali gagal.
   - Penghapusan file (`DELETE /api/file`) dibatasi hanya untuk role `admin`.
3. **Upload Aman**:
   - Nama file berbahaya (`../`, `/`, `\`, karakter kontrol) ditolak.
   - File dengan nama sama otomatis diberi suffix `(1)`, `(2)`, dst. agar tidak menimpa file lama.
   - Jika upload gagal atau dibatalkan di tengah jalan, file setengah jadi langsung dihapus dari disk.
4. **Hardening HTTP & Jaringan**:
   - Menggunakan `helmet` untuk header keamanan standar (`X-Content-Type-Options`, `X-Frame-Options`, CSP same-origin).
   - **CORS dimatikan** (strictly same-origin).
   - **PERINGATAN PENTING**: Jangan pernah melakukan *port-forwarding* port `8080` di router WiFi ke internet publik, dan **jangan** menyalakan **Tailscale Funnel** untuk dashboard ini. Gunakan hanya di dalam jaringan privat Tailscale (tailnet) keluarga Anda.


## Omah: pembaruan UI, Sampah, dan multiselect

- **Nama dan tema**: nama aplikasi ada di `web/src/brand.ts`, warna krem di `web/src/index.css` (blok `@theme`), logo di `web/src/components/Logo.tsx` dan `web/public/` (favicon, ikon PWA).
- **Multiselect**: tombol *Pilih*, atau **tahan** satu berkas untuk masuk mode pilih. Saat sudah memilih, tahan berkas lain untuk memilih **rentang** dari pilihan terakhir (di laptop: Shift + klik). Bar bawah punya ZIP (semua role) dan Hapus (admin).
- **Sampah**: `DELETE /api/file` memindahkan berkas ke `TRASH_DIR` (default `<MEDIA_ROOT>/.omah-trash`, satu partisi sehingga instan). Respons berisi `deleted`, `trashed` (id untuk Urungkan), dan `failed` per berkas. Berkas lebih dari `TRASH_RETENTION_DAYS` (30) dibuang otomatis tiap 6 jam dan saat Sampah dibuka. Folder sampah di luar `ALLOWED_DIRS`, jadi tidak bisa dijangkau lewat browse atau file.
- **Dokumen**: PDF, Word, Excel, PowerPoint, TXT, CSV, ZIP tampil sebagai kartu dengan ikon. Berkas dengan ekstensi lain muncul di filter *Dokumen* sebagai berkas biasa. HTML, XML, dan JS selalu diunduh, tidak pernah dibuka di tab, supaya tidak bisa menjalankan skrip di origin yang sama.
- **Endpoint baru** (admin): `GET /api/trash`, `GET /api/trash/thumb`, `POST /api/trash/restore`, `POST /api/trash/purge`, `POST /api/trash/empty`.
- **Update di HP tanpa kehilangan `.env` dan `users.json`**: pakai `scripts/termux-update.sh` (salin ke `~/update.sh`).
