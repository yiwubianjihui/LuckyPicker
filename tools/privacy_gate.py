#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# ================================================================
# privacy_gate.py — 发布前隐私门禁（严格只读，不修改、不删除任何文件）
#
# 拦的是这类事故：内部学生名单 / 明文凭据混进了公开仓库或被上传的产物。
#
# 用法（仓库根或任意目录均可）:
#   python tools/privacy_gate.py                    # git 跟踪文件 + _artifacts/（完整扫描）
#   python tools/privacy_gate.py --release          # 发版前用：任何「没看全」的地方都算失败
#   python tools/privacy_gate.py --no-artifacts     # 只查 git 跟踪文件
#   python tools/privacy_gate.py --artifacts dist --artifacts site/files
#   python tools/privacy_gate.py --ref HEAD         # 查某个 rev 的树（发布前复查提交内容）
#   python tools/privacy_gate.py --hide-names       # 输出打码，方便贴给别人
#   python tools/privacy_gate.py --fast --allow-partial  # 明确接受「只扫前 4MB」的降级
#
# 三种口径:
#   默认      —— 全量读字节；姓名语料拿不到就是失败（见退出码 2）。
#   --release —— 发版口径：禁止 --fast / --no-names / --allow-partial；连「超过
#                --max-file-mb 没扫」「zip 里大体积非文本成员没展开」这类完全未验证
#                的项也判 FAIL。要出包只能跑这个。
#   --fast    —— 赶时间的自查口径：非 zip 产物只读前 4MB。**这不是通过**：每个被截断的
#                产物都记一条 partial-scan FAIL，末尾汇总「部分扫描 N 个 / 未验证 X MB」。
#                确实只想看个大概，再加 --allow-partial 降级为提示。
#                （历史事故：旧版 --fast 静默截断，内部版 Setup.exe 的真实姓名在 70MB
#                 处，4MB 头部什么都看不见，于是「通过」——误判比不查更坏。）
#
# 检查项:
#   P1 名单类路径（students.json / students[-._]*.json / 名单类 / *.json.tmp）不得被 git
#      跟踪，也不得出现在待发布产物（含 zip/apk/xlsx 成员）里
#   P2 真实姓名与「读音」改写词不得出现在任何 git 跟踪文件里
#      （与 students.demo.json 的虚构示例名重名的，自动豁免以免误报）
#   P3 明文凭据（GitHub token、cfat_ 之类、AWS、私钥块、JWT、password= / 口令: 赋值、
#      带账号密码的 URL）不得出现在跟踪文件或产物里
#   P4 产物按 zip 容器逐成员解压扫描 + 原始字节扫描（utf-8 与 utf-16le 双查姓名）。
#      文件名含「内部/私有/internal/private」的按内部版对待：姓名记 INFO（预期如此），
#      凭据仍然 FAIL；名字里没标注的公开/未知产物一律按公开对待（fail-closed）。
#      受跟踪文件里的 zip 容器（xlsx / jar / apk 一类）同样逐成员展开，不再只看外层字节。
#
# 姓名语料（P2 的判定依据）:
#   默认吃整个「名单家族」：students.json + students.backup-*.json + students.*.bak.json
#   + students_*.json + students.internal.json —— 备份里往往留着已从现行名单删掉的学生，
#   只比对现行名单就会放过仓库里的旧姓名。显式 --roster 时只用给定文件（覆盖默认）。
#   一个姓名都拿不到 → 姓名检查根本没开，判 EXIT=2，绝不打印「通过」。
#
# 已知边界（不要把它当成万能门禁）:
#   · 安装器载荷若被压缩，姓名就搜不到；1.2.4+26 的内部版 Setup.exe 实测能直接命中
#     大量姓名，说明那份是明文躺着的，但「没命中」不等于「干净」——发布用的新安装器
#     要另外用 unpack 解包复查，或对比内部版/公开版两份产物：内部版命中而公开版零命中，
#     才能说公开那份确实没带名单。
#   · 只扫本机：服务器上已发布的内容、git 历史，不在本脚本范围内。
#
# 退出码: 0 通过（且姓名检查确实开着、无部分扫描） / 1 有命中（禁止发布）
#         2 跑不动或无法有效检查：缺 git、名单解析失败、**姓名语料为空**、
#           --release 与降级开关冲突、容器展开失败等
#
# 注意：命中行会带出真实姓名便于定位，该输出属于本机内容，勿粘贴到公开渠道
#       （要分享就加 --hide-names）。本脚本自身不含任何姓名与凭据，可以入库。
#
# 豁免：--waive-file 指向每行 `类别|路径前缀|原因` 的文本（# 为注释），
#       用于长期豁免已确认安全的项。豁免清单本身也要保证不含姓名。
# ================================================================
from __future__ import annotations

