#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# ================================================================
# privacy_gate.py — 发布前隐私门禁（严格只读，不修改、不删除任何文件）
#
# 拦的是这类事故：内部学生名单 / 明文凭据混进了公开仓库或被上传的产物。
#
# 用法（仓库根或任意目录均可）:
#   python tools/privacy_gate.py                    # git 跟踪文件 + _artifacts/
#   python tools/privacy_gate.py --no-artifacts     # 只查 git 跟踪文件
#   python tools/privacy_gate.py --artifacts dist --artifacts site/files
#   python tools/privacy_gate.py --ref HEAD         # 查某个 rev 的树（发布前复查提交内容）
#   python tools/privacy_gate.py --hide-names       # 输出打码，方便贴给别人
#
# 检查项:
#   P1 名单类路径（students.json / students-*.json / *名单*.json）不得被 git 跟踪，
#      也不得出现在待发布产物（含 zip/apk 成员）里
#   P2 真实姓名与「读音」改写词不得出现在任何 git 跟踪文件里
#      （与 students.demo.json 的虚构示例名重名的，自动豁免以免误报）
#   P3 明文凭据（GitHub token、cfat_ 之类、AWS、私钥块、JWT、password= / 口令: 赋值、
#      带账号密码的 URL）不得出现在跟踪文件或产物里
#   P4 产物按 zip 容器逐成员解压扫描 + 原始字节扫描（utf-8 与 utf-16le 双查姓名）。
#      文件名含「内部/私有/internal/private」的按内部版对待：姓名记 INFO（预期如此），
#      凭据仍然 FAIL；名字里没标注的公开/未知产物一律按公开对待（fail-closed）。
#
# 已知边界（不要把它当成万能门禁）:
#   · 安装器载荷若被压缩，姓名就搜不到；1.2.4+26 的内部版 Setup.exe 实测能直接命中
#     大量姓名，说明那份是明文躺着的，但「没命中」不等于「干净」——发布用的新安装器
#     要另外用 unpack 解包复查，或对比内部版/公开版两份产物：内部版命中而公开版零命中，
#     才能说公开那份确实没带名单。
#   · 只扫本机：服务器上已发布的内容、git 历史，不在本脚本范围内。
#
# 退出码: 0 通过 / 1 有命中（禁止发布） / 2 脚本跑不动（缺 git、名单解析失败等）
#
# 注意：命中行会带出真实姓名便于定位，该输出属于本机内容，勿粘贴到公开渠道
#       （要分享就加 --hide-names）。本脚本自身不含任何姓名与凭据，可以入库。
#
# 豁免：--waive-file 指向每行 `类别|路径前缀|原因` 的文本（# 为注释），
#       用于长期豁免已确认安全的项。豁免清单本身也要保证不含姓名。
# ================================================================
from __future__ import annotations

import argparse
import io
import json
import os
import re
import subprocess
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 名单类文件名（隐私红线）。示例/模板（demo/sample/template）是公开虚构数据，不算命中。
ROSTER_PATH_RE = re.compile(
    r"(?:^|/)(?:"
    r"students\.json"
    r"|students[-.](?!demo|sample|example|template|tpl|readme)[\w.\-]*\.json"
    r"|[^/]*名单[^/]*\.(?:json|csv|xlsx?|txt)"
    r"|(?:internal[-.])?roster[-.][\w.\-]*\.json"
    r")$", re.I)
INTERNAL_HINT_RE = re.compile(r"内部|私有|internal|private|定制", re.I)
TEXTISH_RE = re.compile(
    r"\.(js|json|css|html?|txt|md|xml|svg|tsv|csv|py|ps1|bat|sh|cs|java|kt|dart|"
    r"properties|yml|yaml|map|ini|cfg|conf|tmpl|template)$", re.I)

NAME_CATEGORY = "roster-name"
ALIAS_CATEGORY = "roster-alias"
CRED_CATEGORY = "credential"
PATH_CATEGORY = "roster-path"

