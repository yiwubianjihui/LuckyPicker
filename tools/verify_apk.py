#!/usr/bin/env python3
# ================================================================
# verify_apk.py — APK 构建产物校验
#
# 用途：检查 android/out/LuckyPicker.apk
#   1) 是否完整包含 classes.dex 与全部 assets（app.js / index.html /
#      pako.min.js / reading-data.js）；
#   2) 版本号是否与 android/AndroidManifest.xml 一致（单一真源，不在这里写死）；
#   3) 签名证书是否仍是已发布的那一把（换密钥会让存量设备无法覆盖安装）；
#   4) 包内 assets 是否混入真实学生姓名（名单语料只从被 git 忽略的本机文件读取，
#      本脚本自身不再内嵌任何真实姓名，也不再打印姓名）。
#
# 历史：曾因 JDK 路径写死导致 dex 与 assets 未打进 APK 却仍能签名产出；
#       也曾漏打 assets/reading-data.js，故把这三类都做成硬校验。
# 用法：python tools/verify_apk.py [apk路径] [--allow-skip-native]
# 退出码：0 全通过；1 有 FAIL；2 前置条件缺失（未跑构建 / 无名单语料）
# ================================================================
import glob
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
APK = sys.argv[1] if len(sys.argv) > 1 and not sys.argv[1].startswith("--") else os.path.join(
    ROOT, "android", "out", "LuckyPicker.apk")
MANIFEST = os.path.join(ROOT, "android", "AndroidManifest.xml")
BUILD_TOOLS = os.path.join(ROOT, "android", "sdk", "build-tools", "34.0.0")

# 必须打进包的文件（壳层与网页端吃同一份，少一个就是残包）
REQUIRED = [
    "classes.dex",
    "assets/app.js",
    "assets/index.html",
    "assets/pako.min.js",
    "assets/reading-data.js",
]
# dex 里应有的类
DEX_CLASSES = (b"MainActivity", b"Bridge", b"BootReceiver", b"FileChooserClient", b"ShellClient")
# 已发布 APK 的签名证书指纹（公开信息，不是密钥）
EXPECTED_CERT_SHA256 = "567aab905cbab158706c95d8e405ac62309feb68c8579a66d204173444cfb649"
# 名单语料：真实姓名只从这些被忽略的本机文件里取
CORPUS_GLOBS = ["students.json", "students.backup-*.json", "students.*.bak.json",
                "students.internal.json", "students_*.json"]
DEMO_RE = re.compile(r"(demo|sample|example|template|tpl)", re.I)


def read_expected_version():
    if not os.path.exists(MANIFEST):
        return None, None, "未找到 %s" % MANIFEST
    text = io.open(MANIFEST, encoding="utf-8").read()
    code = re.search(r'android:versionCode="(\d+)"', text)
    name = re.search(r'android:versionName="([^"]+)"', text)
    if not code or not name:
        return None, None, "AndroidManifest.xml 里缺 versionCode/versionName"
    return code.group(1), name.group(1), None


def run(cmd):
    try:
        # aapt.exe on Windows cannot open APKs via paths containing non-ASCII directories.
        apk_path = os.path.abspath(cmd[-1])
        p = subprocess.run(cmd[:-1] + [os.path.basename(apk_path)], cwd=os.path.dirname(apk_path),
                           capture_output=True, text=True, encoding="utf-8", errors="replace")
        return p.returncode, (p.stdout or "") + (p.stderr or "")
    except OSError as e:
        return 127, str(e)


def check_version():
    exp_code, exp_name, err = read_expected_version()
    if err:
        return False, err, []
    notes = []
    aapt = os.path.join(BUILD_TOOLS, "aapt.exe" if os.name == "nt" else "aapt")
    if not os.path.exists(aapt):
        return None, "SKIP: 未找到 %s，无法核对包内版本号" % aapt, notes
    rc, out = run([aapt, "dump", "badging", APK])
    if rc != 0:
        return False, "aapt dump 失败（exit=%d）：%s" % (rc, out.strip()[:200]), notes
    m = re.search(r"versionCode='([^']*)'\s+versionName='([^']*)'", out)
    if not m:
        return False, "aapt 输出里读不到 versionCode/versionName", notes
    got_code, got_name = m.group(1), m.group(2)
    ok = (got_code == exp_code and got_name == exp_name)
    notes.append("包内 versionCode=%s versionName=%s（manifest 期望 %s / %s）"
                 % (got_code, got_name, exp_code, exp_name))
    return ok, ("版本一致" if ok else "版本不一致") , notes