import argparse
import glob
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 名单类文件名（隐私红线）。示例/模板（demo/sample/template）是公开虚构数据，不算命中。
# 覆盖编号副本（students_1.json）、内部版专用（students.internal.json）、原子写残留
# （students.json.tmp / students.backup-xxx.json.tmp）——这些以前都能绕过正则进仓库。
ROSTER_PATH_RE = re.compile(
    r"(?:^|/)(?:"
    r"students\.json(?:\.tmp)?"
    r"|students[-._](?!demo|sample|example|template|tpl|readme)[\w.\-]*\.json"
    r"|students[\w.\-]*\.tmp"
    r"|[^/]*名单[^/]*\.(?:json|csv|xlsx?|txt)(?:\.tmp)?"
    r"|(?:internal[-._])?roster(?![-._]?(?:demo|sample|example|template|tpl|readme)\b)[\w.\-]*\.json"
    r"|[^/]*\.json\.tmp"
    r")$", re.I)
INTERNAL_HINT_RE = re.compile(r"内部|私有|internal|private|定制", re.I)
TEXTISH_RE = re.compile(
    r"\.(js|json|css|html?|txt|md|xml|svg|tsv|csv|py|ps1|bat|sh|cs|java|kt|dart|"
    r"properties|yml|yaml|map|ini|cfg|conf|tmpl|template)$", re.I)

# 姓名语料默认从这些模式里凑（全部命中不到才算「语料为空」→ 失败）
ROSTER_CORPUS_GLOBS = ["students.json", "students.backup-*.json", "students.*.bak.json",
                       "students_*.json", "students.internal.json"]

NAME_CATEGORY = "roster-name"
ALIAS_CATEGORY = "roster-alias"
CRED_CATEGORY = "credential"
PATH_CATEGORY = "roster-path"
PARTIAL_CATEGORY = "partial-scan"
UNSCANNED_CATEGORY = "unscanned"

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


def rel_show(path):
    """仓库内相对路径。跨盘时 os.path.relpath 会抛 ValueError（旧版在这里崩过一次），
    仓库外的绝对路径原样展示，绝不让门禁因为一个路径参数就中断。"""
    try:
        out = os.path.relpath(path, ROOT)
    except ValueError:
        return str(path).replace("\\", "/")
    return out.replace("\\", "/") if not os.path.isabs(out) else str(path).replace("\\", "/")


def human(nbytes):
    n = float(nbytes)
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return "%.1f %s" % (n, unit) if unit != "B" else "%d B" % n
        n /= 1024
    return "%d B" % nbytes


