#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# ================================================================
# embed_roster.py — 私有构建名单导出工具（不再改写受跟踪源码）
#
# 历史事故：本工具以前把真实名单直接写进 web/app.js 的 var DEFAULT_DATA 行，
# 而 web/app.js 是受 git 跟踪的文件 —— 一次「顺手 git commit」就会把整份真实
# 学生名单永久带进公开仓库历史。现在改成只产出一个被 .gitignore 忽略的
# students.internal.json，构建脚本自行把它复制到资产位。
#
# 用法:
#   python tools/embed_roster.py                     # students.json → students.internal.json
#   python tools/embed_roster.py --in students.json --out students.internal.json
#   python tools/embed_roster.py --check             # 只校验，不写文件
#
# 安全约束（全部 fail-closed，任一不满足即非零退出）:
#   · 输出路径必须被 .gitignore 忽略（git check-ignore 实测，判定不了也算失败）；
#   · 输出路径不得是 git 跟踪文件（git ls-files --error-unmatch）；
#   · 输出路径不得落在受跟踪的源码上（app.js / main.js / *.cs 一类直接拒绝）；
#   · 写盘走 .tmp/ 里的临时件，崩溃残留同样被忽略；
#   · 额外体检：受跟踪的 web/app.js 里 DEFAULT_DATA 若与真实名单有重名，
#     说明历史上被注入过，直接报错要求还原，不给你「顺手提交」的机会。
#
# 隐私声明：控制台只输出计数与路径，不输出任何姓名。
# ================================================================
from __future__ import annotations

import argparse
import io
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_IN = os.path.join(ROOT, "students.json")
DEFAULT_OUT = os.path.join(ROOT, "students.internal.json")
APP_JS = os.path.join(ROOT, "web", "app.js")
MARK = "var DEFAULT_DATA = "

# 这些位置一旦成为输出就等于把真实姓名写进版本库，无条件拒绝
FORBIDDEN_OUT_RE = re.compile(r"(?:^|/)(?:app\.js|main\.js|index\.html|package\.json)$", re.I)
FORBIDDEN_DIR_RE = re.compile(r"^(?:wpf|android/src|linux/app|desktop|winui|site|docs|TTS_server)(?:/|$)", re.I)


def setup_stdout():
    try:  # Windows 控制台默认 GBK，中文输出会炸
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        os.environ.setdefault("PYTHONIOENCODING", "utf-8")


def die(msg, code=1):
    print("ERROR: %s" % msg, file=sys.stderr)
    sys.exit(code)


def rel_repo(path):
    """仓库内相对路径；跨盘时 relpath 抛 ValueError，退回绝对路径展示。"""
    try:
        return os.path.relpath(path, ROOT).replace("\\", "/")
    except ValueError:
        return path.replace("\\", "/")


def git(args):
    try:
        return subprocess.run(["git"] + args, cwd=ROOT, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE)
    except FileNotFoundError:
        return None


def is_tracked(rel_path):
    """True=确定受跟踪；False=确定不受跟踪；None=判定不了（无 git / 仓库外）。"""
    p = git(["ls-files", "--error-unmatch", "--", rel_path])
    if p is None:
        return None
    if p.returncode == 0:
        return True
    if p.returncode == 1:
        return False
    return None


def is_ignored(rel_path):
    p = git(["check-ignore", "-q", "--", rel_path])
    if p is None:
        return None
    if p.returncode == 0:
        return True
    if p.returncode == 1:
        return False
    return None


def load_roster(path):
    if not os.path.isfile(path):
        die("未找到名单文件：%s\n"
            "      私有构建需要真实名单；先跑 tools/xlsx_to_roster.py 生成，"
            "或手工放置（该文件必须被 .gitignore 忽略）。" % rel_repo(path))
    try:
        data = json.load(io.open(path, encoding="utf-8"))
    except ValueError as e:
        die("名单文件解析失败 %s: %s" % (rel_repo(path), e))
    students = data.get("students")
    classes = data.get("classes")
    if not isinstance(students, list) or not students:
        die("%s 里没有可用的 students 数组" % rel_repo(path))
    if not isinstance(classes, dict) or not classes:
        die("%s 里没有可用的 classes 映射" % rel_repo(path))
    bad = [i for i, s in enumerate(students)
           if not isinstance(s, dict) or not (s.get("name") or "").strip()
           or not str(s.get("classId", "")).strip()]
    if bad:
        die("%s 有 %d 条记录缺 name/classId（首个下标 %d），拒绝产出残缺名单"
            % (rel_repo(path), len(bad), bad[0]))
    short = [i for i, s in enumerate(students)
             if s.get("reading") and len(str(s["reading"])) != len(str(s["name"]))]
    if short:
        die("%s 有 %d 条 reading 与姓名长度不等（首个下标 %d）" % (rel_repo(path), len(short), short[0]))
    return data, students, classes