def check_cert():
    apksigner = os.path.join(BUILD_TOOLS, "apksigner.bat" if os.name == "nt" else "apksigner")
    if not os.path.exists(apksigner):
        return None, "SKIP: 未找到 %s，无法核对签名证书" % apksigner, []
    rc, out = run([apksigner, "verify", "--print-certs", APK])
    if rc != 0:
        return False, "apksigner verify 失败：%s" % out.strip()[:300], []
    m = re.search(r"certificate SHA-256 digest:\s*([0-9a-fA-F:]+)", out)
    if not m:
        return False, "apksigner 输出里没有证书 SHA-256", []
    got = m.group(1).replace(":", "").lower()
    notes = ["证书 SHA-256=%s" % got]
    if got != EXPECTED_CERT_SHA256:
        return False, "签名证书与已发布版本不同（存量设备将无法覆盖安装）", notes
    return True, "签名证书与已发布版本一致", notes


def load_corpus():
    """真实姓名语料。返回 (names, files)；一个都没读到时交给调用方判失败。"""
    names, files = set(), []
    for pattern in CORPUS_GLOBS:
        for path in sorted(glob.glob(os.path.join(ROOT, pattern))):
            if DEMO_RE.search(os.path.basename(path)):
                continue
            try:
                obj = json.load(io.open(path, encoding="utf-8"))
            except (ValueError, OSError):
                continue
            students = obj.get("students") if isinstance(obj, dict) else None
            if not isinstance(students, list):
                continue
            got = 0
            for s in students:
                if isinstance(s, dict):
                    n = str(s.get("name") or "").strip()
                    if len(n) >= 2:
                        names.add(n)
                        got += 1
            if got:
                files.append(os.path.basename(path))
    return names, files


def main():
    allow_skip = "--allow-skip-native" in sys.argv
    if not os.path.exists(APK):
        print("FAIL: 未找到 %s（先跑 android/build-apk.ps1）" % APK)
        sys.exit(2)
    size = os.path.getsize(APK)
    fails, infos = [], []
    with zipfile.ZipFile(APK) as z:
        names_in = z.namelist()
        missing = [n for n in REQUIRED if n not in names_in]
        for n in REQUIRED:
            print("  %-26s %s" % (n, "OK" if n in names_in else "MISSING"))
        if missing:
            fails.append("缺少成员: " + ", ".join(missing))

        dex_ok = False
        if "classes.dex" in names_in:
            data = z.read("classes.dex")
            absent = [c.decode() for c in DEX_CLASSES if c not in data]
            dex_ok = not absent
            print("  %-26s %s" % ("dex has all classes",
                                  "OK" if dex_ok else "FAIL 缺 " + ",".join(absent)))
        if not dex_ok:
            fails.append("classes.dex 缺类")

        assets_blob = b"".join(z.read(n) for n in names_in if n.startswith("assets/"))
        corpus, corpus_files = load_corpus()
        if not corpus:
            print("  %-26s FAIL 没有任何本机名单可当语料" % "roster sanitized")
            fails.append("无法证明包内无真实姓名：students.json / students.backup-*.json 均未读到名单，"
                         "请勿在缺语料时把该包当作可发布产物")
        else:
            hits = [n for n in corpus if n.encode("utf-8") in assets_blob]
            print("  %-26s %s  (语料 %d 个姓名 / %d 个文件)" % (
                "roster sanitized", "OK" if not hits else "FAIL 命中 %d 个" % len(hits),
                len(corpus), len(corpus_files)))
            if hits:
                # 只报数量与来源文件，绝不打印姓名本身
                fails.append("APK assets 内嵌了真实姓名（命中 %d 个，语料来自 %s）"
                             % (len(hits), ", ".join(corpus_files)))
        sha = hashlib.sha256(assets_blob).hexdigest()
        infos.append("APK SHA-256=%s (%.1f KB)" % (
            hashlib.sha256(open(APK, "rb").read()).hexdigest(), size / 1024.0))
        infos.append("assets 合计 %d 字节（sha256 %s…）" % (len(assets_blob), sha[:16]))
        if size <= 40 * 1024:
            fails.append("APK 体积异常（%d 字节），像是残包" % size)

    for label, fn in (("version", check_version), ("signature", check_cert)):
        ok, msg, notes = fn()
        for n in notes:
            infos.append(n)
        if ok is None:
            line = "SKIP %s: %s" % (label, msg)
            infos.append(line)
            print("  %-26s %s" % (label, line))
            if not allow_skip:
                fails.append("原生工具不可用（%s），已要求硬校验；确认接受可用 --allow-skip-native" % msg)
            continue
        print("  %-26s %s  %s" % (label, "OK" if ok else "FAIL", msg))
        if not ok:
            fails.append("%s 校验失败：%s" % (label, msg))

    for line in infos:
        print("  # %s" % line)
    print("----")
    if fails:
        print("APK VERIFY FAILED")
        for f in fails:
            print(" - " + f)
        sys.exit(1)
    print("APK OK")
    sys.exit(0)


if __name__ == "__main__":
    main()