# ---------------------------------------------------------------- 覆盖度记账
class Scope(object):
    """凡是「没看全」的地方都必须落账。旧版 --fast 截断后不留痕迹，照样打印通过，
    这是最坏的一种失败：读数的人以为查过了。"""

    def __init__(self, fast=False, release=False, allow_partial=False):
        self.fast = fast
        self.release = release
        self.allow_partial = allow_partial
        self.partial = []     # (rel, 已扫字节, 总字节, 说法)
        self.unscanned = []   # (rel, 说法)

    def note_partial(self, rel, scanned, total, why):
        self.partial.append((rel, scanned, total, why))

    def note_unscanned(self, rel, why):
        self.unscanned.append((rel, why))

    def gap_bytes(self):
        return sum(max(0, t - s) for _, s, t, _ in self.partial)

    def report(self, fnd):
        # 部分扫描：默认即 FAIL（--allow-partial 才降级）；--release 下不给降级。
        sev = "info" if (self.allow_partial and not self.release) else "fail"
        for rel, scanned, total, why in self.partial:
            fnd.add(PARTIAL_CATEGORY, rel,
                    "%s：%s —— 该产物的剩余 %s 未验证，姓名是否在里面不知道"
                    % (why, "已扫 %s / 共 %s" % (human(scanned), human(total)),
                       human(max(0, total - scanned))), sev)
        # 完全没扫：--release 判 FAIL，其余给提示（但一定出现在汇总行里）
        usev = "fail" if self.release else "info"
        for rel, why in self.unscanned:
            fnd.add(UNSCANNED_CATEGORY, rel, "%s —— 内容完全未验证" % why, usev)

    def summary(self):
        lines = []
        if self.partial:
            lines.append("部分扫描: %d 个产物没扫完（合计未验证 %s）"
                         % (len(self.partial), human(self.gap_bytes())))
            for rel, scanned, total, why in self.partial[:10]:
                lines.append("  - %s  %s（%s / %s）" % (rel, why, human(scanned), human(total)))
            if len(self.partial) > 10:
                lines.append("  ...还有 %d 个" % (len(self.partial) - 10))
        if self.unscanned:
            lines.append("完全未扫: %d 处" % len(self.unscanned))
            for rel, why in self.unscanned[:10]:
                lines.append("  - %s  %s" % (rel, why))
            if len(self.unscanned) > 10:
                lines.append("  ...还有 %d 处" % (len(self.unscanned) - 10))
        return lines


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
def corpus_paths(roster_arg):
    """姓名语料文件清单。显式 --roster 时只用给定文件；否则把整个名单家族（含备份）凑上，
    这样已删除学生的旧姓名也能被查到。返回 (存在的文件, 不存在的显式给定文件)。"""
    if roster_arg:
        paths = [p if os.path.isabs(p) else os.path.join(ROOT, p) for p in roster_arg]
        have = [p for p in paths if os.path.isfile(p)]
        return have, [p for p in paths if p not in have]
    have, seen = [], set()
    for pattern in ROSTER_CORPUS_GLOBS:
        for p in sorted(glob.glob(os.path.join(ROOT, pattern))):
            if os.path.isfile(p) and os.path.normcase(p) not in seen:
                seen.add(os.path.normcase(p))
                have.append(p)
    return have, []


def load_names(roster_paths, demo_path):
    """返回 (真实姓名, 读音改写词, 与示例重名而豁免的, 每个语料文件的人数)。"""
    names, aliases, per_file = [], [], []
    for rp in roster_paths:
        try:
            data = json.load(io.open(rp, encoding="utf-8"))
        except ValueError as e:
            raise RuntimeError("%s 解析失败: %s" % (rp, e))
        students = data.get("students")
        if not isinstance(students, list):
            raise RuntimeError("%s 里没有 students 数组" % rp)
        added = 0
        for s in students:
            nm = (s.get("name") or "").strip() if isinstance(s, dict) else ""
            rd = (s.get("reading") or "").strip() if isinstance(s, dict) else ""
            if nm and nm not in names:
                names.append(nm)
                added += 1
            if rd and rd != nm and rd not in aliases and CJK_RE.search(rd):
                aliases.append(rd)
        per_file.append((rel_show(rp), len(students), added))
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
    return [n for n in names if n not in demo], aliases, exempt, per_file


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
def scan_tracked(ref, names_re, aliases_re, fnd, max_mb, scope):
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
        ap = None if read_blob else os.path.join(ROOT, rel.replace("/", os.sep))
        if read_blob:
            raw = git(["cat-file", "-p", "%s:%s" % (ref, rel)])
        else:
            if not os.path.isfile(ap):
                fnd.add("untracked-missing", rel, "git 跟踪但工作树没有该文件（非隐私项）", "info")
                continue
            if os.path.getsize(ap) > max_mb * 1024 * 1024:
                scope.note_unscanned(rel, "跟踪文件超过 --max-file-mb（%s），未全文扫描"
                                     % human(os.path.getsize(ap)))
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
        # 受跟踪的 zip 家族（xlsx/docx/jar/apk/zip）外层字节是压缩流，姓名藏在成员里 ——
        # 以前只扫外层等于没扫。这里展开逐成员复查（进仓库 = 公开，一律 FAIL）。
        if raw[:4] in (b"PK\x03\x04", b"PK\x05\x06", b"PK\x07\x08"):
            tmp = None
            target = ap
            try:
                if target is None:
                    fd, tmp = tempfile.mkstemp(prefix="ybhgate-", suffix=".zip")
                    with os.fdopen(fd, "wb") as fh:
                        fh.write(raw)
                    target = tmp
                if zipfile.is_zipfile(target):
                    scan_container(target, rel, names_re, aliases_re, fnd,
                                   severity="fail", label="受跟踪容器",
                                   fast=scope.fast, scope=scope)
            except (zipfile.BadZipFile, OSError) as e:
                fnd.add("artifact-error", rel, "受跟踪容器展开失败：%s" % e, "info")
            finally:
                if tmp:
                    try:
                        os.remove(tmp)
                    except OSError:
                        pass
    return len(files)


