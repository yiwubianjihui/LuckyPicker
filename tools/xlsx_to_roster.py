#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# ================================================================
# xlsx_to_roster.py — 从「内部名单」表格生成仓库根 students.json
#
# 隐私声明：本脚本读写的是隐私红线文件（students.json 及备份），
# 输出里会出现真实姓名。控制台输出属于本机内容，请勿粘贴到公开渠道、
# 提交信息或 issue 中。脚本本身不含任何姓名/凭据，可以入库。
#
# 用法（仓库根或任意目录均可）:
#   python tools/xlsx_to_roster.py "C:\\path\\to\\内部名单.xlsx"
#   python tools/xlsx_to_roster.py "内部名单.xlsx" --dry-run
#   python tools/xlsx_to_roster.py "内部名单.xlsx" --keep-empty-classes
#   python tools/xlsx_to_roster.py "内部名单.xlsx" --allow-no-git   # 明确放弃忽略校验
#   之后：python tools/privacy_gate.py --release --ref HEAD --artifacts <本轮产物目录>
#
# 行为:
#   · 表头按名字定位列（班级/姓名/性别/读音/备注），不写死列号；
#   · 保留既有 students.json 中「保留班级」（默认 18）的全部学生原样不动；
#   · 表内班级（默认 19/20）整体替换；
#   · 备注命中删除标记（默认「暂时删除」等）的行不写入，并逐条打印；
#   · 读音非空才写 reading 字段；reading 与 name 长度不等 → 报错退出（不截断）；
#   · 覆盖前把原文件备份为 students.backup-YYYYMMDD.json；
#   · 写入前用 git check-ignore 校验目标/备份路径确实被忽略，否则拒绝写入；
#     判不了（不在 git 仓库/缺 git）同样拒绝写入 —— fail-closed，要放行必须显式
#     --allow-no-git，且日志里留得下这句警告；
#   · 原子写的临时件落在 .tmp/（被忽略）而不是 students.json.tmp，避免崩溃残留
#     留下一个未被忽略、含真实姓名的文件；
#   · 成功日志只打印真正存在的产物路径：临时件已经 rename 掉了，打它的旧路径会让人
#     去找一个不存在的文件。
#
# 依赖: 优先用 openpyxl；没有则退回内置的 xlsx 读取器（只依赖标准库
#       zipfile + xml.etree），因此本机不装第三方库也能跑。
# ================================================================
from __future__ import annotations

import argparse
import datetime as _dt
import json
import os
import re
import shutil
import subprocess
import sys
import zipfile
from xml.etree import ElementTree as ET

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# 表头别名（大小写不敏感，去空格）。这些是列名，不是数据。
HEADERS = {
    "class": ["班级", "班", "class", "classid", "class id", "班级编号"],
    "name": ["姓名", "名字", "学生", "学生姓名", "name", "student"],
    "gender": ["性别", "gender", "sex"],
    "reading": ["读音", "朗读", "朗读文本", "同音字", "拼音替代", "reading"],
    "note": ["备注", "注", "说明", "备注说明", "note", "remark", "comments"],
}

# 命中即剔除的备注（子串匹配，忽略大小写）
DEFAULT_DROP_MARKERS = ["暂时删除", "暂删", "删除", "剔除", "移出", "不在名单", "已毕业", "离校"]

MALE = {"男", "male", "m", "boy"}
FEMALE = {"女", "female", "f", "girl"}


def setup_stdout():
    try:  # Windows 控制台默认 GBK，中文输出会炸
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
        sys.stderr.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        os.environ.setdefault("PYTHONIOENCODING", "utf-8")


def die(msg, code=1):
    print("ERROR: %s" % msg, file=sys.stderr)
    sys.exit(code)


# ---------------------------------------------------------------- xlsx 读取
def _col_letters(ref):
    m = re.match(r"([A-Z]+)", ref or "")
    return m.group(1) if m else ""


def _letters_to_idx(letters):
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - 64)
    return idx - 1


NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def read_xlsx_stdlib(path, sheet_name=None):
    """最小 xlsx 读取器：sharedStrings + 首个工作表（或指定名字的表）。"""
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("{%s}si" % NS_MAIN):
                shared.append("".join(t.text or "" for t in si.iter("{%s}t" % NS_MAIN)))

        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rid_target = {}
        for rel in rels:
            rid_target[rel.get("Id")] = rel.get("Target")
        sheets = []
        for sh in wb.iter("{%s}sheet" % NS_MAIN):
            rid = ""
            for k, v in sh.attrib.items():
                if k.endswith("}id"):  # r:id
                    rid = v
            target = rid_target.get(rid, "")
            if target and not target.startswith("/"):
                target = "xl/" + target.lstrip("/")
            sheets.append((sh.get("name"), target.replace("\\", "/")))
        if not sheets:
            die("xlsx 里找不到工作表")
        target = None
        if sheet_name:
            for nm, tg in sheets:
                if nm == sheet_name:
                    target = tg
            die("找不到工作表 %s（现有: %s）" % (sheet_name, ", ".join(n for n, _ in sheets)))
        else:
            target = sheets[0][1]
            sheet_name = sheets[0][0]
        if not target or target not in z.namelist():
            candidates = [n for n in z.namelist() if re.match(r"xl/worksheets/[^/]+\.xml$", n)]
            if not candidates:
                die("xlsx 里找不到 worksheet xml")
            target = sorted(candidates)[0]

        ws_root = ET.fromstring(z.read(target))

    rows = []
    for row in ws_root.iter("{%s}row" % NS_MAIN):
        cells = {}
        for c in row.findall("{%s}c" % NS_MAIN):
            ci = _letters_to_idx(_col_letters(c.get("r")))
            if ci < 0:
                continue
            t = c.get("t") or ""
            v_el = c.find("{%s}v" % NS_MAIN)
            if t == "inlineStr":
                is_el = c.find("{%s}is" % NS_MAIN)
                val = "".join(x.text or "" for x in is_el.iter("{%s}t" % NS_MAIN)) if is_el is not None else None
            elif t == "s":
                val = shared[int(v_el.text)] if v_el is not None and v_el.text is not None else None
            else:
                raw = v_el.text if v_el is not None else None
                if raw is None:
                    val = None
                elif t == "b":
                    val = bool(int(raw))
                else:
                    try:
                        num = float(raw)
                        val = int(num) if num.is_integer() else num
                    except ValueError:
                        val = raw
            cells[ci] = val
        if cells:
            width = max(cells) + 1
            rows.append([cells.get(i) for i in range(width)])
        else:
            rows.append([])
    return sheet_name, rows


def read_sheet(path, sheet_name=None):
    try:
        import openpyxl  # noqa
    except ImportError:
        setup_stdout()
        return read_xlsx_stdlib(path, sheet_name)
    wb = openpyxl.load_workbook(path, data_only=True, read_only=True)
    if sheet_name and sheet_name in wb.sheetnames:
        ws = wb[sheet_name]
    else:
        if sheet_name:
            die("找不到工作表 %s（现有: %s）" % (sheet_name, ", ".join(wb.sheetnames)))
        ws = wb[wb.sheetnames[0]]
        sheet_name = wb.sheetnames[0]
    rows = [list(r) for r in ws.iter_rows(values_only=True)]
    wb.close()
    return sheet_name, rows