# 高信噪比特征：二进制里也可以放心搜（随机字节几乎凑不出这些形状）
CRED_STRICT = [
    ("github-token", re.compile(rb"gh[pousr]_[A-Za-z0-9]{20,}")),
    ("github-fine-grained-token", re.compile(rb"github_pat_[A-Za-z0-9_]{20,}")),
    ("cfat-token", re.compile(rb"cfat_[A-Za-z0-9]{16,}")),
    ("aws-access-key-id", re.compile(rb"AKIA[0-9A-Z]{16}")),
    ("anthropic-key", re.compile(rb"sk-ant-[A-Za-z0-9]{16,}")),
    ("private-key-block", re.compile(rb"-----BEGIN [A-Z ]{0,24}PRIVATE KEY-----")),
    ("slack-token", re.compile(rb"xox[abprs]-[A-Za-z0-9-]{10,}")),
]
# 通用赋值/URL 形态：只在文本里搜，否则压缩流会疯狂误报
CRED_TEXT_EXTRA = [
    ("openai-style-key", re.compile(rb"\bsk-[A-Za-z0-9]{20,}\b")),
    ("generic-token", re.compile(rb"\b[a-z][a-z0-9]{2,9}_[A-Za-z0-9]{32,}\b")),
    ("jwt", re.compile(rb"\beyJ[A-Za-z0-9_-]{12,}\.eyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b")),
    ("basic-auth-url", re.compile(rb"\b[a-z][a-z0-9+.-]*://[^/\s:@\"']{1,32}:[^/\s:@\"']{3,}@[A-Za-z0-9.-]+")),
    # 关键字必须成词：cachedToken / tough-cookie 这类代码里的复合词不算命中；
    # 中文关键词与全角冒号一律写成 UTF-8 字节转义 —— bytes 字符类会把多字节序列拆成
    # 单字节集合，直接塞全角冒号会误吃相邻中文标点（bytes 里的 [=:全角] 是坑）。
    ("secret-assignment", re.compile(
        rb"(?i)(?<![A-Za-z0-9-])(password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|"
        rb"accesskey|secretkey|cookie|\xE5\x8F\xA3\xE4\xBB\xA4|\xE5\xAF\x86\xE7\xA0\x81)"
        rb"[\"' ]{0,3}(?:=|:|\xEF\xBC\x9A)[\"' ]{0,3}"
        rb"(?P<value>[A-Za-z0-9+/_=.-]{10,})")),
    ("bearer-literal", re.compile(rb"(?i)bearer\s+[A-Za-z0-9._-]{24,}")),
]

# 明显是占位符/示例的值，不算泄露
PLACEHOLDER_RE = re.compile(
    r"""(?i)^<[^>]*>$ | ^\$\{[^}]*\}$ | ^\$[A-Za-z_][A-Za-z0-9_]*$ | ^%\([A-Za-z_0-9]*\)s$ |
        ^%[sd]$ | ^\.?\.{2,}$ | ^x{4,}$ | ^\*{3,}$ | ^_{3,}$ | ^-+$ |
        ^(your|example|placeholder|dummy|sample|fake|redacted|changeme|todo|none|null|true|false)\w*$ |
        ^os\.environ | ^getenv | ^process\.env | ^env\[ |
        \[.*\] | \(.*\) | \{.*\} | <.*> | \.\.\.
    """, re.X)

# 版本号形态（package-lock / requirements 里到处都是），不算凭据
SEMVER_RE = re.compile(r"^[\\^~><=]*\\d+\\.\\d+(\\.\\d+)?([-+.][\\w.-]+)?$")

CJK_RE = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")