# ---------------------------------------------------------------- P4 产物 / 容器
def scan_container(path, rel, names_re, aliases_re, fnd, severity="fail", label="",
                   fast=False, scope=None):
    """展开 zip 家族（zip/apk/aab/xlsx/docx/jar…）逐成员扫。
    severity/label 由调用方给：公开产物里的姓名是 FAIL，内部版产物是 INFO（预期如此）。"""
    kind = label or "容器"
    try:
        zf = zipfile.ZipFile(path)
    except (zipfile.BadZipFile, OSError) as e:
        fnd.add("artifact-error", rel, "%s 打不开：%s" % (kind, e), "info")
        return
    scanned = skipped = 0
    with zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            member = info.filename.replace("\\", "/")
            where = "%s!%s" % (rel, member)
            if ROSTER_PATH_RE.search("/" + member):
                fnd.add(PATH_CATEGORY, where, "%s内含名单类文件成员" % kind)
            if not TEXTISH_RE.search("/" + member) and info.file_size > 4 * 1024 * 1024:
                skipped += 1
                continue  # 大体积非文本成员只查成员名，省时间（落账为「完全未验证」）
            try:
                with zf.open(info) as fh:
                    read = 0
                    while True:
                        buf = fh.read(1 << 22)
                        if not buf:
                            break
                        read += len(buf)
                        # 单成员也讲覆盖度：--fast 时超过 4MB 的成员只读头部就停
                        try:
                            buf.decode("utf-8")
                        except UnicodeDecodeError:
                            scan_blob(buf, where, names_re, aliases_re, CRED_STRICT, fnd,
                                      severity=severity, label=kind, as_text=False)
                        else:
                            scan_blob(buf, where, names_re, aliases_re, CRED_STRICT, fnd,
                                      severity=severity, label=kind, as_text=True)
                        if fast and read >= (4 << 20) and info.file_size > read:
                            fnd.add(PARTIAL_CATEGORY, where,
                                    "--fast：成员只读了前 %s / 共 %s（未验证 %s）"
                                    % (human(read), human(info.file_size),
                                       human(max(0, info.file_size - read))),
                                    "info" if (scope and scope.allow_partial and
                                                not scope.release) else "fail")
                            break
                scanned += 1
            except (zipfile.BadZipFile, OSError, NotImplementedError) as e:
                fnd.add("artifact-error", where, "成员读不了：%s" % e, "info")
    if skipped:
        why = "%s：%d 个大体积非文本成员只查了成员名，内容未展开" % (kind, skipped)
        if scope is not None:
            scope.note_unscanned(rel, why)
        else:
            fnd.add("skip", rel, why, "info")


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


