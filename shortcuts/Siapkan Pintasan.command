#!/bin/zsh
set -eu
cd "$(dirname "$0")"
workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
echo "Apple akan memvalidasi templat Backup MyCloud tanpa foto dan kredensial."
plutil -convert binary1 -o "$workdir/Backup MyCloud.shortcut" 'Backup MyCloud.plist'
/usr/bin/shortcuts sign --mode anyone --input "$workdir/Backup MyCloud.shortcut" --output "$workdir/hasil.shortcut"
if [[ "$(head -c 4 "$workdir/hasil.shortcut")" != 'AEA1' ]]; then
  echo "Tanda tangan Apple tidak dikenali."
  exit 1
fi
mv "$workdir/hasil.shortcut" 'Backup MyCloud.shortcut'
shasum -a 256 'Backup MyCloud.plist' 'Backup MyCloud.shortcut' > signed.sha256
echo "Selesai. Sertakan seluruh folder shortcuts saat deploy ke Netlify."
open -R "$PWD/Backup MyCloud.shortcut"
