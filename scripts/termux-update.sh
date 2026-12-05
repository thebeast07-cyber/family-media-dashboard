#!/data/data/com.termux/files/usr/bin/sh
# Omah: update kode di HP tanpa menghapus .env, users.json, node_modules, dan cache.
# Pakai setelah deploy.ps1 selesai di laptop:   sh ~/update.sh
set -e

SRC="$HOME/storage/shared/family-dashboard"
DST="$HOME/family-dashboard"

[ -d "$SRC/server" ] || { echo "Folder $SRC belum ada. Jalankan deploy.ps1 dulu."; exit 1; }
[ -f "$DST/server/.env" ] || { echo "$DST/server/.env tidak ditemukan. Hentikan supaya tidak menimpa konfigurasi."; exit 1; }

echo "==> Backup .env dan users.json"
STAMP=$(date +%Y%m%d-%H%M%S)
mkdir -p "$HOME/omah-backup"
cp "$DST/server/.env" "$HOME/omah-backup/env-$STAMP"
[ -f "$DST/server/users.json" ] && cp "$DST/server/users.json" "$HOME/omah-backup/users-$STAMP.json"

echo "==> Salin kode baru (tanpa menyentuh .env / users.json / node_modules)"
rm -rf "$DST/web/dist"
for d in routes middleware utils scripts; do rm -rf "$DST/server/$d"; done
cp -rf "$SRC/." "$DST/"
# Jaga-jaga kalau paket deploy membawa file rahasia dari laptop
cp "$HOME/omah-backup/env-$STAMP" "$DST/server/.env"
[ -f "$HOME/omah-backup/users-$STAMP.json" ] && cp "$HOME/omah-backup/users-$STAMP.json" "$DST/server/users.json"

echo "==> Dependency (cepat kalau tidak ada yang baru)"
cd "$DST/server"
npm install --omit=dev --no-audit --no-fund

echo "==> Restart server"
if tmux has-session -t media 2>/dev/null; then tmux kill-session -t media; fi
pkill -f "node index.js" 2>/dev/null || true
sleep 1
termux-wake-lock 2>/dev/null || true
tmux new-session -d -s media -c "$DST/server" "node index.js >> $HOME/dashboard.log 2>&1"
sleep 2
echo "Selesai. Cek:  tail -n 5 ~/dashboard.log"