def scan_artifacts(paths, names_re, aliases_re, fnd, max_mb, scope):
    targets = collect_targets(paths)
    count = 0
    for ap in targets:
        rel = rel_show(ap) if os.path.exists(ap) else str(ap).replace("\\", "/")
        if not os.path.isfile(ap):
            fnd.add("path-missing", rel, "产物路径不存在（检查参数）", "info")
            continue
        count += 1
        internal = bool(INTERNAL_HINT_RE.search(rel))
        kind = "内部版" if internal else "公开/未标注"
        sev = "info" if internal else "fail"
        size = os.path.getsize(ap)
        if size > max_mb * 1024 * 1024:
            scope.note_unscanned(rel, "产物 %s 超过 --max-file-mb（%s），未扫描"
                                 % (human(size), human(max_mb * 1024 * 1024)))
            continue
        if ROSTER_PATH_RE.search("/" + rel):
            fnd.add(PATH_CATEGORY, rel, "名单类文件位于待发布产物目录")
        # zip 容器（含 apk/aab/xlsx）解压后逐成员扫，比外层原始字节扫更全，不再重扫一遍；
        # 非 zip 才做原始字节扫，并按扩展名决定要不要跑通用凭据形态（压缩流会乱报）。
        head = min(size, 4 << 20) if scope.fast else size
        if zipfile.is_zipfile(ap):
            scan_container(ap, rel, names_re, aliases_re, fnd, severity=sev, label=kind,
                           fast=scope.fast, scope=scope)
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
                scope.note_partial(rel, head, size, "--fast 只扫了头部")
    return count, len(targets)


