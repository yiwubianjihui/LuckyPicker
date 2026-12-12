#!/usr/bin/env python3
"""Build the standalone Linux x64 archive with an existing Electron runtime."""

import argparse
import copy
import hashlib
import os
import shutil
import stat
import tempfile
from pathlib import Path, PurePosixPath
from zipfile import BadZipFile, ZipFile, ZipInfo, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
LINUX = ROOT / "linux"
PACKAGE = "LuckyPicker-linux-x64"
APP_FILES = ("app.js", "icon.png", "index.html", "main.js", "package.json", "pako.min.js", "reading-data.js")


def pack(runtime_zip, output):
    with ZipFile(runtime_zip) as runtime:
        entries = [entry for entry in runtime.infolist() if not entry.is_dir()]
        members = {entry.filename: entry for entry in entries}
        if len(members) != len(entries):
            raise ValueError("Electron zip 含重复文件")
        for name in ("electron", "chrome-sandbox", "chrome_crashpad_handler"):
            if name not in members:
                raise ValueError(f"Electron 运行时缺少 {name}")
        with runtime.open("electron") as binary:
            header = binary.read(20)
            if len(header) < 20 or header[:6] != b"\x7fELF\x02\x01" or header[18:20] != b"\x3e\0":
                raise ValueError("请选择 Electron Linux x64 运行时 zip")

        with ZipFile(output, "w", ZIP_DEFLATED, compresslevel=6) as package:
            for name, entry in members.items():
                path = PurePosixPath(name)
                if (path.is_absolute() or ".." in path.parts or name != path.as_posix()
                        or "\\" in name or stat.S_ISLNK(entry.external_attr >> 16)):
                    raise ValueError(f"Electron zip 含无法打包的路径：{name}")
                if path.parts[:2] == ("resources", "app") or name == "lucky-picker":
                    raise ValueError(f"Electron zip 含与应用冲突的路径：{name}")
                if name == "resources/default_app.asar":
                    continue
                target = copy.copy(entry)
                target.filename = f"{PACKAGE}/{'lucky-picker' if name == 'electron' else name}"
                target.create_system = 3
                mode = entry.external_attr >> 16
                if name in ("electron", "chrome-sandbox", "chrome_crashpad_handler"):
                    mode = stat.S_IFREG | (0o4755 if name == "chrome-sandbox" else 0o755)
                target.external_attr = mode << 16
                with runtime.open(entry) as source, package.open(target, "w") as dest:
                    shutil.copyfileobj(source, dest, length=1 << 20)

            for name in APP_FILES:
                entry = ZipInfo(f"{PACKAGE}/resources/app/{name}")
                entry.create_system = 3
                entry.compress_type = ZIP_DEFLATED
                entry.external_attr = (stat.S_IFREG | 0o644) << 16
                package.writestr(entry, (LINUX / "app" / name).read_bytes())
            for name in ("start.sh", "install.sh", "lucky-picker.desktop"):
                entry = ZipInfo(f"{PACKAGE}/{name}")
                entry.create_system = 3
                entry.compress_type = ZIP_DEFLATED
                entry.external_attr = (stat.S_IFREG | (0o755 if name.endswith(".sh") else 0o644)) << 16
                package.writestr(entry, (LINUX / name).read_bytes().replace(b"\r\n", b"\n"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("electron_zip", type=Path, nargs="?", default=Path(
        os.environ.get("ELECTRON_ZIP") or LINUX / "_dl/electron-linux-x64.zip"))
    parser.add_argument("--output", type=Path, default=LINUX / "dist" / f"{PACKAGE}.zip")
    args = parser.parse_args()
    if not args.electron_zip.is_file():
        parser.error(f"Electron 运行时不存在：{args.electron_zip}。请提供 Linux x64 zip。")
    if args.output.resolve() == args.electron_zip.resolve():
        parser.error("输出路径与 Electron 原始 zip 相同。")
    try:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=args.output.parent, prefix=".pack-linux-") as temp:
            archive = Path(temp) / args.output.name
            pack(args.electron_zip, archive)
            os.replace(archive, args.output)
        sha = hashlib.sha256()
        with args.output.open("rb") as archive:
            for chunk in iter(lambda: archive.read(1 << 20), b""):
                sha.update(chunk)
        print(f"{args.output.resolve()} / {args.output.stat().st_size:,} bytes / SHA-256 {sha.hexdigest()}")
    except (OSError, BadZipFile, ValueError) as error:
        parser.exit(1, f"Linux 打包失败：{error}\n")


if __name__ == "__main__":
    main()
