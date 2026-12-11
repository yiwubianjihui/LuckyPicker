#!/usr/bin/env python3
# ================================================================
# gen_reading_js.py — 从 wpf/NameReading.cs 生成 web/reading-data.js
#
# 多音字读音表只有一份来源：C# 的 NameReading.Map。手工转写容易漏字或
# 抄错同音字，所以每次改完 NameReading.cs 都重新生成本文件，保证 Web /
# Android / Linux 与 Windows 版的读音候选完全一致。
#
#   python tools/gen_reading_js.py
# ================================================================
import io
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "wpf", "NameReading.cs")
OUT = os.path.join(ROOT, "web", "reading-data.js")

ENTRY = re.compile(
    r"E\(\s*'(?P<ch>.)'\s*,\s*\"(?P<pinyin>[^\"]*)\"\s*,\s*\"(?P<hint>[^\"]*)\"\s*,\s*'(?P<homo>.)'\s*\)"
)
KEY = re.compile(r"\[\s*'(?P<ch>.)'\s*\]\s*=\s*new\[\]")


def main():
    if not os.path.exists(SRC):
        print("ERROR: 缺少 %s" % SRC)
        sys.exit(1)
    text = io.open(SRC, encoding="utf-8").read()
    start = text.find("Map = new()")
    tail = text.find("public static string Spoken", start)
    end = text.rfind("};", start, tail) if tail > 0 else -1
    if start < 0 or end < 0:
        print("ERROR: 在 NameReading.cs 中找不到 Map 字典")
        sys.exit(1)
    body = text[start:end]

    mapping = {}
    order = []
    current = None
    for line in body.splitlines():
        key = KEY.search(line)
        if key:
            current = key.group("ch")
            if current in mapping:
                print("ERROR: 重复的字 %s" % current)
                sys.exit(1)
            mapping[current] = []
            order.append(current)
        for m in ENTRY.finditer(line):
            if current is None:
                print("ERROR: 条目出现在任何键之前：%s" % line)
                sys.exit(1)
            mapping[current].append(
                (m.group("pinyin"), m.group("hint"), m.group("homo"))
            )

    if not order:
        print("ERROR: 没有解析到任何读音条目")
        sys.exit(1)

    for ch in order:
        if not mapping[ch]:
            print("ERROR: 字 %s 没有任何读音候选" % ch)
            sys.exit(1)

    out = []
    out.append("// 本文件由 tools/gen_reading_js.py 自动生成，请勿手改。")
    out.append("// 来源：wpf/NameReading.cs 的 NameReading.Map（%d 个多音字）。" % len(order))
    out.append("(function (root) {")
    out.append("  var MAP = {")
    for ch in order:
        opts = ", ".join(
            '{ p: "%s", h: "%s", x: "%s" }' % (p, h, x) for (p, h, x) in mapping[ch]
        )
        out.append('    "%s": [%s],' % (ch, opts))
    out.append("  };")
    out.append("  root.LUCKY_READING_MAP = MAP;")
    out.append("  if (typeof module !== 'undefined' && module.exports) module.exports = MAP;")
    out.append("})(typeof window !== 'undefined' ? window : globalThis);")
    out.append("")

    io.open(OUT, "w", encoding="utf-8", newline="\n").write("\n".join(out))
    total = sum(len(mapping[c]) for c in order)
    print("OK 生成 %s：%d 字 / %d 条读音" % (OUT, len(order), total))


if __name__ == "__main__":
    main()