def setup_stdout():
    try:  # Windows 控制台默认 GBK，直接 print 中文会抛 UnicodeEncodeError
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def git(args):
    p = subprocess.run(["git"] + args, cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if p.returncode != 0:
        raise RuntimeError("git %s 失败: %s"
                           % (" ".join(args), p.stderr.decode("utf-8", "replace").strip()))
    return p.stdout


# ---------------------------------------------------------------- 豁免 / 结果
def load_waivers(path):
    out = []
    if not path:
        return out
    if not os.path.isfile(path):
        raise RuntimeError("豁免文件不存在: %s" % path)
    for raw in io.open(path, encoding="utf-8").read().splitlines():
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        parts = [p.strip() for p in line.split("|")]
        if len(parts) >= 2:
            out.append((parts[0].lower(), parts[1], parts[2] if len(parts) > 2 else ""))
    return out


class Findings(object):
    def __init__(self, hide_names, waivers):
        self.hide = hide_names
        self.waivers = waivers
        self.items = []
        self.keys = set()
        self.waived = []

    def add(self, category, where, detail, severity="fail", dedup=None):
        key = dedup or (category, where, detail, severity)
        if key in self.keys:
            return
        if severity == "fail" and self.is_waived(category, where):
            self.keys.add(key)
            self.waived.append((category, where, detail))
            return
        self.keys.add(key)
        self.items.append((category, where, detail, severity))

    def is_waived(self, category, where):
        for wc, wp, reason in self.waivers:
            if (wc in ("*", "any") or wc == category.lower()) and wp and wp in where:
                return True
        return False

    def by(self, severity):
        return [x for x in self.items if x[3] == severity]


def mask(value, hide):
    if not hide:
        return value
    s = str(value)
    return (s[0] + "*" * (len(s) - 1)) if len(s) > 1 else "*"


def cjk_word(raw):
    """命中的字节还原成可读词。一条 alternation 同时含 utf-8 与 utf-16le 两种形态，
    所以先按 utf-8 解，解不出中文再按 utf-16le 解；两边都不是中文（压缩流里的巧合
    字节）就返回空串不报。"""
    for enc in ("utf-8", "utf-16-le"):
        try:
            word = raw.decode(enc)
        except UnicodeDecodeError:
            continue
        if CJK_RE.search(word):
            return word
    return ""


def line_of(raw, offset):
    return raw.count(b"\n", 0, offset) + 1


# ---------------------------------------------------------------- 姓名样本
def load_names(roster_paths, demo_path):
    """返回 (真实姓名, 读音改写词, 与示例重名而豁免的, 缺失的名单路径)。"""
    names, aliases, missing = [], [], []
    for rp in roster_paths:
        if not os.path.isfile(rp):
            missing.append(rp)
            continue
        try:
            data = json.load(io.open(rp, encoding="utf-8"))
        except ValueError as e:
            raise RuntimeError("%s 解析失败: %s" % (rp, e))
        students = data.get("students")
        if not isinstance(students, list):
            raise RuntimeError("%s 里没有 students 数组" % rp)
        for s in students:
            nm = (s.get("name") or "").strip() if isinstance(s, dict) else ""
            rd = (s.get("reading") or "").strip() if isinstance(s, dict) else ""
            if nm and nm not in names:
                names.append(nm)
            if rd and rd != nm and rd not in aliases and CJK_RE.search(rd):
                aliases.append(rd)
    demo = []
    if os.path.isfile(demo_path):
        try:
            for s in (json.load(io.open(demo_path, encoding="utf-8")).get("students") or []):
                nm = (s.get("name") or "").strip() if isinstance(s, dict) else ""
                if nm:
                    demo.append(nm)
        except ValueError:
            pass
    exempt = [n for n in names if n in demo]
    return [n for n in names if n not in demo], aliases, exempt, missing


def build_res(words):
    """utf-8 与 utf-16le 双份 alternation；长词排在前面优先吃。"""
    uniq = sorted({w for w in words if w}, key=len, reverse=True)
    if not uniq:
        return None
    pats = []
    for w in uniq:
        pats.append(re.escape(w.encode("utf-8")))
        pats.append(re.escape(w.encode("utf-16-le")))
    return re.compile(b"|".join(pats))


# ---------------------------------------------------------------- 核心扫描
def scan_blob(raw, where, names_re, aliases_re, creds, fnd, severity="fail",
              label="", as_text=True):
    """在一段字节上扫姓名与凭据；as_text=True 时额外跑通用凭据形态。"""
    for rx, cat, desc in ((names_re, NAME_CATEGORY, "姓名"), (aliases_re, ALIAS_CATEGORY, "读音")):
        if not rx:
            continue
        for m in rx.finditer(raw):
            word = cjk_word(m.group(0))
            if not word:
                continue
            loc = "%s:%d" % (where, line_of(raw, m.start())) if as_text else where
            if label:
                loc += " (%s)" % label
            fnd.add(cat, loc, "%s「%s」" % (desc, mask(word, fnd.hide)), severity)

    patterns = list(creds)
    if as_text:
        patterns += list(CRED_TEXT_EXTRA)
    for clabel, rx in patterns:
        for m in rx.finditer(raw):
            value = m.groupdict().get("value") or m.group(0)
            vtext = value.decode("utf-8", "replace")
            if clabel in ("secret-assignment", "bearer-literal", "generic-token") \
                    and PLACEHOLDER_RE.search(vtext.strip()):
                continue
            sev = "fail"
            if clabel == "secret-assignment":
                # 右侧是纯字母标识符（变量名 / 成员访问）或版本号 → 降级为提示，不阻断发布，
                # 免得门禁天天误报逼人绕过它；带数字的长随机串仍然 FAIL。
                if SEMVER_RE.match(vtext) or not any(c.isdigit() for c in vtext):
                    sev = "info"
            if len(vtext) > 60:
                vtext = vtext[:60] + "…"
            loc = "%s:%d" % (where, line_of(raw, m.start())) if as_text else where
            if label:
                loc += " (%s)" % label
            fnd.add(CRED_CATEGORY, loc, "%s: %s%s" % (
                clabel, vtext, "（低置信）" if sev == "info" else ""), sev,
                dedup=(CRED_CATEGORY, loc, vtext[:24]))


def iter_chunks(path, chunk=1 << 22, overlap=96):
    """分块读大文件，块间留 overlap 字节避免跨界漏检（重复命中由 Findings 去重）。"""
    with open(path, "rb") as f:
        tail = b""
        while True:
            buf = f.read(chunk)
            if not buf:
                break
            yield tail + buf
            tail = buf[-overlap:]


# ---------------------------------------------------------------- P1-P3 跟踪文件
def scan_tracked(ref, names_re, aliases_re, fnd, max_mb):
    if ref:
        listing = git(["ls-tree", "-r", "--name-only", "-z", ref])
        read_blob = True
    else:
        listing = git(["ls-files", "-z"])
        read_blob = False
    files = [p.decode("utf-8", "replace") for p in listing.split(b"\0") if p]

    for rel in files:
        slash = "/" + rel.replace("\\", "/")
        if ROSTER_PATH_RE.search(slash):
            fnd.add(PATH_CATEGORY, rel, "名单类文件被 git 跟踪")
        if read_blob:
            raw = git(["cat-file", "-p", "%s:%s" % (ref, rel)])
            exists = True
        else:
            ap = os.path.join(ROOT, rel.replace("/", os.sep))
            exists = os.path.isfile(ap)
            if not exists:
                fnd.add("untracked-missing", rel, "git 跟踪但工作树没有该文件（非隐私项）", "info")
                continue
            if os.path.getsize(ap) > max_mb * 1024 * 1024:
                fnd.add("skip", rel, "跟踪文件超过 --max-file-mb，未全文扫描", "info")
                continue
            with open(ap, "rb") as fh:
                raw = fh.read()
        as_text = True
        if ref or not TEXTISH_RE.search(slash):
            try:
                raw.decode("utf-8")
            except UnicodeDecodeError:
                as_text = False  # 二进制：只用高信噪比凭据特征
        scan_blob(raw, rel, names_re, aliases_re, CRED_STRICT, fnd,
                  severity="fail", label="", as_text=as_text)
    return len(files)


# ---------------------------------------------------------------- P4 产物
def scan_container(path, rel, names_re, aliases_re, fnd):
    try:
        zf = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError) as e:
        fnd.add("artifact-error", rel, "zip 打不开：%s" % e, "info")
        return
    scanned = skipped = 0
    with zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            member = info.filename.replace("\\", "/")
            where = "%s!%s" % (rel, member)
            if ROSTER_PATH_RE.search("/" + member):
                fnd.add(PATH_CATEGORY, where, "发布产物内含名单类文件")
            if not TEXTISH_RE.search("/" + member) and info.file_size > 4 * 1024 * 1024:
                skipped += 1
                continue  # 大体积非文本成员只查成员名，省时间
            try:
                with zf.open(info) as fh:
                    while True:
                        buf = fh.read(1 << 22)
                        if not buf:
                            break
                        try:
                            buf.decode("utf-8")
                        except UnicodeDecodeError:
                            scan_blob(buf, where, names_re, aliases_re, CRED_STRICT, fnd,
                                      as_text=False)
                        else:
                            scan_blob(buf, where, names_re, aliases_re, CRED_STRICT, fnd,
                                      as_text=True)
                scanned += 1
            except (zipfile.BadZipFile, OSError, NotImplementedError) as e:
                fnd.add("artifact-error", where, "成员读不了：%s" % e, "info")
    if skipped:
        fnd.add("skip", rel, "zip 内 %d 个大体积非文本成员未展开扫描" % skipped, "info")


