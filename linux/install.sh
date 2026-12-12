#!/bin/sh
set -eu

source_dir=$(dirname -- "$(readlink -f -- "$0")")
case "${1-}" in
  '')
    data_dir=${XDG_DATA_HOME:-"$HOME/.local/share"}
    target="$data_dir/lucky-picker"
    desktop_dir="$data_dir/applications"
    ;;
  --system)
    if [ "$(id -u)" != 0 ]; then
      printf '%s\n' '请使用管理员权限运行 ./install.sh --system。' >&2
      exit 1
    fi
    target=/opt/lucky-picker
    desktop_dir=/usr/local/share/applications
    ;;
  *) printf '%s\n' '用法：./install.sh [--system]' >&2; exit 2 ;;
esac

if [ ! -f "$source_dir/lucky-picker" ] || [ ! -f "$source_dir/chrome-sandbox" ]; then
  printf '%s\n' '请在已解压的 LuckyPicker Linux 发行包中运行安装脚本。' >&2
  exit 1
fi
mkdir -p -- "$target" "$desktop_dir"
target=$(cd "$target" && pwd -P)
if [ "$target" != "$source_dir" ]; then
  cp -R -- "$source_dir/." "$target/"
fi
chmod 755 "$target/lucky-picker" "$target/start.sh" "$target/install.sh" "$target/chrome_crashpad_handler"
if [ "${1-}" = '--system' ]; then
  chown root:root "$target/chrome-sandbox"
  chmod 4755 "$target/chrome-sandbox"
else
  chmod 0755 "$target/chrome-sandbox"
fi

exec_path=$(printf '%s' "$target/start.sh" | sed 's/\\/\\\\\\\\/g; s/["`$]/\\\\&/g; s/%/%%/g')
try_path=$(printf '%s' "$target/start.sh" | sed 's/\\/\\\\/g')
icon_path=$(printf '%s' "$target/resources/app/icon.png" | sed 's/\\/\\\\/g')
while IFS= read -r line; do
  case "$line" in
    Exec=*) printf 'Exec="%s"\n' "$exec_path" ;;
    TryExec=*) printf 'TryExec=%s\n' "$try_path" ;;
    Icon=*) printf 'Icon=%s\n' "$icon_path" ;;
    *) printf '%s\n' "$line" ;;
  esac
done < "$source_dir/lucky-picker.desktop" > "$desktop_dir/lucky-picker.desktop"
printf '已安装到 %s\n' "$target"
