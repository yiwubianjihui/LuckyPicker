#!/bin/sh
# 幸运摇人器 启动脚本（解压即用）
set -eu
app_dir=$(dirname -- "$(readlink -f -- "$0")")
sandbox="$app_dir/chrome-sandbox"
if [ ! -u "$sandbox" ] || [ "$(stat -c '%u:%a' "$sandbox")" != '0:4755' ]; then
  set -- --disable-setuid-sandbox "$@"
fi
exec "$app_dir/lucky-picker" "$@"
