#!/usr/bin/env python3
# ================================================================
# sync_web.py — 把 web 核心同步到 Android / Linux 壳的资产目录
#
# 三端共用同一份 JS 核心（web/app.js + index.html + pako.min.js +
# reading-data.js）。壳层不复制逻辑，只做原生包装，所以发版前必须保证
# android/assets 与 linux/app 里的副本和 web/ 完全一致，否则会出现
# 「Windows/Web 已修，手机还是旧行为」的分裂。
#
#   python tools/sync_web.py            # 同步（覆盖）两端副本
#   python tools/sync_web.py --check    # 只校验，不写文件；有差异则 EXIT=1
#   python tools/sync_web.py --targets android,linux
# ================================================================
import hashlib
import io
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_DIR = os.path.join(ROOT, "web")
FILES = ["app.js", "index.html", "pako.min.js", "reading-data.js"]
TARGETS = {
    "android": os.path.join(ROOT, "android", "assets"),
    "linux": os.path.join(ROOT, "linux", "app"),
}


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def utf8_stdout():
    """Windows 控制台默认 GBK，中文提示会花屏；统一切到 UTF-8。"""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            try:
                import codecs
                wrapped = codecs.getwriter("utf-8")(stream.buffer, errors="replace")
                if stream is sys.stdout:
                    sys.stdout = wrapped
                else:
                    sys.stderr = wrapped
            except Exception:
                pass


def main(argv):
    utf8_stdout()
    check_only = "--check" in argv
    names = ["android", "linux"]
    for a in argv:
        if a.startswith("--targets="):
            names = [x.strip() for x in a.split("=", 1)[1].split(",") if x.strip()]
        elif a.startswith("--targets") and argv.index(a) + 1 < len(argv):
            nxt = argv[argv.index(a) + 1]
            if not nxt.startswith("-"):
                names = [x.strip() for x in nxt.split(",") if x.strip()]
    for n in names:
        if n not in TARGETS:
            print("ERROR: 未知目标 %s（可选 android / linux）" % n)
            return 2

    missing = [f for f in FILES if not os.path.exists(os.path.join(SRC_DIR, f))]
    if missing:
        print("ERROR: web/ 缺少文件：%s" % ", ".join(missing))
        return 1
    # 源文件自检：DEFAULT_DATA 必须是单行示例名单（壳层直接吃同一份文件）
    app_text = io.open(os.path.join(SRC_DIR, "app.js"), encoding="utf-8").read()
    lines = [ln for ln in app_text.splitlines() if ln.startswith("  var DEFAULT_DATA = {")]
    if len(lines) != 1 or not lines[0].rstrip().endswith("};"):
        print("ERROR: web/app.js 的单行 DEFAULT_DATA 约定被破坏")
        return 1

    changed = 0
    for n in names:
        dst_dir = TARGETS[n]
        if not os.path.isdir(dst_dir):
            print("ERROR: 目标目录不存在：%s" % dst_dir)
            return 1
        for fn in FILES:
            src = os.path.join(SRC_DIR, fn)
            dst = os.path.join(dst_dir, fn)
            same = os.path.exists(dst) and sha256(src) == sha256(dst)
            if same:
                print("OK     %s/%s" % (n, fn))
                continue
            changed += 1
            state = "壳内缺失" if not os.path.exists(dst) else "与 web/ 不一致"
            if check_only:
                print("STALE  %s/%s（%s）" % (n, fn, state))
                continue
            with open(src, "rb") as fi, open(dst, "wb") as fo:
                fo.write(fi.read())
            print("SYNC   %s/%s（%s，%d 字节）" % (n, fn, state, os.path.getsize(dst)))

    if check_only and changed:
        print("\n%d 个文件需要同步：python tools/sync_web.py" % changed)
        return 1
    print("\n%s：%d 个文件" % ("待同步" if check_only and changed else
                               ("校验通过" if check_only else "已写入"), changed))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