# ---------------------------------------------------------------- 表格解析
def norm_text(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return str(v).strip()


def find_header(rows):
    """在前 12 行里找同时含「班级」「姓名」的那一行，返回 (行号, {语义名: 列号})。"""
    for i, row in enumerate(rows[:12]):
        cells = [norm_text(c).lower() for c in row]
        colmap = {}
        for key, aliases in HEADERS.items():
            for alias in aliases:
                a = alias.lower()
                for j, cell in enumerate(cells):
                    if cell == a and key not in colmap:
                        colmap[key] = j
                        break
        if "class" in colmap and "name" in colmap:
            return i, colmap
    die("表头没找到「班级」「姓名」两列，前几行内容：%s"
        % " | ".join("/".join(norm_text(c) for c in r if norm_text(c)) for r in rows[:3]))


def normalize_class(v):
    s = norm_text(v)
    if not s:
        return ""
    m = re.search(r"\d+", s)  # 「19班」/「19」→ 19
    return m.group() if m else s


def normalize_gender(v):
    s = norm_text(v).lower()
    if not s:
        return ""
    if s in MALE:
        return "男"
    if s in FEMALE:
        return "女"
    return s  # 未知值原样带回，由调用方告警（WPF 侧会归一成空）


def load_sheet(path, sheet_name, drop_markers):
    actual, rows = read_sheet(path, sheet_name)
    hrow, colmap = find_header(rows)
    order = ["18", "19", "20"]  # 仅用于把非数字班号排在后面
    students, dropped, warnings = [], [], []
    for line_no, row in enumerate(rows[hrow + 1:], start=hrow + 2):
        def cell(key):
            j = colmap.get(key)
            if j is None or j >= len(row):
                return ""
            return norm_text(row[j])

        name = cell("name")
        if not name and not any(norm_text(c) for c in row):
            continue  # 整行空
        if not name:
            warnings.append("第 %d 行没有姓名，已跳过" % line_no)
            continue
        cid = normalize_class(cell("class"))
        if not cid:
            die("第 %d 行（%s）缺少班级，无法归入任何班级" % (line_no, name))
        gender = normalize_gender(cell("gender"))
        if gender and gender not in ("男", "女"):
            warnings.append("第 %d 行（%s）性别「%s」不是 男/女，程序会当成未填写" % (line_no, name, gender))
        reading = cell("reading")
        if reading:
            if len(reading) != len(name):
                die("第 %d 行 reading 与 name 长度不等（name=%d 字, reading=%d 字），"
                    "ReadingDialog/NameReading 要求等长，已中止且不写入。"
                    % (line_no, len(name), len(reading)))
            if reading == name:
                reading = ""
                warnings.append("第 %d 行（%s）读音与姓名相同，视为未填写" % (line_no, name))
        note = cell("note")
        hit = [m for m in drop_markers if m and m in note]
        if note and hit:
            dropped.append((line_no, cid, name, note))
            continue
        if note:
            warnings.append("第 %d 行（%s）备注「%s」非空但不含删除标记，已保留该学生"
                            % (line_no, name, note))
        stu = {"name": name, "classId": cid, "gender": gender}
        if reading:
            stu["reading"] = reading
        students.append(stu)

    def sort_key(s):
        cid = s["classId"]
        try:
            return (0, int(cid))
        except ValueError:
            return (1, order.index(cid) if cid in order else 999)

    students.sort(key=sort_key)
    return actual, colmap, students, dropped, warnings


# ---------------------------------------------------------------- git 忽略校验
def git_ignored(rel_path):
    """返回 (是否忽略, 是否能判定)。非仓库/git 缺失时返回 (None, False)。"""
    try:
        p = subprocess.run(
            ["git", "check-ignore", "-q", "--", rel_path],
            cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    except FileNotFoundError:
        return None, False
    if p.returncode == 0:
        return True, True
    if p.returncode == 1:
        return False, True
    return None, False


def require_ignored(rel_path, what, allow_no_git=False):
    ignored, decidable = git_ignored(rel_path)
    if not decidable:
        # 判不了「一定被忽略」就当没忽略：这份文件里是真实姓名，一次 git add -A 就进公开仓库。
        # 旧版在这里只 WARN 然后继续写，等于把红线保护交给「碰巧在不在 git 仓库」这个偶然条件。
        if allow_no_git:
            print("WARN  无法用 git 判定 %s 的忽略状态（不在 git 仓库或缺 git），"
                  "已按 --allow-no-git 明确要求放行：%s" % (what, rel_path))
            return
        die("无法用 git check-ignore 判定 %s 的忽略状态（不在 git 仓库、缺 git，或 git 报错）：%s\n"
            "        这是含真实姓名的红线文件，判不了就必须被忽略 → 拒绝写入（fail-closed）。"
            "确认这份副本不会被 git add 带走、并愿意放弃这层保护，再加 --allow-no-git 重跑。"
            % (what, rel_path))
    if not ignored:
        die("%s %s 未被 .gitignore 忽略，写进去有泄露风险。"
            "请先在 .gitignore 补一条规则再运行。" % (what, rel_path))


def rel_repo(path):
    """仓库内相对路径（跨盘时 relpath 会抛 ValueError，这里退回绝对路径展示）。"""
    try:
        return os.path.relpath(path, ROOT).replace("\\", "/")
    except ValueError:
        return path.replace("\\", "/")


def atomic_write_ignored(target, text, target_rel, allow_no_git=False):
    """先写临时件再 rename。临时件必须落在被 git 忽略的位置：以前直接写
    students.json.tmp，进程被杀就留下一个未被忽略、含真实姓名的文件，
    之后一次 git add -A 就会把它带进版本库。

    返回值是「没删掉的临时件」而不是临时件本身：os.replace 之后 tmp 已经不存在，
    旧版把它当成功信息打出来，等于让使用者去找一个根本不在的路径。
    成功返回 None。"""
    require_ignored(target_rel, "名单文件", allow_no_git)
    tmp = None
    tmp_dir = os.path.join(ROOT, ".tmp")
    try:
        os.makedirs(tmp_dir, exist_ok=True)
        tmp = os.path.join(tmp_dir, "students.write-%d.tmp" % os.getpid())
        require_ignored(".tmp/%s" % os.path.basename(tmp), "临时文件", allow_no_git)
    except OSError:
        tmp = None
    if tmp is None:  # .tmp 建不出来（只读盘等）→ 退回同目录，但仍要求被忽略
        tmp = target + ".tmp"
        require_ignored("%s.tmp" % target_rel, "临时文件", allow_no_git)
    try:
        with open(tmp, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, target)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                return rel_repo(tmp)
    return None


# ---------------------------------------------------------------- 主流程
def main():
    setup_stdout()
    ap = argparse.ArgumentParser(description="内部名单 xlsx → students.json（隐私红线文件）")
    ap.add_argument("xlsx", help="内部名单 xlsx 路径")
    ap.add_argument("--sheet", default=None, help="工作表名，默认第一个")
    ap.add_argument("--out", default=os.path.join(ROOT, "students.json"), help="输出 students.json 路径")
    ap.add_argument("--backup", default=None, help="备份路径，默认 students.backup-YYYYMMDD.json")
    ap.add_argument("--keep-classes", default="18",
                    help="从现有 students.json 原样保留的班级（逗号分隔），默认 18")
    ap.add_argument("--keep-empty-classes", action="store_true",
                    help="保留 classes 里没有学生的班级条目（默认删掉，见 wpf/Core.cs:151）")
    ap.add_argument("--drop-marker", action="append", default=None,
                    help="备注命中即剔除的子串，可重复；默认 %s" % "/".join(DEFAULT_DROP_MARKERS))
    ap.add_argument("--dry-run", action="store_true", help="只统计不写入")
    ap.add_argument("--force", action="store_true", help="允许覆盖已存在的备份文件")
    ap.add_argument("--allow-no-git", action="store_true",
                    help="判不了忽略状态时（不在 git 仓库/缺 git）仍然写入。"
                         "默认拒绝：这是含真实姓名的红线文件，宁可少写也不能少一层保护")
    args = ap.parse_args()
    drop_markers = args.drop_marker or DEFAULT_DROP_MARKERS

    if not os.path.isfile(args.xlsx):
        die("找不到 xlsx：%s" % args.xlsx)
    if os.path.abspath(args.out) == os.path.abspath(args.xlsx):
        die("输出路径不能就是输入表格")

    sheet, colmap, sheet_students, dropped, warnings = load_sheet(args.xlsx, args.sheet, drop_markers)

    old = {}
    if os.path.isfile(args.out):
        try:
            old = json.load(open(args.out, encoding="utf-8"))
        except ValueError as e:
            die("现有 %s 解析失败：%s" % (args.out, e))
    old_students = old.get("students") or []
    old_classes = old.get("classes") or {}
    keep_ids = [normalize_class(x) for x in args.keep_classes.split(",") if x.strip()]

    # 保留班级：原样复制（保留原字段与原顺序），其余班级由新表整体替换
    sheet_class_ids = sorted({s["classId"] for s in sheet_students},
                             key=lambda c: (0, int(c)) if c.isdigit() else (1, c))
    replaced = [c for c in sheet_class_ids if c not in keep_ids]
    kept_old = [s for s in old_students if str(s.get("classId", "")) in keep_ids]
    dropped_old = sorted({str(s.get("classId", "")) for s in old_students
                          if str(s.get("classId", "")) not in keep_ids})

    merged = []
    for s in kept_old:  # 原始字段集合不动
        merged.append(dict(s))
    for s in sheet_students:
        if s["classId"] in keep_ids:
            die("新表里出现保留班级 %s（%s），与 --keep-classes 冲突。"
                "要么把它从 keep 列表去掉，要么从表里删掉这些行。" % (s["classId"], s["name"]))
        merged.append(s)

    used_ids = sorted({s["classId"] for s in merged},
                      key=lambda c: (0, int(c)) if c.isdigit() else (1, c))
    classes = {}
    for cid in used_ids:
        classes[cid] = old_classes.get(cid) or ("%s班" % cid)
    empty_kept = []
    if args.keep_empty_classes:
        for cid, disp in old_classes.items():
            if cid not in classes:
                classes[cid] = disp
                empty_kept.append(cid)

    readings = [s for s in merged if s.get("reading")]
    by_class = {}
    for s in merged:
        by_class[s["classId"]] = by_class.get(s["classId"], 0) + 1

    print("工作表: %s   定位到的列: %s" % (sheet, ", ".join("%s=%d" % (k, v + 1) for k, v in sorted(colmap.items(), key=lambda kv: kv[1]))))
    print("原文件: %d 人 / %d 个班级条目" % (len(old_students), len(old_classes)))
    print("新表:   %d 行有效（班级 %s）" % (len(sheet_students), "/".join(sheet_class_ids)))
    for cid in sorted(by_class, key=lambda c: (0, int(c)) if c.isdigit() else (1, c)):
        tag = "原样保留" if cid in keep_ids else "整班替换"
        print("  班级 %s(%s): %d 人  [%s]" % (cid, classes.get(cid, ""), by_class[cid], tag))
    print("合计:   %d 人" % len(merged))
    print("reading: %d 条" % len(readings))
    print("剔除行: %d 条" % len(dropped))
    for line_no, cid, name, note in dropped:
        print("  第 %d 行 班级 %s  %s  备注「%s」→ 未写入" % (line_no, cid, name, note))
    if dropped_old:
        print("被替换掉的旧班级: %s（原有人数见上一行统计）" % "/".join(dropped_old))
    if empty_kept:
        print("保留的空班级: %s" % "/".join(empty_kept))
    else:
        gone = [c for c in old_classes if c not in classes]
        if gone:
            print("删除的空班级条目: %s" % "/".join(sorted(gone)))
    for w in warnings:
        print("WARN  %s" % w)

    if args.dry_run:
        print("\nDRY-RUN：未写入任何文件。")
        return 0

    out_rel = rel_repo(os.path.abspath(args.out))
    if os.path.isabs(out_rel) or out_rel.startswith(".."):
        die("输出路径不在仓库内，请显式指定仓库内的 students.json")
    require_ignored(out_rel, "名单文件", args.allow_no_git)

    if os.path.isfile(args.out):
        stamp = _dt.date.today().strftime("%Y%m%d")
        backup = args.backup or os.path.join(os.path.dirname(args.out), "students.backup-%s.json" % stamp)
        n = 1
        while os.path.exists(backup) and not args.force:
            n += 1
            base = "students.backup-%s" % stamp
            backup = os.path.join(os.path.dirname(args.out), "%s-%d.json" % (base, n))
        b_rel = rel_repo(os.path.abspath(backup))
        require_ignored(b_rel, "备份文件", args.allow_no_git)
        shutil.copy2(args.out, backup)
        print("备份:   %s" % b_rel)
    elif args.backup:
        require_ignored(rel_repo(os.path.abspath(args.backup)), "备份文件", args.allow_no_git)

    text = json.dumps({"classes": classes, "students": merged}, ensure_ascii=False, indent=2)
    residual = atomic_write_ignored(args.out, text, out_rel, args.allow_no_git)
    print("写入:   %s（%d 人 / %d 个班级条目）" % (out_rel, len(merged), len(classes)))
    print("        临时件走 .tmp/（受 .gitignore 保护），已随 rename 消耗，不留残余路径")
    if residual:
        print("WARN    临时件没删掉: %s（确认它在 .gitignore 覆盖范围内，别让 git add 带走）"
              % residual)
    print("\n提醒：本文件属隐私红线，不要提交、不要放进 _artifacts/ 等会被上传的目录、")
    print("      不要把内容粘贴到公开渠道。发布前请运行 python tools/privacy_gate.py。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