def guard_out(rel_out):
    """输出路径必须是「被忽略 + 不受跟踪 + 不是源码位」，否则 fail-closed。"""
    if FORBIDDEN_OUT_RE.search("/" + rel_out) or FORBIDDEN_DIR_RE.match(rel_out):
        die("输出 %s 落在受跟踪的源码位置上，会把真实名单写进版本库。"
            "请改为被忽略的文件名（默认 students.internal.json）。" % rel_out)
    tracked = is_tracked(rel_out)
    if tracked is None:
        die("无法用 git 判定 %s 是否受跟踪（不在仓库内或没有 git）。拒绝继续。" % rel_out)
    if tracked:
        die("%s 已被 git 跟踪，绝不能作为真实名单的输出目标。"
            "先 git rm --cached %s 并在 .gitignore 补规则，或换个被忽略的输出路径。"
            % (rel_out, rel_out))
    ignored = is_ignored(rel_out)
    if ignored is None:
        die("无法用 git check-ignore 判定 %s 的忽略状态。拒绝继续。" % rel_out)
    if not ignored:
        die("%s 未被 .gitignore 忽略，写下去就有泄露风险。"
            "请先在 .gitignore 补规则（例如 *.internal.json）再运行。" % rel_out)


def check_app_js(names):
    """体检：受跟踪的 web/app.js 里是否已被注入过真实姓名。"""
    if not os.path.isfile(APP_JS):
        print("WARN  没找到 %s，跳过 DEFAULT_DATA 体检" % rel_repo(APP_JS))
        return 0
    hit = 0
    for line in io.open(APP_JS, encoding="utf-8").read().splitlines():
        if not line.lstrip().startswith(MARK):
            continue
        try:
            blob = json.loads(line.lstrip()[len(MARK):].rstrip().rstrip(";"))
        except ValueError:
            die("%s 的 DEFAULT_DATA 行解析不了，无法体检（该行为必须是单行 JSON）。"
                % rel_repo(APP_JS))
        known = set(names)
        overlap = [s.get("name") for s in (blob.get("students") or [])
                   if isinstance(s, dict) and s.get("name") in known]
        hit = len(overlap)
        if hit:
            die("检测到 %s 的 DEFAULT_DATA 里有 %d 个名字与真实名单重合 —— "
                "这是旧版 embed_roster 注入的痕迹。真实名单绝不能进受跟踪文件，"
                "请先还原该行（例：git checkout HEAD -- web/app.js）再构建。"
                % (rel_repo(APP_JS), hit))
        print("DEFAULT_DATA 体检: 受跟踪源码里为虚构示例名单，与真实名单零重合")
        return 0
    die("%s 里找不到 %s 行（单行示例名单是 Web 核心的硬约定）" % (rel_repo(APP_JS), MARK))


def main():
    setup_stdout()
    ap = argparse.ArgumentParser(description="真实名单 → 被忽略的 students.internal.json")
    ap.add_argument("--in", dest="src", default=DEFAULT_IN, help="输入名单 json，默认 students.json")
    ap.add_argument("--out", dest="dst", default=DEFAULT_OUT,
                    help="输出路径，默认 students.internal.json（必须被忽略）")
    ap.add_argument("--check", action="store_true", help="只校验输入/输出与体检，不写文件")
    ap.add_argument("--compact", action="store_true", help="压成单行，便于构建脚本内嵌")
    args = ap.parse_args()

    src = os.path.abspath(args.src)
    dst = os.path.abspath(args.dst)
    if src == dst:
        die("输入与输出是同一个文件")
    data, students, classes = load_roster(src)
    rel_in = rel_repo(src)
    if is_tracked(rel_in):
        die("输入 %s 竟然受 git 跟踪 —— 真实名单已在版本库里，先做隐私止血" % rel_in)

    rel_out = rel_repo(dst)
    if os.path.isabs(rel_out) or rel_out.startswith(".."):
        die("输出 %s 不在仓库内，无法用 .gitignore 保护" % rel_out)
    guard_out(rel_out)

    names = [s["name"] for s in students]
    check_app_js(names)

    if args.check:
        print("CHECK 通过：%s（%d 人 / %d 班级）→ %s（已忽略、未跟踪）"
              % (rel_in, len(students), len(classes), rel_out))
        return 0

    text = json.dumps(data, ensure_ascii=False, separators=(",", ":") if args.compact else None,
                      indent=None if args.compact else 2)
    if not text.endswith("\n"):
        text += "\n"
    tmp_dir = os.path.join(ROOT, ".tmp")
    tmp = None
    try:
        os.makedirs(tmp_dir, exist_ok=True)
        tmp = os.path.join(tmp_dir, "internal.write-%d.tmp" % os.getpid())
        with io.open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, dst)
    except OSError as e:
        die("写入 %s 失败: %s" % (rel_out, e))
    finally:
        if tmp and os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                print("WARN  临时件残留：%s（.tmp/ 已被忽略）" % rel_repo(tmp))

    print("OK 产出 %s：%d 人 / %d 个班级条目（%d 字节）"
          % (rel_out, len(students), len(classes), os.path.getsize(dst)))
    print("   输入 %s 未被改动；本工具不再改写任何受 git 跟踪的文件。" % rel_in)
    print("\n下一步（私有构建自己复制，工具不代劳）:")
    print("   把 %s 复制到构建资产位（例如 android/assets/students.json），" % rel_out)
    print("   该资产位同样受 .gitignore 保护；跑 python tools/privacy_gate.py 复查后再发版。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