# ---------------------------------------------------------------- 主流程
def main():
    setup_stdout()
    ap = argparse.ArgumentParser(description="发布前隐私门禁（只读）")
    ap.add_argument("--artifacts", action="append", default=None,
                    help="待发布产物目录/文件，可重复；默认 _artifacts")
    ap.add_argument("--no-artifacts", action="store_true", help="不扫产物")
    ap.add_argument("--roster", action="append", default=None,
                    help="名单 json，可重复；给了就只用这些（覆盖默认的名单家族语料）")
    ap.add_argument("--demo", default=os.path.join(ROOT, "students.demo.json"),
                    help="虚构示例名单（用于豁免同名误报）")
    ap.add_argument("--ref", default=None, help="扫描指定 rev 的树，而不是工作树")
    ap.add_argument("--max-file-mb", type=int, default=512)
    ap.add_argument("--fast", action="store_true",
                    help="每个产物只扫前 4MB：属于降级口径，被截断的产物一律记部分扫描")
    ap.add_argument("--allow-partial", action="store_true",
                    help="接受 --fast 的截断，把部分扫描降级为提示（默认不降级）")
    ap.add_argument("--release", action="store_true",
                    help="发版口径：禁止 --fast/--no-names/--allow-partial，"
                         "任何完全未扫的位置也判 FAIL")
    ap.add_argument("--no-names", action="store_true",
                    help="跳过姓名检查，只查凭据与路径（此时门禁无法验证名单，判 EXIT=2）")
    ap.add_argument("--hide-names", action="store_true", help="输出里打码姓名，便于分享")
    ap.add_argument("--waive-file", default=None,
                    help="豁免清单；缺省时自动读 tools/privacy-waivers.txt（存在才读）")
    ap.add_argument("--no-waivers", action="store_true", help="忽略所有豁免，全量报出来")
    args = ap.parse_args()

    scope = Scope(fast=args.fast, release=args.release, allow_partial=args.allow_partial)
    if args.release:
        downgrade = [n for n, on in (("--fast", args.fast), ("--no-names", args.no_names),
                                     ("--allow-partial", args.allow_partial)) if on]
        if downgrade:
            print("ERROR: --release 是发版口径，不接受降级开关 %s。去掉它们重跑。"
                  % " ".join(downgrade), file=sys.stderr)
            return 2
    elif args.allow_partial and not args.fast:
        print("INFO  --allow-partial 只在 --fast 下有意义（全量扫描不存在截断）")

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
    names_off = ""          # 非空 = 姓名检查没开，原因写在这里
    if args.no_names:
        names_off = "--no-names 显式跳过了姓名检查"
        print("INFO  %s —— 本轮不比对任何真实姓名" % names_off)
    else:
        roster_paths, missing = corpus_paths(args.roster)
        for m in missing:
            print("WARN  指定的名单语料不存在: %s" % rel_show(m))
        try:
            names, aliases, exempt, per_file = load_names(roster_paths, args.demo)
        except RuntimeError as e:
            print("ERROR: %s" % e, file=sys.stderr)
            return 2
        if not names:
            if roster_paths:
                names_off = "名单文件里一个真实姓名都没有: %s" % ", ".join(
                    rel_show(p) for p in roster_paths)
            elif missing:
                names_off = "名单语料文件缺失: %s" % ", ".join(rel_show(m) for m in missing)
            else:
                names_off = "仓库里找不到名单家族文件（试过: %s）" % ", ".join(ROSTER_CORPUS_GLOBS)
            print("ERROR %s" % names_off, file=sys.stderr)
        else:
            print("姓名语料: %d 个姓名 / 读音改写词 %d 个 / 与示例重名豁免 %d 个"
                  % (len(names), len(aliases), len(exempt)))
            for rpath, total, added in per_file:
                print("  - %s: %d 条记录，为本轮新增 %d 个姓名" % (rpath, total, added))
            names_re = build_res(names)
            aliases_re = build_res(aliases)

    try:
        n_files = scan_tracked(args.ref, names_re, aliases_re, fnd, args.max_file_mb, scope)
    except RuntimeError as e:
        print("ERROR: %s" % e, file=sys.stderr)
        return 2
    print("git 跟踪文件: %d 个%s" % (n_files, "（rev %s）" % args.ref if args.ref else ""))

    if not args.no_artifacts:
        n_scan, n_found = scan_artifacts(args.artifacts or ["_artifacts"], names_re,
                                        aliases_re, fnd, args.max_file_mb, scope)
        print("产物文件: 扫了 %d 个（发现 %d 个）" % (n_scan, n_found))

    scope.report(fnd)

    order = {PATH_CATEGORY: 0, NAME_CATEGORY: 1, ALIAS_CATEGORY: 2, CRED_CATEGORY: 3,
             PARTIAL_CATEGORY: 4, UNSCANNED_CATEGORY: 5}
    fails = sorted(fnd.by("fail"), key=lambda x: (order.get(x[0], 9), x[1]))
    infos = fnd.by("info")

    cov = scope.summary()
    if cov:
        print("\n" + "=" * 64)
        print("覆盖度账目（凡没看全的地方，逐条列出）")
        for line in cov:
            print(line)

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
        extra = ""
        if scope.partial:
            extra = "（%d 项部分扫描已按 --allow-partial 降级为提示，名单是否在里面未验证）" \
                    % len(scope.partial)
        elif scope.unscanned:
            extra = "（%d 处完全未扫，见上面覆盖度账目）" % len(scope.unscanned)
        print("通过：未发现在公开范围内的违规项" + extra)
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

    if names_off:
        # fail-closed：姓名检查没开，就不许说「通过」
        print("结论: 姓名检查未启用（%s）——名单是否泄露无法判定，按失败处理。" % names_off)
        return 2
    if fails:
        print("结论: %d 项命中，禁止发布%s。" % (len(fails),
              "（含 %d 项部分扫描）" % len([1 for c, _, _, _ in fails if c == PARTIAL_CATEGORY])
              if any(c == PARTIAL_CATEGORY for c, _, _, _ in fails) else ""))
        return 1
    if scope.partial:
        print("结论: 已扫部分通过，但有 %d 项部分扫描（已按 --allow-partial 降级）——"
              "发版前必须重跑不带 --fast 的完整扫描。" % len(scope.partial))
    elif scope.unscanned:
        print("结论: 已扫部分通过；有 %d 处完全未扫，发版请复核或改用 --release 口径。"
              % len(scope.unscanned))
    else:
        print("结论: 完整扫描通过（姓名检查已启用，无部分扫描、无未扫位置）。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