def collect_targets(paths):
    targets = []
    for p in paths:
        ap = p if os.path.isabs(p) else os.path.join(ROOT, p)
        if os.path.isfile(ap):
            targets.append(ap)
        elif os.path.isdir(ap):
            for dirpath, _, files in os.walk(ap):
                for fn in sorted(files):
                    targets.append(os.path.join(dirpath, fn))
        else:
            targets.append(ap)  # 交给调用方报「不存在」
    return targets


def scan_artifacts(paths, names_re, aliases_re, fnd, max_mb, fast):
    targets = collect_targets(paths)
    count = 0
    for ap in targets:
        rel = os.path.relpath(ap, ROOT).replace("\\", "/") if os.path.exists(ap) else ap
        if not os.path.isfile(ap):
            fnd.add("path-missing", rel, "产物路径不存在（检查参数）", "info")
            continue
        count += 1
        internal = bool(INTERNAL_HINT_RE.search(rel))
        kind = "内部版" if internal else "公开/未标注"
        sev = "info" if internal else "fail"
        size = os.path.getsize(ap)
        if size > max_mb * 1024 * 1024:
            fnd.add("skip", rel, "产物 %d MB 超过 --max-file-mb，未扫描" % (size // 1048576), "info")
            continue
        if ROSTER_PATH_RE.search("/" + rel):
            fnd.add(PATH_CATEGORY, rel, "名单类文件位于待发布产物目录")
        # zip 容器（含 apk/aab）解压后逐成员扫，比外层原始字节扫更全，不再重扫一遍；
        # 非 zip 才做原始字节扫，并按扩展名决定要不要跑通用凭据形态（压缩流会乱报）。
        head = min(size, 4 << 20) if fast else size
        if zipfile.is_zipfile(ap):
            scan_container(ap, rel, names_re, aliases_re, fnd)
        else:
            as_text = bool(TEXTISH_RE.search("/" + rel))
            if head == size:
                for chunk in iter_chunks(ap):
                    scan_blob(chunk, rel, names_re, aliases_re, CRED_STRICT, fnd,
                              severity=sev, label=kind, as_text=as_text)
            else:
                with open(ap, "rb") as fh:
                    scan_blob(fh.read(head), rel, names_re, aliases_re, CRED_STRICT, fnd,
                              severity=sev, label=kind, as_text=as_text)
    return count, len(targets)


# ---------------------------------------------------------------- 主流程
def main():
    setup_stdout()
    ap = argparse.ArgumentParser(description="发布前隐私门禁（只读）")
    ap.add_argument("--artifacts", action="append", default=None,
                    help="待发布产物目录/文件，可重复；默认 _artifacts")
    ap.add_argument("--no-artifacts", action="store_true", help="不扫产物")
    ap.add_argument("--roster", action="append", default=None,
                    help="名单 json，可重复；默认仓库根 students.json")
    ap.add_argument("--demo", default=os.path.join(ROOT, "students.demo.json"),
                    help="虚构示例名单（用于豁免同名误报）")
    ap.add_argument("--ref", default=None, help="扫描指定 rev 的树，而不是工作树")
    ap.add_argument("--max-file-mb", type=int, default=512)
    ap.add_argument("--fast", action="store_true", help="每个产物只扫前 4MB（赶时间用）")
    ap.add_argument("--no-names", action="store_true", help="跳过姓名检查，只查凭据与路径")
    ap.add_argument("--hide-names", action="store_true", help="输出里打码姓名，便于分享")
    ap.add_argument("--waive-file", default=None,
                    help="豁免清单；缺省时自动读 tools/privacy-waivers.txt（存在才读）")
    ap.add_argument("--no-waivers", action="store_true", help="忽略所有豁免，全量报出来")
    args = ap.parse_args()

    try:
        git(["rev-parse", "--git-dir"])
    except (RuntimeError, FileNotFoundError) as e:
        print("ERROR: 需要 git 仓库: %s" % e, file=sys.stderr)
        return 2

    waive_file = None if args.no_waivers else args.waive_file
    if waive_file is None:
        default = os.path.join(ROOT, "tools", "privacy-waivers.txt")
        waive_file = default if os.path.isfile(default) else None
    try:
        waivers = load_waivers(waive_file)
    except (RuntimeError, OSError) as e:
        print("ERROR: %s" % e, file=sys.stderr)
        return 2

    fnd = Findings(args.hide_names, waivers)
    names_re = aliases_re = None
    if args.no_names:
        print("INFO  已跳过姓名检查（--no-names）")
    else:
        roster_paths = args.roster or [os.path.join(ROOT, "students.json")]
        try:
            names, aliases, exempt, missing = load_names(roster_paths, args.demo)
        except RuntimeError as e:
            print("ERROR: %s" % e, file=sys.stderr)
            return 2
        if not names:
            print("WARN  一个真实姓名都没拿到，姓名检查等于没开。缺失: %s"
                  % ", ".join(os.path.relpath(m, ROOT).replace("\\", "/") for m in missing))
        else:
            print("姓名样本: %d 个 / 读音改写词 %d 个 / 与示例重名豁免 %d 个%s"
                  % (len(names), len(aliases), len(exempt),
                     "（缺失: %s）" % ", ".join(missing) if missing else ""))
            names_re = build_res(names)
            aliases_re = build_res(aliases)

    try:
        n_files = scan_tracked(args.ref, names_re, aliases_re, fnd, args.max_file_mb)
    except RuntimeError as e:
        print("ERROR: %s" % e, file=sys.stderr)
        return 2
    print("git 跟踪文件: %d 个%s" % (n_files, "（rev %s）" % args.ref if args.ref else ""))

    if not args.no_artifacts:
        n_scan, n_found = scan_artifacts(args.artifacts or ["_artifacts"], names_re,
                                        aliases_re, fnd, args.max_file_mb, args.fast)
        print("产物文件: 扫了 %d 个（发现 %d 个）" % (n_scan, n_found))

    order = {PATH_CATEGORY: 0, NAME_CATEGORY: 1, ALIAS_CATEGORY: 2, CRED_CATEGORY: 3}
    fails = sorted(fnd.by("fail"), key=lambda x: (order.get(x[0], 9), x[1]))
    infos = fnd.by("info")

    print("\n" + "=" * 64)
    if fails:
        print("禁止发布：命中 %d 项" % len(fails))
        cur = None
        for cat, where, detail, _ in fails:
            if cat != cur:
                print("\n[%s]" % cat)
                cur = cat
            print("  %s\n      %s" % (where, detail))
    else:
        skipped = "（姓名检查已被 --no-names 跳过，名单是否干净未验证）" if args.no_names else ""
        print("通过：未发现在公开范围内的违规项" + skipped)
    if infos:
        # 同一位置的重复命中（例如内部版安装器里逐个姓名命中）折叠成计数，
        # 否则上百行噪声会让人直接跳过门禁输出。
        groups = {}
        for cat, where, detail, _ in infos:
            groups.setdefault((cat, where), []).append(detail)
        print("\n提示（不计入失败）%d 项 / %d 个位置:" % (len(infos), len(groups)))
        shown = sorted(groups.items())
        for (cat, where), details in shown[:25]:
            sample = "; ".join(details[:2])
            more = " 等 %d 处" % len(details) if len(details) > 2 else ""
            print("  [%s] %s — %s%s" % (cat, where, sample, more))
        if len(shown) > 25:
            print("  ...还有 %d 个位置未列出" % (len(shown) - 25))
    if fnd.waived:
        print("豁免 %d 项（--waive-file）" % len(fnd.waived))
    print("=" * 64)
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
