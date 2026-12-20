'use strict';
// ================================================================
// 幸运摇人器 · 跨平台 Web 核心（Android WebView / Linux Electron / 浏览器通用）
// 无任何外部依赖（pako 用于 .xlsx 解压）。逻辑与 TTS 均可在 Node 中测试。
// ================================================================
(function () {
  var DEFAULT_DATA = {"classes":{"1":"示例一班","2":"示例二班","3":"示例三班"},"students":[{"name":"张伟","classId":"1","gender":"男"},{"name":"王芳","classId":"1","gender":"女"},{"name":"李娜","classId":"1","gender":"女"},{"name":"刘洋","classId":"1","gender":"男"},{"name":"陈静","classId":"1","gender":"女"},{"name":"杨帆","classId":"1","gender":"男"},{"name":"赵磊","classId":"1","gender":"男"},{"name":"黄敏","classId":"1","gender":"女"},{"name":"周杰","classId":"1","gender":"男"},{"name":"吴迪","classId":"1","gender":"男"},{"name":"徐婷","classId":"1","gender":"女"},{"name":"孙强","classId":"1","gender":"男"},{"name":"马超","classId":"1","gender":"男"},{"name":"朱琳","classId":"1","gender":"女"},{"name":"胡军","classId":"1","gender":"男"},{"name":"林晓","classId":"1","gender":"女"},{"name":"郭涛","classId":"1","gender":"男"},{"name":"何佳","classId":"1","gender":"女"},{"name":"高翔","classId":"2","gender":"男"},{"name":"罗雪","classId":"2","gender":"女"},{"name":"郑帅","classId":"2","gender":"男"},{"name":"梁月","classId":"2","gender":"女"},{"name":"谢东","classId":"2","gender":"男"},{"name":"宋佳","classId":"2","gender":"女"},{"name":"唐磊","classId":"2","gender":"男"},{"name":"许诺","classId":"2","gender":"女"},{"name":"韩冰","classId":"2","gender":"男"},{"name":"冯远","classId":"2","gender":"男"},{"name":"邓琪","classId":"2","gender":"女"},{"name":"曹阳","classId":"2","gender":"男"},{"name":"彭飞","classId":"2","gender":"男"},{"name":"曾露","classId":"2","gender":"女"},{"name":"潘阳","classId":"2","gender":"男"},{"name":"袁圆","classId":"2","gender":"女"},{"name":"蔡明","classId":"2","gender":"男"},{"name":"蒋一","classId":"2","gender":"男"},{"name":"余晖","classId":"3","gender":"男"},{"name":"杜鹃","classId":"3","gender":"女"},{"name":"叶舟","classId":"3","gender":"男"},{"name":"程琳","classId":"3","gender":"女"},{"name":"苏帆","classId":"3","gender":"男"},{"name":"魏东","classId":"3","gender":"男"},{"name":"丁兰","classId":"3","gender":"女"},{"name":"任平","classId":"3","gender":"男"},{"name":"沈虹","classId":"3","gender":"女"},{"name":"姚远","classId":"3","gender":"男"},{"name":"卢光","classId":"3","gender":"男"},{"name":"傅颖","classId":"3","gender":"女"},{"name":"钟意","classId":"3","gender":"男"},{"name":"姜潮","classId":"3","gender":"男"}]};

  // ---------- 纯 JS SHA-256 / HMAC（避免 file:// 下 WebCrypto 不可用） ----------
  var Sha256 = (function () {
    var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    function rotr(x, n) { return (x >>> n) | (x << (32 - n)); }
    function toBytes(msg) {
      var bytes = [];
      for (var i = 0; i < msg.length; i++) {
        var c = msg.charCodeAt(i);
        if (c < 0x80) bytes.push(c);
        else if (c < 0x800) { bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f)); }
        else if (c < 0xd800 || c >= 0xe000) { bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f)); }
        else {
          i++;
          var c2 = msg.charCodeAt(i);
          var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
          bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
        }
      }
      return bytes;
    }
    function hash(bytes) {
      var h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
      var l = bytes.length;
      var bitLenHi = Math.floor(l / 0x20000000), bitLenLo = (l << 3) >>> 0;
      var wl = bytes.slice(0);
      wl.push(0x80);
      while (wl.length % 64 !== 56) wl.push(0);
      wl.push((bitLenHi >>> 24) & 0xff,(bitLenHi >>> 16) & 0xff,(bitLenHi >>> 8) & 0xff,bitLenHi & 0xff);
      wl.push((bitLenLo >>> 24) & 0xff,(bitLenLo >>> 16) & 0xff,(bitLenLo >>> 8) & 0xff,bitLenLo & 0xff);
      var w = new Array(64);
      for (var i = 0; i < wl.length; i += 64) {
        for (var t = 0; t < 16; t++) {
          var o = i + t * 4;
          w[t] = ((wl[o] << 24) | (wl[o+1] << 16) | (wl[o+2] << 8) | wl[o+3]) >>> 0;
        }
        for (var t2 = 16; t2 < 64; t2++) {
          var s0 = rotr(w[t2-15],7) ^ rotr(w[t2-15],18) ^ (w[t2-15] >>> 3);
          var s1 = rotr(w[t2-2],17) ^ rotr(w[t2-2],19) ^ (w[t2-2] >>> 10);
          w[t2] = (w[t2-16] + s0 + w[t2-7] + s1) >>> 0;
        }
        var a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
        for (var t3 = 0; t3 < 64; t3++) {
          var S1 = rotr(e,6) ^ rotr(e,11) ^ rotr(e,25);
          var ch = (e & f) ^ ((~e) & g);
          var temp1 = (h + S1 + ch + K[t3] + w[t3]) >>> 0;
          var S0 = rotr(a,2) ^ rotr(a,13) ^ rotr(a,22);
          var maj = (a & b) ^ (a & c) ^ (b & c);
          var temp2 = (S0 + maj) >>> 0;
          h=g; g=f; f=e; e=(d+temp1)>>>0; d=c; c=b; b=a; a=(temp1+temp2)>>>0;
        }
        h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
        h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
      }
      function be(n) { return [(n>>>24)&0xff,(n>>>16)&0xff,(n>>>8)&0xff,n&0xff]; }
      return be(h0).concat(be(h1),be(h2),be(h3),be(h4),be(h5),be(h6),be(h7));
    }
    function hmac(keyBytes, msg) {
      var block = 64;
      var k = keyBytes.slice(0);
      if (k.length > block) k = hash(k);
      while (k.length < block) k.push(0);
      var ipad = [], opad = [];
      for (var i = 0; i < block; i++) { ipad.push(k[i] ^ 0x36); opad.push(k[i] ^ 0x5c); }
      return hash(opad.concat(hash(ipad.concat(toBytes(msg)))));
    }
    return { hash: hash, hmac: hmac, toBytes: toBytes };
  })();

  // ---------- 核心逻辑（可测试） ----------
  function trimZeros(digits) {
    var t = String(digits || '').replace(/^0+/, '');
    return t.length ? t : '0';
  }
  // 中文数字（至多三位，支持「十」「二十三」），与 wpf/DataIO.cs TryChineseNumber 一致
  var CN_DIGITS = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  function chineseNumber(s) {
    var text = String(s || '');
    if (!text.length || text.length > 3) return null;
    if (text.length === 1) {
      if (text === '十') return 10;
      return Object.prototype.hasOwnProperty.call(CN_DIGITS, text) ? CN_DIGITS[text] : null;
    }
    var ten = text.indexOf('十');
    if (ten < 0 || text.lastIndexOf('十') !== ten) return null;
    var tens = 1;
    if (ten > 0) {
      if (!Object.prototype.hasOwnProperty.call(CN_DIGITS, text.charAt(0)) || ten !== 1) return null;
      tens = CN_DIGITS[text.charAt(0)];
    }
    var ones = 0, tail = text.substring(ten + 1);
    if (tail.length) {
      if (tail.length !== 1 || !Object.prototype.hasOwnProperty.call(CN_DIGITS, tail.charAt(0))) return null;
      ones = CN_DIGITS[tail.charAt(0)];
    }
    return tens * 10 + ones;
  }

  var Core = {
    // 班级号规范化：与 wpf/ImportUtil.NormalizeClass 一致
    // 支持 "19班" "高一(3)班" "2026级3班" "三班" "２３班" 与 Excel 的 "3.0"
    normalizeClass: function (s) {
      if (s == null) return '';
      var text = String(s).replace(/[\u200B\u200C\u200D\uFEFF]/g, '').trim();
      if (!text.length) return '';
      var half = '';
      for (var i = 0; i < text.length; i++) {
        var ch = text.charAt(i);
        half += (ch >= '０' && ch <= '９') ? String(ch.charCodeAt(0) - 65296) : ch;
      }
      text = half.trim();
      if (!text.length) return '';
      if (/^[+-]?\d+(\.\d+)?$/.test(text)) {
        var n = parseFloat(text);
        if (isFinite(n) && Math.floor(n) === n && n >= 0 && n <= 999999) return String(Math.floor(n));
      }
      var before = /(\d+)\s*班/.exec(text);
      if (before) return trimZeros(before[1]);
      var numeral = (/班$/.test(text)) ? text.substring(0, text.length - 1).trim() : text;
      var cn = chineseNumber(numeral);
      if (cn !== null) return String(cn);
      var all = text.match(/\d+/g);
      if (all && all.length) return trimZeros(all[all.length - 1]);
      return text;
    },
    normalizeGender: function (s) {
      if (s == null) return '';
      var text = String(s).trim(), lower = text.toLowerCase();
      if (lower === '男' || lower === '男生' || lower === 'male' || lower === 'm' ||
        lower === 'boy' || lower === 'man') return '男';
      if (lower === '女' || lower === '女生' || lower === 'female' || lower === 'f' ||
        lower === 'girl' || lower === 'woman') return '女';
      if (text.indexOf('男') >= 0) return '男';
      if (text.indexOf('女') >= 0) return '女';
      return '';
    },
    findColumn: function (rows, keys) {
      if (!rows || !rows.length) return -1;
      var first = rows[0];
      for (var c = 0; c < first.length; c++) {
        var v = String(first[c] || '').trim();
        for (var k = 0; k < keys.length; k++) if (v.length && v.indexOf(keys[k]) >= 0) return c;
      }
      return -1;
    },
    parseCsv: function (text) {
      var rows = [], row = [], sb = '', inQ = false;
      var CR = 13, LF = 10;
      for (var i = 0; i < text.length; i++) {
        var code = text.charCodeAt(i);
        var ch = text.charAt(i);
        if (inQ) {
          if (ch === '"') {
            if (i + 1 < text.length && text.charAt(i + 1) === '"') { sb += '"'; i++; continue; }
            inQ = false;
            continue;
          }
          sb += ch;
          continue;
        }
        if (ch === '"') { inQ = true; continue; }
        if (ch === ',') { row.push(sb); sb = ''; continue; }
        if (code === CR || code === LF) {
          if (code === CR && i + 1 < text.length && text.charCodeAt(i + 1) === LF) i++;
          row.push(sb); sb = '';
          var has = false;
          for (var r2 = 0; r2 < row.length; r2++) if (row[r2].length) { has = true; break; }
          if (has) rows.push(row);
          row = [];
          continue;
        }
        sb += ch;
      }
      if (sb.length || row.length) { row.push(sb); rows.push(row); }
      return rows;
    },
    // ZIP 中央目录解析：本地文件头在 data descriptor（flag bit3）模式下大小写 0，
    // 必须从中央目录取压缩大小与偏移，否则流式打包的 .xlsx 会整表解析失败。
    zipEntries: function (u8, pako) {
      if (!u8 || !u8.length || !pako) return null;
      var out = {};
      function u32(o) { return (u8[o] | (u8[o+1] << 8) | (u8[o+2] << 16) | (u8[o+3] << 24)) >>> 0; }
      function u16(o) { return (u8[o] | (u8[o+1] << 8)) >>> 0; }
      var EOCD = 0x06054b50, CD = 0x02014b50, LOCAL = 0x04034b50;
      var pos = -1, floor = Math.max(0, u8.length - 65557);
      for (var k = u8.length - 22; k >= floor; k--) {
        if (k >= 0 && u32(k) === EOCD) { pos = k; break; }
      }
      if (pos < 0) return null;
      var count = u16(pos + 10), p = u32(pos + 16);
      for (var n = 0; n < count; n++) {
        if (p + 46 > u8.length || u32(p) !== CD) break;
        var method = u16(p + 10);
        var csize = u32(p + 20);
        var nameLen = u16(p + 28), extraLen = u16(p + 30), commentLen = u16(p + 32);
        var localOff = u32(p + 42);
        var name = '';
        for (var q = 0; q < nameLen; q++) name += String.fromCharCode(u8[p + 46 + q]);
        p += 46 + nameLen + extraLen + commentLen;
        if (!name.length) continue;
        if (localOff + 30 > u8.length || u32(localOff) !== LOCAL) continue;
        var dataOff = localOff + 30 + u16(localOff + 26) + u16(localOff + 28);
        if (dataOff + csize > u8.length) continue;
        var comp = u8.subarray(dataOff, dataOff + csize);
        var data = null;
        try {
          if (method === 0) data = comp;
          else if (method === 8) data = pako.inflateRaw(comp);
        } catch (e) { data = null; }
        if (data) out[name] = (data instanceof Uint8Array) ? data : new Uint8Array(data);
      }
      return out;
    },
    // 从 .xlsx 字节解析第一个工作表（依赖 pako 解压 deflate）
    parseXlsx: function (u8, pako) {
      if (!pako) return null;
      var entries = Core.zipEntries(u8, pako);
      if (!entries) return null;
      function toStr(a) { try { return new TextDecoder('utf-8').decode(a); } catch (e) { return ''; } }
      function decodeEnt(s) {
        return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
          .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#39;/g, "'").replace(/&#10;/g, ' ');
      }
      // 标签起点（要求标签名后紧跟空白 / '>' / '/'，避免 <row 命中 <rows）
      function tagAt(s, tag, from) {
        var i = from || 0;
        while (true) {
          i = s.indexOf('<' + tag, i);
          if (i < 0) return -1;
          var nx = s.charAt(i + tag.length + 1);
          if (nx === '' || nx === ' ' || nx === '\t' || nx === '\r' || nx === '\n' || nx === '>' || nx === '/') return i;
          i += tag.length + 1;
        }
      }
      // 支持 <row>…</row> 与自闭合 <row/>（Excel 对空行常写成 <row r="5"/>）
      function blocks(s, tag) {
        var out = [], pos = 0, closeTag = '</' + tag + '>';
        while (true) {
          var a = tagAt(s, tag, pos);
          if (a < 0) break;
          var gt = s.indexOf('>', a);
          if (gt < 0) break;
          if (s.charAt(gt - 1) === '/') { out.push(''); pos = gt + 1; continue; }
          var e = s.indexOf(closeTag, gt + 1);
          if (e < 0) break;
          out.push(s.substring(gt + 1, e));
          pos = e + closeTag.length;
        }
        return out;
      }
      var shared = [];
      var ss = entries['xl/sharedStrings.xml'];
      if (ss) {
        var ssXml = toStr(ss);
        var sis = blocks(ssXml, 'si');
        for (var si = 0; si < sis.length; si++) {
          var ts = blocks(sis[si], 't');
          var sb2 = '';
          for (var ti = 0; ti < ts.length; ti++) sb2 += ts[ti];
          shared.push(decodeEnt(sb2));
        }
      }
      var wbXml = toStr(entries['xl/workbook.xml'] || '');
      var sheetM = /<sheet[^>]*r:id="([^"]+)"/.exec(wbXml);
      if (!sheetM) return null;
      var rid = sheetM[1];
      var relsXml = toStr(entries['xl/_rels/workbook.xml.rels'] || '');
      var target = null;
      // 关系表逐项扫描（<Relationship .../> 为自闭合，不能用区间提取）
      var rels = [];
      var rpos = 0;
      while (true) {
        var ra = tagAt(relsXml, 'Relationship', rpos);
        if (ra < 0) break;
        var rg = relsXml.indexOf('>', ra);
        if (rg < 0) break;
        rels.push(relsXml.substring(ra, rg + 1));
        rpos = rg + 1;
      }
      for (var r3 = 0; r3 < rels.length; r3++) {
        var mId = /[ ]Id="([^"]*)"/.exec(rels[r3]);
        if (mId && mId[1] === rid) {
          var mTg = /[ ]Target="([^"]*)"/.exec(rels[r3]);
          if (mTg) target = decodeEnt(mTg[1]);
          break;
        }
      }
      if (!target) return null;
      if (target.charAt(0) === '/') target = target.substring(1); else target = 'xl/' + target;
      var shXml = toStr(entries[target] || '');
      if (!shXml) return null;
      function colIndex(ref) {
        var col = 0, done = false;
        for (var ci = 0; ci < ref.length; ci++) {
          var cc = ref.charCodeAt(ci);
          if (cc >= 65 && cc <= 90) { col = col * 26 + (cc - 64); done = true; }
          else if (cc >= 97 && cc <= 122) { col = col * 26 + (cc - 96); done = true; }
          else break;
        }
        return done ? col - 1 : -1;
      }
      var rows = [];
      var rowParts = blocks(shXml, 'row');
      for (var rp = 0; rp < rowParts.length; rp++) {
        var cells = [];
        var inner = rowParts[rp];
        var cStart = 0;
        // OOXML 里 <c> 的 r= 是可选属性（缺省时按文档顺序定位）。没有它就不能丢单元格，
        // 否则合规但省略 r= 的 xlsx 会静默导入 0 人，所以按「上一列 +1」兜底。
        var seqCol = 0;
        while (inner) {
          var ca = tagAt(inner, 'c', cStart);
          if (ca < 0) break;
          var cg = inner.indexOf('>', ca);
          if (cg < 0) break;
          var head = inner.substring(ca, cg + 1);
          var refM = /[ ]r="([A-Za-z]+)[0-9]+"/.exec(head);
          var typeM = /[ ]t="([^"]*)"/.exec(head);
          var type = typeM ? typeM[1] : '';
          var val = '';
          if (inner.charAt(cg - 1) === '/') {
            // 自闭合空单元格 <c r="A1" s="2"/>
            cStart = cg + 1;
          } else {
            var ce = inner.indexOf('</c>', cg + 1);
            if (ce < 0) break;
            var body = inner.substring(cg + 1, ce);
            if (type === 'inlineStr') {
              var ts2 = blocks(body, 't');
              for (var ti2 = 0; ti2 < ts2.length; ti2++) val += ts2[ti2];
              val = decodeEnt(val);
            } else {
              var vs = blocks(body, 'v');
              if (vs.length) {
                if (type === 's') {
                  var si2 = parseInt(vs[0], 10);
                  val = (!isNaN(si2) && shared[si2] !== undefined) ? shared[si2] : decodeEnt(vs[0]);
                } else {
                  val = decodeEnt(vs[0]);
                }
              }
            }
            cStart = ce + 4;
          }
          if (refM) {
            var idx = colIndex(refM[1]);
            if (idx >= 0) { while (cells.length <= idx) cells.push(''); cells[idx] = val; seqCol = idx + 1; }
          } else {
            while (cells.length <= seqCol) cells.push('');
            cells[seqCol] = val;
            seqCol++;
          }
        }
        var hasAny = false;
        for (var rc = 0; rc < cells.length; rc++) if (cells[rc] && cells[rc].length) { hasAny = true; break; }
        if (hasAny) rows.push(cells);
      }
      return rows;
    },
    buildStudents: function (rows, mapping) {
      var out = [];
      var start = mapping.header ? 1 : 0;
      for (var i = start; i < rows.length; i++) {
        var name = mapping.name >= 0 ? String(rows[i][mapping.name] || '').trim() : '';
        if (!name.length) continue;
        out.push({
          name: name,
          classId: this.normalizeClass(mapping.cls >= 0 ? rows[i][mapping.cls] : ''),
          gender: this.normalizeGender(mapping.gender >= 0 ? rows[i][mapping.gender] : '')
        });
      }
      return out;
    },
    pickOne: function (pool) {
      if (!pool || !pool.length) return null;
      return pool[Math.floor(Math.random() * pool.length)];
    },
    pickMany: function (pool, n) {
      var copy = pool.slice(0);
      var out = [];
      var limit = Math.min(n, copy.length);
      for (var i = 0; i < limit; i++) {
        var idx = Math.floor(Math.random() * copy.length);
        out.push(copy[idx]);
        copy.splice(idx, 1);
      }
      return out;
    },
    // 随机编号：与 wpf/MainWindow.xaml.cs 的 DrawNumber 逐条对齐
    //   · 取值范围是闭区间 [lo, hi]（WPF 用 rndShared.Next(lo, hi + 1)）
    //   · lo > hi 时由调用方交换（WPF 在弹窗里交换后再调用）
    //   · box = { key: 'lo-hi', pool: [] }：范围变化即重建池（WPF 的 numPoolKey 语义）
    //   · noRepeat=true：池空先按区间重填，再随机取出并移除（抽过的编号不再出现）
    //   · noRepeat=false：每次独立取值，不动池
    // 返回整数；入参非法时返回 NaN，由调用方提示。
    drawNumber: function (box, lo, hi, noRepeat) {
      if (!box) return NaN;
      var a = Math.floor(Number(lo)), b = Math.floor(Number(hi));
      if (!isFinite(a) || !isFinite(b)) return NaN;
      if (a > b) { var t = a; a = b; b = t; }
      var key = a + '-' + b;
      if (box.key !== key || Object.prototype.toString.call(box.pool) !== '[object Array]') {
        box.key = key;
        box.pool = [];
      }
      if (!noRepeat) return a + Math.floor(Math.random() * (b - a + 1));
      if (!box.pool.length) {
        for (var i = a; i <= b; i++) box.pool.push(i);
      }
      var at = Math.floor(Math.random() * box.pool.length);
      return box.pool.splice(at, 1)[0];
    }
  };

  // ================================================================
  // 1.3+27 新增模块：读音 / 宿主桥接 / 本机存储 / 抽选记录 /
  // 每人抽取次数统计 / 主题 / 名单导入。全部为纯 JS，可在 Node 中直接测试。
  // 语义以 wpf/ 1.2.4+26 为准（NameReading / HistoryStore / DrawStatisticsStore /
  // ThemeManager / ImportUtil / RosterImport）。
  // ================================================================

  // ---------- 姓名读音（reading 为整名同音字改写） ----------
  var Reading = {
    injected: null,
    // 候选表来自 web/reading-data.js（由 tools/gen_reading_js.py 从 wpf/NameReading.cs 生成）
    setTable: function (map) { Reading.injected = map || null; },
    table: function () {
      if (Reading.injected) return Reading.injected;
      try { if (typeof window !== 'undefined' && window && window.LUCKY_READING_MAP) return window.LUCKY_READING_MAP; } catch (e) {}
      try { if (typeof globalThis !== 'undefined' && globalThis.LUCKY_READING_MAP) return globalThis.LUCKY_READING_MAP; } catch (e) {}
      return null;
    },
    chars: function (s) {
      var out = [], str = String(s == null ? '' : s);
      for (var i = 0; i < str.length; i++) {
        var c = str.charCodeAt(i);
        if (c >= 0xd800 && c < 0xdc00 && i + 1 < str.length) { out.push(str.substr(i, 2)); i++; }
        else out.push(str.charAt(i));
      }
      return out;
    },
    len: function (s) { return Reading.chars(s).length; },
    optionsFor: function (ch) {
      var t = Reading.table();
      return (t && t[ch]) ? t[ch] : [];
    },
    isPolyphonic: function (ch) { return Reading.optionsFor(ch).length > 0; },
    // 姓名中每个可选读音的字位（供「设置读音」列候选）
    slots: function (name) {
      var chars = Reading.chars(name), out = [];
      for (var i = 0; i < chars.length; i++) {
        var opts = Reading.optionsFor(chars[i]);
        if (opts.length) out.push({ index: i, ch: chars[i], options: opts });
      }
      return out;
    },
    // picks: { 字位索引: 同音字 } —— 与 NameReading.Compose 一致
    compose: function (name, picks) {
      var chars = Reading.chars(name);
      if (!picks) return String(name || '');
      for (var k in picks) {
        var i = parseInt(k, 10);
        var v = String(picks[k] || '');
        if (!isNaN(i) && i >= 0 && i < chars.length && v.length) chars[i] = v;
      }
      return chars.join('');
    },
    // 校验：长度与姓名不一致（手改/导入串列）一律视为无效，回退按原名朗读
    valid: function (name, reading) {
      var r = String(reading == null ? '' : reading).trim();
      if (!r.length) return '';
      if (r === String(name || '').trim()) return '';
      if (Reading.len(r) !== Reading.len(name)) return '';
      return r;
    },
    // 交给语音引擎的文本：优先合法读音，否则原名（绝不读错人）
    spoken: function (stu) {
      if (!stu) return '';
      var name = String(stu.name || '').trim();
      return Reading.valid(name, stu.reading) || name;
    }
  };

  // ---------- 宿主环境（Android WebView / Electron / 浏览器） ----------
  var Host = {
    client: 'web',
    bridge: function () {
      try { return (typeof window !== 'undefined' && window && window.LuckyBridge) ? window.LuckyBridge : null; } catch (e) { return null; }
    },
    // env 可注入（window 形状或 {hasBridge,userAgent}），便于 Node 断言三种取值（契约 C）
    // 检测结果同时写回 Host.client，宿主判定只在这里发生一次
    detect: function (env) {
      env = env || {};
      var hasBridge;
      if (Object.prototype.hasOwnProperty.call(env, 'hasBridge')) hasBridge = !!env.hasBridge;
      else if (env.LuckyBridge) hasBridge = true;
      else hasBridge = !!Host.bridge();
      if (hasBridge) { Host.client = 'android'; return Host.client; }
      var ua;
      if (Object.prototype.hasOwnProperty.call(env, 'userAgent')) ua = String(env.userAgent || '');
      else if (env.navigator && env.navigator.userAgent) ua = String(env.navigator.userAgent);
      else ua = (typeof navigator !== 'undefined' && navigator) ? String(navigator.userAgent || '') : '';
      if (/Electron/i.test(ua)) { Host.client = 'electron'; return Host.client; }
      Host.client = 'web';
      return Host.client;
    },
    isClient: function () { return Host.client !== 'web'; },
    utf8: function (text) {
      if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(String(text));
      return Sha256.toBytes(String(text));
    },
    // UTF-8 字节 → 文本（与 utf8 配对，供 JSON 备份解码）
    fromUtf8: function (bytes) {
      try { return new TextDecoder('utf-8').decode(bytes); } catch (e) { return ''; }
    },
    toBase64: function (bytes) {
      var bin = '';
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      try { if (typeof btoa !== 'undefined') return btoa(bin); } catch (e) {}
      try { return Buffer.from(bytes).toString('base64'); } catch (e) { return ''; }
    },
    // 契约 C：有桥走 LuckyBridge.saveFile(name, base64, mime)（标准 base64），否则 blob + a[download]
    saveFile: function (name, text, mime, bridgeArg) {
      var bytes = Host.utf8(text == null ? '' : text);
      var b = (bridgeArg !== undefined && bridgeArg !== null) ? bridgeArg : Host.bridge();
      if (b && typeof b.saveFile === 'function') {
        try {
          var r = b.saveFile(String(name || 'file.txt'), Host.toBase64(bytes), String(mime || 'application/octet-stream'));
          return r !== false;
        } catch (e) { return false; }
      }
      try {
        if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return false;
        var blob = new Blob([bytes], { type: (mime || 'application/octet-stream') + ';charset=utf-8' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url;
        a.download = String(name || 'file.txt');
        document.body.appendChild(a);
        a.click();
        setTimeout(function () {
          try { URL.revokeObjectURL(url); } catch (e) {}
          // 只 revoke 不摘节点：导出几次就在 body 末尾留下几个隐形 <a>（历史记录窗口里还会被算进可点元素）
          try { if (a.parentNode) a.parentNode.removeChild(a); } catch (e) {}
        }, 2000);
        return true;
      } catch (e) { return false; }
    },
    // 契约 C：外链统一走桥，浏览器回退 window.open
    openExternal: function (url, bridgeArg) {
      var b = (bridgeArg !== undefined && bridgeArg !== null) ? bridgeArg : Host.bridge();
      if (b && typeof b.openExternal === 'function') {
        try { return b.openExternal(String(url || '')) !== false; } catch (e) { return false; }
      }
      try {
        if (typeof window !== 'undefined' && window && typeof window.open === 'function') {
          var w = window.open(String(url || ''), '_blank', 'noopener');
          return !!w || typeof window.open === 'function';
        }
      } catch (e) {}
      return false;
    }
  };

  // ---------- 本机存储：localStorage 不可用（file:// 不透明源）或配额耗尽时退回内存 ----------
  var KV = (function () {
    var mem = {};
    function ls() {
      try {
        if (typeof localStorage === 'undefined' || !localStorage) return null;
        var probe = '__lp_probe__';
        localStorage.setItem(probe, '1');
        localStorage.removeItem(probe);
        return localStorage;
      } catch (e) { return null; }
    }
    return {
      available: function () { return !!ls(); },
      get: function (k) {
        var s = ls();
        try { if (s) { var v = s.getItem(k); return v === null ? null : v; } } catch (e) {}
        return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null;
      },
      set: function (k, v) {
        var s = ls();
        try { if (s) { s.setItem(k, v); return true; } } catch (e) { mem[k] = v; return false; }
        mem[k] = v;
        return true;
      },
      del: function (k) {
        var s = ls();
        try { if (s) s.removeItem(k); } catch (e) {}
        delete mem[k];
      },
      // 内存兜底时数据只活在本次会话，界面必须说实话
      isDurable: function () { return !!ls(); }
    };
  })();

  // ---------- 抽选记录（最近 500 条，独立持久化，不受名单编辑影响） ----------
  var HISTORY_KEY = 'lucky_picker_history_v1';
  var History = {
    MAX: 500,
    items: [],
    loaded: false,
    error: null,
    now: function (d) {
      var x = d || new Date();
      function p(n) { return (n < 10 ? '0' : '') + n; }
      return x.getFullYear() + '-' + p(x.getMonth() + 1) + '-' + p(x.getDate()) + ' ' +
        p(x.getHours()) + ':' + p(x.getMinutes()) + ':' + p(x.getSeconds());
    },
    valid: function (e) { return !!e && typeof e.text === 'string'; },
    load: function () {
      if (History.loaded) return History.items;
      History.loaded = true;
      var raw = KV.get(HISTORY_KEY);
      if (!raw) return History.items;
      try {
        var o = JSON.parse(raw);
        if (Object.prototype.toString.call(o) === '[object Array]') {
          var out = [];
          for (var i = 0; i < o.length; i++) {
            if (!History.valid(o[i])) continue;
            if (Object.prototype.toString.call(o[i].names) !== '[object Array]') o[i].names = [];
            out.push(o[i]);
          }
          History.items = out.slice(0, History.MAX);
        }
      } catch (e) { History.error = e.message; }
      return History.items;
    },
    save: function () { return KV.set(HISTORY_KEY, JSON.stringify(History.items)); },
    // 与 wpf/MainWindow.CreateDrawHistory 同形：连抽前缀「连抽： 」，单人无前缀
    entry: function (classId, names, multi, at) {
      var list = [];
      var src = names || [];
      for (var i = 0; i < src.length; i++) {
        var n = String(src[i] == null ? '' : src[i]).trim();
        if (n.length) list.push(n);
      }
      var text = list.length ? (multi ? '连抽： ' + list.join('、') : (list.length === 1 ? list[0] : list.join('、'))) : '';
      return { time: History.now(at), text: text, classId: String(classId || ''), names: list };
    },
    add: function (entry) {
      if (!entry) return false;
      History.load();
      History.items.unshift(entry);
      if (History.items.length > History.MAX) History.items.length = History.MAX;
      return History.save();
    },
    clear: function () {
      History.items = [];
      History.loaded = true;
      History.error = null;
      KV.del(HISTORY_KEY);
      return true;
    },
    // 累计人次 = 各条记录姓名数之和（随机编号记录 names 为空，不计人次）；去重人数按班级+姓名
    summary: function () {
      var items = History.load(), draws = 0, people = {};
      for (var i = 0; i < items.length; i++) {
        var names = items[i].names || [];
        draws += names.length;
        for (var k = 0; k < names.length; k++) people[Stats.key(items[i].classId, names[k])] = true;
      }
      var uniq = 0;
      for (var q in people) if (Object.prototype.hasOwnProperty.call(people, q)) uniq++;
      return { records: items.length, draws: draws, people: uniq };
    },
    csvCell: function (v) {
      var text = String(v == null ? '' : v);
      if (text.length && '=+-@\t'.indexOf(text.charAt(0)) >= 0) text = "'" + text;
      return '"' + text.replace(/"/g, '""') + '"';
    },
    toCsv: function (nameOf) {
      var items = History.load();
      var lines = ['"时间","班级","人数","内容"'];
      for (var i = 0; i < items.length; i++) {
        var e = items[i];
        var cls = e.classId ? (nameOf ? nameOf(e.classId) : e.classId + '班') : '未分班';
        var names = e.names || [];
        lines.push([History.csvCell(e.time), History.csvCell(cls), String(names.length), History.csvCell(e.text)].join(','));
      }
      return '\uFEFF' + lines.join('\r\n') + '\r\n';
    },
    copyText: function () {
      var items = History.load(), out = [];
      for (var i = 0; i < items.length; i++) out.push(items[i].time + '  ' + items[i].text);
      return out.join('\n');
    }
  };

  // ---------- 每人抽取次数统计（按「班级 + 姓名」累计，独立文件，不受 500 条上限影响） ----------
  var STATS_KEY = 'lucky_picker_stats_v1';
  var Stats = {
    entries: [],
    loaded: false,
    error: null,
    key: function (classId, name) { return 'k' + String(classId || '') +
      '\u001f' + String(name == null ? '' : name).trim(); },
    load: function () {
      if (Stats.loaded) return Stats.entries;
      Stats.loaded = true;
      var raw = KV.get(STATS_KEY);
      if (!raw) return Stats.entries;
      try {
        var o = JSON.parse(raw);
        if (Object.prototype.toString.call(o) !== '[object Array]') return Stats.entries;
        var out = [];
        for (var i = 0; i < o.length; i++) {
          var e = o[i];
          if (!e || !String(e.name == null ? '' : e.name).trim()) continue;
          out.push({
            classId: String(e.classId || ''),
            name: String(e.name).trim(),
            count: Math.max(0, parseInt(e.count, 10) || 0),
            lastTime: String(e.lastTime || '')
          });
        }
        Stats.entries = out;
      } catch (e) { Stats.error = e.message; }
      return Stats.entries;
    },
    save: function () { return KV.set(STATS_KEY, JSON.stringify(Stats.entries)); },
    clear: function () {
      Stats.entries = [];
      Stats.loaded = true;
      Stats.error = null;
      KV.del(STATS_KEY);
      return true;
    },
    // 与 wpf/DrawStatisticsStore.Add 同语义：连抽每人计 1 次；
    // names 为空（随机编号）不计入统计。
    addEntry: function (entry) {
      if (!entry || !entry.names || !entry.names.length) return true;
      Stats.load();
      var cid = String(entry.classId || '');
      for (var i = 0; i < entry.names.length; i++) {
        var name = String(entry.names[i] == null ? '' : entry.names[i]).trim();
        if (!name.length) continue;
        var row = null;
        for (var k = 0; k < Stats.entries.length; k++) {
          if (Stats.entries[k].classId === cid && Stats.entries[k].name === name) { row = Stats.entries[k]; break; }
        }
        if (!row) { row = { classId: cid, name: name, count: 0, lastTime: '' }; Stats.entries.push(row); }
        row.count += 1;
        row.lastTime = entry.time || row.lastTime;
      }
      return Stats.save();
    },
    // 名单全员（含 0 次）+ 已移出名单的历史人员；次数倒序 → 班级 → 姓名
    rows: function (students, classFilter, nameOf) {
      var list = Stats.load(), merged = {}, order = [];
      function touch(classId, name) {
        var key = Stats.key(classId, name);
        if (!merged[key]) {
          merged[key] = { classId: String(classId || ''), name: name, count: 0, lastTime: '' };
          order.push(key);
        }
        return merged[key];
      }
      var src = students || [];
      for (var i = 0; i < src.length; i++) {
        var nm = String(src[i].name == null ? '' : src[i].name).trim();
        if (nm.length) touch(src[i].classId, nm);
      }
      for (var j = 0; j < list.length; j++) {
        var e = list[j];
        var row = touch(e.classId, e.name);
        row.count += e.count;
        if (String(e.lastTime) > String(row.lastTime)) row.lastTime = e.lastTime;
      }
      var out = [];
      for (var m = 0; m < order.length; m++) {
        var r = merged[order[m]];
        if (classFilter && r.classId !== classFilter) continue;
        out.push({
          classId: r.classId,
          className: r.classId ? (nameOf ? nameOf(r.classId) : r.classId + '班') : '未分班',
          name: r.name,
          count: r.count,
          lastTime: r.lastTime || '—'
        });
      }
      out.sort(function (a, b) {
        if (b.count !== a.count) return b.count - a.count;
        if (a.classId !== b.classId) return a.classId < b.classId ? -1 : 1;
        return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
      });
      return out;
    },
    // 筛选器班级集合 = 名单班级 ∪ 统计里的历史班级（对齐 WPF RebuildClassFilter）
    filterIds: function (classIds) {
      var seen = {}, out = [];
      var ids = classIds || [];
      for (var i = 0; i < ids.length; i++) if (!seen[ids[i]]) { seen[ids[i]] = true; out.push(ids[i]); }
      var list = Stats.load();
      for (var j = 0; j < list.length; j++) {
        var cid = list[j].classId;
        if (cid && !seen[cid]) { seen[cid] = true; out.push(cid); }
      }
      out.sort(function (a, b) { return a < b ? -1 : (a > b ? 1 : 0); });
      return out;
    },
    info: function (rows) {
      var total = 0, drawn = 0;
      for (var i = 0; i < rows.length; i++) { total += rows[i].count; if (rows[i].count > 0) drawn++; }
      return '当前显示 ' + rows.length + ' 人 · 累计 ' + total + ' 人次 · 有抽取记录 ' + drawn + ' 人';
    },
    toCsv: function (rows) {
      var lines = ['"姓名","班级","抽取次数","最近抽取时间"'];
      for (var i = 0; i < rows.length; i++) {
        lines.push([History.csvCell(rows[i].name), History.csvCell(rows[i].className),
          String(rows[i].count), History.csvCell(rows[i].lastTime)].join(','));
      }
      return '\uFEFF' + lines.join('\r\n') + '\r\n';
    }
  };

  // ---------- 三套配色（对应 wpf/ThemeManager.cs 的 sage / mist / ink） ----------
  var Theme = {
    STORE_KEY: 'lucky_picker_theme_v1',
    ids: ['sage', 'mist', 'ink'],
    meta: {
      sage: { name: '鼠尾草绿', desc: '低饱和 · 默认' },
      mist: { name: '雾霭蓝', desc: '冷静 · 清透' },
      ink: { name: '墨色极简', desc: '中性 · 黑白' }
    },
    // 关键色按 ThemeManager.cs 的调色板取值，供色板预览与测试断言；
    // 实际渲染由 index.html 里 :root[data-theme=...] 的 CSS 变量承担。
    palettes: {
      sage: { canvas: '#f4f4f0', surface: '#ffffff', stroke: '#e5e5df', ink: '#1f2421',
        sub: '#6f756f', accent: '#3f6b58', accentInk: '#2f5446', accentSoft: '#edf3ef', chipBg: '#f5f3ed' },
      mist: { canvas: '#f3f5f8', surface: '#ffffff', stroke: '#e1e6ed', ink: '#1c2430',
        sub: '#64707f', accent: '#3b6e8f', accentInk: '#274f66', accentSoft: '#eaf1f6', chipBg: '#eef2f6' },
      ink: { canvas: '#f3f3f1', surface: '#ffffff', stroke: '#e2e2de', ink: '#181818',
        sub: '#6b6b68', accent: '#2b2b2b', accentInk: '#181818', accentSoft: '#efefec', chipBg: '#f4f4f1' }
    },
    normalize: function (id) {
      var s = String(id == null ? '' : id);
      return Theme.ids.indexOf(s) >= 0 ? s : 'sage';
    },
    palette: function (id) { return Theme.palettes[Theme.normalize(id)]; },
    current: 'sage',
    load: function () { Theme.current = Theme.normalize(KV.get(Theme.STORE_KEY)); return Theme.current; },
    apply: function (id, persist) {
      var nid = Theme.normalize(id);
      Theme.current = nid;
      try {
        if (typeof document !== 'undefined' && document.documentElement) {
          document.documentElement.setAttribute('data-theme', nid);
        }
      } catch (e) {}
      if (persist !== false) KV.set(Theme.STORE_KEY, nid);
      return nid;
    }
  };

  // ---------- 名单导入（表头识别 / 列匹配 / 去重 / 编码探测 / 内置模板） ----------
  // 语义对齐 wpf/RosterImport.cs（ClassifyHeader / DetectHeaderRow / Suggest / Build）。
  var Import = {
    normalizeHeader: function (cell) {
      var s = String(cell == null ? '' : cell), out = '';
      for (var i = 0; i < s.length; i++) {
        var ch = s.charAt(i);
        if (/\s/.test(ch) || ch === '*' || ch === ':' || ch === '：' || ch === '-' || ch === '_') continue;
        out += ch.toLowerCase();
      }
      return out;
    },
    // 判定顺序与 WPF 一致：读音 → 性别 → 班级 → 姓名（「班级」含「班」，故先判读音/性别）
    classifyHeader: function (cell) {
      var h = Import.normalizeHeader(cell);
      if (!h.length) return '';
      if (h.indexOf('读音') >= 0 || h.indexOf('朗读') >= 0 || h.indexOf('发音') >= 0 ||
        h.indexOf('拼音') >= 0 || h.indexOf('reading') === 0) return 'reading';
      if (h.indexOf('性别') >= 0 || h.indexOf('gender') === 0 || h.indexOf('sex') === 0) return 'gender';
      if (h.indexOf('班级') >= 0 || h.indexOf('班别') >= 0 || h === '班' || h.indexOf('class') === 0) return 'class';
      if (h.indexOf('姓名') >= 0 || h.indexOf('名字') >= 0 || h.indexOf('名称') >= 0 ||
        h === '学生' || h.indexOf('name') === 0) return 'name';
      return '';
    },
    cleanCell: function (v) {
      return String(v == null ? '' : v).replace(/[\u200B\u200C\u200D\uFEFF]/g, '').trim();
    },
    detectHeaderRow: function (rows) {
      var bestRow = -1, bestScore = 0;
      var limit = Math.min(rows.length, 12);
      for (var r = 0; r < limit; r++) {
        var recognized = 0, hasName = false;
        var row = rows[r] || [];
        for (var c = 0; c < row.length; c++) {
          var kind = Import.classifyHeader(row[c]);
          if (!kind) continue;
          recognized++;
          if (kind === 'name') hasName = true;
        }
        if (!hasName) continue;
        var score = recognized + 3;
        if (score > bestScore) { bestScore = score; bestRow = r; }
        if (recognized >= 2) break;
      }
      return bestRow;
    },
    columnCount: function (rows) {
      var cols = 0;
      for (var i = 0; i < rows.length; i++) cols = Math.max(cols, (rows[i] || []).length);
      return cols;
    },
    guessNameColumn: function (rows, cols, skip) {
      var best = -1, bestScore = -1;
      var sample = Math.min(rows.length, 30);
      for (var c = 0; c < cols; c++) {
        if (c === skip) continue;
        var hit = 0, total = 0;
        for (var r = 0; r < sample; r++) {
          var v = Import.cleanCell((rows[r] || [])[c]);
          if (!v.length) continue;
          total++;
          // 2~4 个字、不含纯数字、不含「班」的列最像姓名
          if (v.length <= 4 && !/^\d+(\.\d+)?$/.test(v) && v.indexOf('班') < 0) hit++;
        }
        var score = total ? hit / total : -1;
        if (score > bestScore) { bestScore = score; best = c; }
      }
      return best;
    },
    guessClassColumn: function (rows, cols, nameCol) {
      var best = -1, bestScore = -1;
      var sample = Math.min(rows.length, 30);
      for (var c = 0; c < cols; c++) {
        if (c === nameCol) continue;
        var hit = 0, total = 0;
        for (var r = 0; r < sample; r++) {
          var v = Import.cleanCell((rows[r] || [])[c]);
          if (!v.length) continue;
          total++;
          if (/\d+\s*班/.test(v) || /^\d+(\.\d+)?$/.test(v) || v.indexOf('班') >= 0) hit++;
        }
        var score = total ? hit / total : -1;
        if (score > bestScore) { bestScore = score; best = c; }
      }
      return best;
    },
    guessGenderColumn: function (rows, cols, skip1, skip2) {
      var best = -1, bestScore = -1;
      var sample = Math.min(rows.length, 30);
      for (var c = 0; c < cols; c++) {
        if (c === skip1 || c === skip2) continue;
        var hit = 0, total = 0;
        for (var r = 0; r < sample; r++) {
          var v = Import.cleanCell((rows[r] || [])[c]);
          if (!v.length) continue;
          total++;
          if (v === '男' || v === '女' || v === '男生' || v === '女生' ||
            /^m(ale)?$/i.test(v) || /^f(emale)?$/i.test(v)) hit++;
        }
        var score = total ? hit / total : -1;
        if (hit && score > bestScore) { bestScore = score; best = c; }
      }
      return best;
    },
    suggest: function (rows, headerRow) {
      var cols = Import.columnCount(rows);
      var map = { header: headerRow >= 0 ? headerRow : -1, name: -1, cls: -1, gender: -1, reading: -1 };
      if (headerRow >= 0 && headerRow < rows.length) {
        var header = rows[headerRow] || [];
        for (var c = 0; c < header.length; c++) {
          var kind = Import.classifyHeader(header[c]);
          if (kind === 'name' && map.name < 0) map.name = c;
          else if (kind === 'class' && map.cls < 0) map.cls = c;
          else if (kind === 'gender' && map.gender < 0) map.gender = c;
          else if (kind === 'reading' && map.reading < 0) map.reading = c;
        }
        if (map.name < 0) map.name = 0;
        return map;
      }
      map.name = Import.guessNameColumn(rows, cols, -1);
      map.cls = Import.guessClassColumn(rows, cols, map.name);
      map.gender = Import.guessGenderColumn(rows, cols, map.name, map.cls);
      return map;
    },
    // 编码探测：BOM 优先，其次严格 UTF-8，失败回退 GBK（Excel 导出的 csv 常见）
    decodeText: function (u8) {
      var bytes = (u8 instanceof Uint8Array) ? u8 : new Uint8Array(u8 || []);
      function strip(n) { return bytes.subarray(n); }
      if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
        return { text: new TextDecoder('utf-8').decode(strip(3)), encoding: 'utf-8-bom' };
      }
      if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
        return { text: new TextDecoder('utf-16le').decode(strip(2)), encoding: 'utf-16le' };
      }
      if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
        return { text: new TextDecoder('utf-16be').decode(strip(2)), encoding: 'utf-16be' };
      }
      try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf-8' };
      } catch (e) {}
      try {
        return { text: new TextDecoder('gbk').decode(bytes), encoding: 'gbk' };
      } catch (e2) {}
      return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'utf-8-replace' };
    },
    // 与 WPF Build 同口径：空行 / 空姓名 / 同班重名（文件内）/ 已在名单中 分别计数
    build: function (rows, map, existing) {
      var res = {
        accepted: [], dataRows: 0, emptyRows: 0, emptyNames: 0,
        duplicateInFile: 0, duplicateExisting: 0, warnings: []
      };
      var start = (map.header >= 0) ? map.header + 1 : 0;
      var seen = {}, exist = {};
      var ex = existing || [];
      for (var i = 0; i < ex.length; i++) {
        exist[Key.of(ex[i].classId, Import.cleanCell(ex[i].name))] = true;
      }
      for (var r = start; r < rows.length; r++) {
        var row = rows[r] || [];
        res.dataRows++;
        var blank = true;
        for (var c0 = 0; c0 < row.length; c0++) if (Import.cleanCell(row[c0]).length) { blank = false; break; }
        if (blank) { res.emptyRows++; continue; }
        var name = Import.cleanCell(map.name >= 0 ? row[map.name] : '');
        if (!name.length) {
          res.emptyNames++;
          res.warnings.push('第 ' + (r + 1) + ' 行：姓名为空，已跳过');
          continue;
        }
        var classId = (map.cls >= 0) ? Core.normalizeClass(Import.cleanCell(row[map.cls])) : '';
        if (!classId.length) classId = map.defaultClass || '1';
        var gender = (map.gender >= 0) ? Core.normalizeGender(Import.cleanCell(row[map.gender])) : '';
        var reading = (map.reading >= 0) ? Reading.valid(name, Import.cleanCell(row[map.reading])) : '';
        var key = Key.of(classId, name);
        if (seen[key]) {
          res.duplicateInFile++;
          res.warnings.push('第 ' + (r + 1) + ' 行：' + name + '（' + classId + '班）同班重名，已跳过');
          continue;
        }
        seen[key] = true;
        if (exist[key]) {
          res.duplicateExisting++;
          res.warnings.push('第 ' + (r + 1) + ' 行：' + name + '（' + classId + '班）已在名单中，已跳过');
          continue;
        }
        var stu = { name: name, classId: classId, gender: gender };
        if (reading.length) stu.reading = reading;
        res.accepted.push(stu);
      }
      return res;
    },
    merge: function (current, accepted, replace) {
      var out = replace ? [] : current.slice();
      var seen = {};
      if (!replace) {
        for (var i = 0; i < current.length; i++) seen[Key.of(current[i].classId, current[i].name)] = true;
      }
      for (var j = 0; j < accepted.length; j++) {
        var k = Key.of(accepted[j].classId, accepted[j].name);
        if (seen[k]) continue;
        seen[k] = true;
        out.push(accepted[j]);
      }
      return out;
    },
    // 内置导入模板（全部为虚构示例名，不含真实学生）
    templateCsv: function () {
      return '\uFEFF姓名,班级,性别,读音\n' +
        '张伟,3班,男,\n' +
        '王芳,3班,女,\n' +
        '曾露,3班,女,增露\n';
    },
    templateName: function () { return 'YBH幸运摇人器-名单导入模板.csv'; }
  };

  // 同班重名的判定键（与 WPF RosterImport.Key 一致：班级 + 姓名）
  var Key = {
    of: function (classId, name) { return String(classId || '') + '\u0001' + String(name || '') },
    ofStudent: function (s) { return Key.of(s && s.classId, s && s.name); }
  };

  // ---------- TTS 引擎（微软神经语音直连 + 百度 + 本地语音） ----------
  var TTS = {
    voice: 'zh-CN-XiaoxiaoNeural',
    source: 'auto',
    online: true,
    azureRegion: null,
    azureToken: null,
    azureExp: 0,
    cache: {},
    onStatus: null,

    uuid: function () {
      return 'xxxxxxxxxxxx4xxxyxxxxxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.random() * 16 | 0;
        var v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
      });
    },
    b64ToBytes: function (b64) {
      var bin = atob(b64);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    },
    bytesToB64: function (bytes) {
      var bin = '';
      for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    },
    msDate: function () {
      var d = new Date();
      var days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
      var months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
      var p = function (n) { return (n < 10 ? '0' : '') + n; };
      return (days[d.getUTCDay()] + ', ' + p(d.getUTCDate()) + ' ' + months[d.getUTCMonth()] + ' ' +
        d.getUTCFullYear() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) + ' GMT').toLowerCase();
    },
    msSignature: function (urlStr) {
      var url = urlStr.split('://')[1];
      var encodedUrl = encodeURIComponent(url);
      var uid = this.uuid();
      var fd = this.msDate();
      var bytesToSign = ('MSTranslatorAndroidApp' + encodedUrl + fd + uid).toLowerCase();
      var key = this.b64ToBytes('oik6PdDdMnOXemTbwvMn9de/h9lFnfBaCWbGMMZqqoSaQaqUOqjVGm5NqsmjcBI1x+sS9ugjB55HEJWRiFXYFw==');
      var sig = Sha256.hmac(key, bytesToSign);
      return 'MSTranslatorAndroidApp::' + this.bytesToB64(sig) + '::' + fd + '::' + uid;
    },
    msEndpoint: function () {
      var self = this;
      var now = Math.floor(Date.now() / 1000);
      if (self.azureToken && now < self.azureExp - 180) return Promise.resolve(true);
      var url = 'https://dev.microsofttranslator.com/apps/endpoint?api-version=1.0';
      return fetch(url, {
        method: 'POST',
        headers: {
          'Accept-Language': 'zh-Hans',
          'X-ClientVersion': '4.0.530a 5fe1dc6c',
          'X-UserId': '0f04d16a175c411e',
          'X-HomeGeographicRegion': 'zh-Hans-CN',
          'X-ClientTraceId': self.uuid(),
          'X-MT-Signature': self.msSignature(url),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/127.0.0.0 Safari/537.36 Edg/127.0.0.0',
          'Content-Type': 'application/json; charset=utf-8'
        }
      }).then(function (r) {
        if (!r.ok) throw new Error('token ' + r.status);
        return r.json();
      }).then(function (d) {
        if (!d || !d.r || !d.t) throw new Error('empty token');
        self.azureRegion = d.r;
        self.azureToken = d.t;
        try {
          var payload = d.t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
          while (payload.length % 4 !== 0) payload += '=';
          self.azureExp = JSON.parse(decodeURIComponent(escape(atob(payload)))).exp || 0;
        } catch (e) { self.azureExp = 0; }
        return true;
      });
    },
    escapeXml: function (t) {
      return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    },
    azureTts: function (text) {
      var self = this;
      return self.msEndpoint().then(function () {
        var url = 'https://' + self.azureRegion + '.tts.speech.microsoft.com/cognitiveservices/v1';
        var ssml = '<speak xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts" version="1.0" xml:lang="zh-CN"> <voice name="' + self.voice + '"> <mstts:express-as style="general" styledegree="2.0" role="default"> <prosody rate="+0%" pitch="+0Hz" volume="+0%">' + self.escapeXml(text) + '</prosody> </mstts:express-as> </voice> </speak>';
        return fetch(url, {
          method: 'POST',
          headers: {
            'Authorization': self.azureToken,
            'Content-Type': 'application/ssml+xml',
            'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
            'User-Agent': 'Mozilla/5.0'
          },
          body: ssml
        }).then(function (r) {
          if (!r.ok) throw new Error('speech ' + r.status);
          return r.blob();
        });
      });
    },
    baiduTts: function (text) {
      var url = 'https://fanyi.baidu.com/gettts?lan=zh&text=' + encodeURIComponent(text) + '&spd=5&source=web';
      return fetch(url, {
        headers: { 'User-Agent': 'Mozilla/5.0', 'Referer': 'https://fanyi.baidu.com/' }
      }).then(function (r) {
        if (!r.ok) throw new Error('baidu ' + r.status);
        return r.blob();
      });
    },
    voiceDisplay: function () {
      var v = this.voice;
      if (v.indexOf('Yunxi') >= 0) return '云希';
      if (v.indexOf('Yunyang') >= 0) return '云扬';
      return '晓晓';
    },
    status: function (s) {
      if (this.onStatus) { try { this.onStatus(s); } catch (e) {} }
    },
    // 本地语音（Web Speech API）是否真的可用；不可用时不再静默失败
    hasLocal: function () {
      try {
        return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
      } catch (e) { return false; }
    },
    // 取一段语音：缓存命中 → 在线（按 source 策略）→ 兜底标记 local
    fetchBlob: function (text) {
      var self = this;
      var key = text + '|' + self.voice;
      if (self.cache[key]) return Promise.resolve({ blob: self.cache[key], tag: 'cache' });
      if (!self.online || self.source === 'off') return Promise.resolve({ tag: 'local' });
      var tryAzure = function () {
        return self.azureTts(text).then(function (b) { return { blob: b, tag: 'azure' }; });
      };
      var tryBaidu = function () {
        return self.baiduTts(text).then(function (b) { return { blob: b, tag: 'baidu' }; });
      };
      var chain;
      if (self.source === 'azure') chain = tryAzure();
      else if (self.source === 'baidu') chain = tryBaidu();
      else chain = tryAzure().catch(function () { return tryBaidu(); });
      return chain.then(function (res) { self.cache[key] = res.blob; return res; })
        .catch(function () { return { tag: 'local' }; });
    },
    // 播放已取得的语音（含本地兜底与状态提示）
    playResolved: function (res, text) {
      var self = this;
      if (!res || res.tag === 'local') {
        if (self.hasLocal()) { self.localSpeak(text); self.status('♪ 本地语音（离线/备用）'); }
        else self.status('⚠ 无可用语音：在线合成失败且浏览器不支持本地语音');
        return Promise.resolve();
      }
      self.status(res.tag === 'cache' ? '♪ 语音缓存命中（' + self.voiceDisplay() + '）'
        : res.tag === 'azure' ? '♪ 微软神经语音（' + self.voiceDisplay() + '）' : '♪ 百度在线语音');
      return self.play(res.blob);
    },
    speak: function (text) {
      var self = this;
      if (!text) return Promise.resolve();
      self.status('♪ 正在合成语音...');
      return self.fetchBlob(text).then(function (res) { return self.playResolved(res, text); });
    },
    // 连抽播报：并行取音频（复用缓存），再按顺序播放，段间无串行等待空档
    speakSequence: function (texts) {
      var self = this;
      var list = [];
      for (var i = 0; i < texts.length; i++) if (texts[i]) list.push(texts[i]);
      if (!list.length) return Promise.resolve();
      var jobs = [];
      for (var j = 0; j < list.length; j++) jobs.push(self.fetchBlob(list[j]));
      return Promise.all(jobs).then(function (resList) {
        var seq = Promise.resolve();
        for (var k = 0; k < resList.length; k++) {
          (function (res, txt) {
            seq = seq.then(function () { return self.playResolved(res, txt); });
          })(resList[k], list[k]);
        }
        return seq;
      });
    },
    play: function (blob) {
      return new Promise(function (resolve) {
        if (typeof Audio === 'undefined') { resolve(); return; }
        var url;
        try { url = URL.createObjectURL(blob); } catch (e) { resolve(); return; }
        var a = new Audio(url);
        var done = function () { try { URL.revokeObjectURL(url); } catch (e) {} resolve(); };
        a.onended = done;
        a.onerror = done;
        try { var p = a.play(); if (p && p.catch) p.catch(done); } catch (e) { done(); }
      });
    },
    localSpeak: function (text) {
      if (!this.hasLocal()) return false;
      try {
        speechSynthesis.cancel();
        var u = new SpeechSynthesisUtterance(text);
        u.lang = 'zh-CN';
        u.rate = 1;
        var v = this.pickVoice();
        if (v) u.voice = v;
        speechSynthesis.speak(u);
        return true;
      } catch (e) { return false; }
    },
    pickVoice: function () {
      try {
        var voices = speechSynthesis.getVoices();
        for (var i = 0; i < voices.length; i++) {
          var lg = voices[i].lang || '';
          if (lg.toLowerCase().indexOf('zh') === 0) return voices[i];
        }
      } catch (e) {}
      return null;
    },
    // 预热：只合成并缓存、不播放。并行发起（错峰 120ms），不再逐个串行等待上一个完成
    warmup: function (names) {
      var self = this;
      var queue = [];
      for (var i = 0; i < names.length; i++) {
        var nm = names[i];
        if (!nm) continue;
        if (self.cache[nm + '|' + self.voice]) continue;
        queue.push(nm);
      }
      var limit = Math.min(queue.length, 12);
      for (var w = 0; w < limit; w++) {
        (function (name, delay) {
          setTimeout(function () { self.fetchBlob(name); }, delay);
        })(queue[w], 120 * w);
      }
      return limit;
    }
  };

  // ---------- 状态与持久化 ----------
  var STORE_KEY = 'lucky_picker_v1';
  var state = {
    classes: null,
    students: null,
    classId: null,
    gender: 'all',
    noRepeat: true,
    blocked: [],          // 「班级\u0001姓名」键（兼容旧版纯姓名条目）
    pool: [],
    lastPicked: null,
    lastMulti: [],
    hint: '点击下方按钮开始抽取',
    defaultClassId: null, // 默认班级：设置后启动直接进入，不再询问
    seeded: false,        // 是否已写入过名单（防止清空后示例数据复活）
    animating: false,
    storageOk: true,
    numBox: { key: '', pool: [] }   // 随机编号「不重复」池（对齐 wpf numPool/numPoolKey）
  };

  // 屏蔽项：新数据按「班级+姓名」，旧数据（纯姓名）继续按姓名生效
  var Block = {
    has: function (list, classId, name) {
      var k = Key.of(classId, name);
      for (var i = 0; i < list.length; i++) {
        if (list[i] === k) return true;
        if (list[i].indexOf('\u0001') < 0 && list[i] === name) return true;
      }
      return false;
    },
    add: function (list, classId, name) {
      var k = Key.of(classId, name);
      for (var i = list.length - 1; i >= 0; i--) {
        // 旧的「只按姓名」条目升级为班级+姓名，避免同名误伤其他班
        if (list[i].indexOf('\u0001') < 0 && list[i] === name) list.splice(i, 1);
      }
      if (list.indexOf(k) < 0) list.push(k);
      return list;
    },
    remove: function (list, key) {
      return list.filter(function (x) { return x !== key; });
    },
    name: function (key) {
      var i = key.indexOf('\u0001');
      return i < 0 ? key : key.substring(i + 1);
    }
  };

  function loadStore() {
    state.storageOk = KV.isDurable();
    var raw = KV.get(STORE_KEY);
    if (!raw) return;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { return; }
    if (!o) return;
    state.seeded = o.seeded === true || !!(o.students && o.students.length);
    if (o.students && o.classes) {
      state.students = o.students;
      state.classes = o.classes;
    }
    if (typeof o.gender === 'string' && o.gender) state.gender = o.gender;
    if (typeof o.noRepeat === 'boolean') state.noRepeat = o.noRepeat;
    if (o.blocked && o.blocked.length) state.blocked = o.blocked.slice();
    if (o.defaultClassId) state.defaultClassId = String(o.defaultClassId);
    if (o.source) TTS.source = o.source;
    if (o.voice) TTS.voice = o.voice;
    if (typeof o.online === 'boolean') TTS.online = o.online;
    // 名单记录上的 blocked 标记（与 WPF 的 student.blocked 对齐）并入屏蔽键
    if (state.students) {
      for (var si = 0; si < state.students.length; si++) {
        if (state.students[si] && state.students[si].blocked) {
          state.blocked = Block.add(state.blocked, state.students[si].classId, state.students[si].name);
        }
      }
    }
  }
  function saveStore() {
    return KV.set(STORE_KEY, JSON.stringify({
      seeded: true,
      students: state.students,
      classes: state.classes,
      gender: state.gender,
      noRepeat: state.noRepeat,
      blocked: state.blocked,
      defaultClassId: state.defaultClassId || '',
      source: TTS.source,
      voice: TTS.voice,
      online: TTS.online
    }));
  }
  // 名单变更后统一落盘 + 重渲染（修：改完名单界面不刷新）
  function commitRoster() {
    syncBlockedFlags();
    var ok = saveStore();
    refreshPool();
    updateBadge();
    renderBlocklist();
    renderResult();
    TTS.warmup(warmNames());
    return ok;
  }
  function syncBlockedFlags() {
    if (!state.students) return;
    for (var i = 0; i < state.students.length; i++) {
      var s = state.students[i];
      if (!s) continue;
      if (Block.has(state.blocked, s.classId, s.name)) s.blocked = true;
      else delete s.blocked;
    }
  }

  // ---------- 界面 ----------
  var app = null;
  var overlays = [];

  function showOverlay(html) {
    var o = document.createElement('div');
    o.className = 'overlay';
    o.innerHTML = html;
    document.body.appendChild(o);
    overlays.push(o);
    return o;
  }
  function closeOverlay(o) {
    if (o && o.parentNode) o.parentNode.removeChild(o);
    var idx = overlays.indexOf(o);
    if (idx >= 0) overlays.splice(idx, 1);
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function classIdsSorted() {
    var ids = [];
    var seen = {};
    for (var i = 0; i < state.students.length; i++) {
      var cid = state.students[i].classId;
      if (cid && !seen[cid]) { seen[cid] = true; ids.push(cid); }
    }
    ids.sort(function (a, b) { return (parseInt(a, 10) || 999) - (parseInt(b, 10) || 999); });
    return ids;
  }
  function className(id) {
    return (state.classes && state.classes[id]) || (id + '班');
  }
  function candidates() {
    return state.students.filter(function (s) {
      if (s.classId !== state.classId) return false;
      if (state.gender === 'male' && s.gender !== '男') return false;
      if (state.gender === 'female' && s.gender !== '女') return false;
      if (Block.has(state.blocked, s.classId, s.name)) return false;
      return true;
    });
  }
  function refreshPool() {
    state.pool = candidates();
    if (!state.pool.length) state.hint = '※ 当前无候选人，请调整筛选或屏蔽';
    else state.hint = '√ 条件已更新，剩余池已刷新';
  }

  // 主界面
  function renderMain() {
    var inClient = Host.isClient();
    app.innerHTML =
      '<h1>YBH幸运摇人器</h1>' +
      '<div class="sub">智能抽人 · 不重复模式 · 屏蔽 · 连抽 · 语音播报 · 1.3+27</div>' +
      '<div class="banner">' +
      '  <span class="pill" id="classBadge">● 当前班级：-</span>' +
      '  <span class="row"><button class="btn btn-ghost" id="btnEditor">名单管理</button>' +
      '  <button class="btn btn-ghost" id="btnSettings">语音设置</button>' +
      '  <button class="btn btn-ghost" id="btnHistory">抽选记录</button>' +
      '  <button class="btn btn-ghost" id="btnTheme" type="button">主题</button>' +
      (inClient ? '' : '  <a class="btn btn-blue" id="bannerDl" style="text-decoration:none;" href="https://lr.yibianhui.cn/" data-href="https://lr.yibianhui.cn/" rel="noopener">⬇ 下载客户端</a>') +
      '</span>' +
      '</div>' +
      '<div class="panel">' +
      '  <div class="panel-title">筛选</div>' +
      '  <div class="row">' +
      '    <select id="classSelect"></select>' +
      '    <div class="gender-group">' +
      '      <button class="gender-btn on" data-g="all" type="button">都抽</button>' +
      '      <button class="gender-btn" data-g="male" type="button">男生</button>' +
      '      <button class="gender-btn" data-g="female" type="button">女生</button>' +
      '    </div>' +
      '    <span class="switch-row"><span class="switch on" id="noRepeat"></span>不重复模式</span>' +
      '  </div>' +
      '</div>' +
      '<div class="result-area">' +
      '  <div class="voice-badge" id="voiceBadge">♪ 语音引擎加载中...</div>' +
      '  <div class="picked-name" id="pickedName">——</div>' +
      '  <div class="multi-names" id="multiNames"></div>' +
      '  <div class="hint" id="hint">点击下方按钮开始抽取</div>' +
      '  <button class="btn btn-ghost" id="resetPool" style="margin-top:6px;">重置不重复池</button>' +
      '</div>' +
      '<div class="action-row">' +
      '  <button class="btn btn-primary" id="pickBtn" type="button">抽一人</button>' +
      '  <button class="btn btn-blue" id="multiBtn" type="button">连抽五人</button>' +
      '  <button class="btn btn-ghost" id="numBtn" type="button">随机编号</button>' +
      '</div>' +
      '<div class="blocklist-area">' +
      '  <div class="blocklist-title">屏蔽名单</div>' +
      '  <div class="block-control"><input type="text" id="blockInput" placeholder="输入本班学生姓名"><button class="btn btn-primary" id="addBlockBtn" type="button">屏蔽此人</button></div>' +
      '  <div id="blockList"></div>' +
      '  <div class="note">' + (state.storageOk
        ? '名单可在「名单管理」中编辑、导入 Excel/CSV；数据保存在本机浏览器。'
        : '⚠ 本浏览器禁用本地存储，名单与记录只保留在当前页面，刷新即丢失。') + '</div>' +
      '</div>';

    // 班级下拉
    var sel = document.getElementById('classSelect');
    var ids = classIdsSorted();
    sel.innerHTML = '';
    for (var i = 0; i < ids.length; i++) {
      var op = document.createElement('option');
      op.value = ids[i];
      op.textContent = className(ids[i]);
      if (ids[i] === state.classId) op.selected = true;
      sel.appendChild(op);
    }
    sel.addEventListener('change', function () {
      state.classId = sel.value;
      refreshPool();
      updateBadge();
      renderBlocklist();
      renderResult();
      TTS.warmup(warmNames());
    });

    // 性别（按当前状态回显，避免重渲染后丢选择）
    var gbs = app.querySelectorAll('.gender-btn');
    for (var gi = 0; gi < gbs.length; gi++) {
      if (gbs[gi].getAttribute('data-g') === state.gender) gbs[gi].classList.add('on');
      else gbs[gi].classList.remove('on');
      gbs[gi].addEventListener('click', function () {
        state.gender = this.getAttribute('data-g');
        for (var k = 0; k < gbs.length; k++) gbs[k].classList.toggle('on', gbs[k] === this);
        refreshPool();
        renderResult();
        saveStore();
      });
    }

    // 不重复开关
    var sw = document.getElementById('noRepeat');
    sw.classList.toggle('on', state.noRepeat);
    sw.addEventListener('click', function () {
      state.noRepeat = !state.noRepeat;
      sw.classList.toggle('on', state.noRepeat);
      refreshPool();
      renderResult();
      saveStore();
    });

    document.getElementById('pickBtn').addEventListener('click', pickOne);
    document.getElementById('multiBtn').addEventListener('click', function () { pickMultiple(5); });
    document.getElementById('numBtn').addEventListener('click', showNumberModal);
    document.getElementById('resetPool').addEventListener('click', function () {
      if (confirm('确定要重置不重复池吗？')) {
        refreshPool();
        state.hint = '√ 不重复池已重置，可以开始抽取';
        renderResult();
      }
    });
    document.getElementById('blockInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') addBlock();
    });
    document.getElementById('addBlockBtn').addEventListener('click', addBlock);
    document.getElementById('btnEditor').addEventListener('click', function () { openEditor(); });
    document.getElementById('btnSettings').addEventListener('click', function () { openEditor('settings'); });
    document.getElementById('btnHistory').addEventListener('click', function () { openHistoryWindow('history'); });
    document.getElementById('btnTheme').addEventListener('click', function () { showThemeMenu(); });
    var bd = document.getElementById('bannerDl');
    if (bd) bd.addEventListener('click', function (e) {
      if (e.preventDefault) e.preventDefault();
      Host.openExternal(this.getAttribute('data-href'));
    });

    updateBadge();
    renderBlocklist();
    renderResult();
  }

  function updateBadge() {
    var b = document.getElementById('classBadge');
    if (b) b.textContent = '● 当前班级：' + className(state.classId);
  }

  function renderResult() {
    var pn = document.getElementById('pickedName');
    var mn = document.getElementById('multiNames');
    var ht = document.getElementById('hint');
    if (!pn) return;
    if (state.lastMulti && state.lastMulti.length) {
      pn.textContent = '';
      mn.innerHTML = '';
      for (var i = 0; i < state.lastMulti.length; i++) {
        var c = document.createElement('span');
        c.className = 'chip';
        c.textContent = state.lastMulti[i].name;
        mn.appendChild(c);
      }
    } else {
      pn.textContent = state.lastPicked || '——';
      mn.innerHTML = '';
    }
    ht.textContent = state.hint;
  }

  function blockParts(key) {
    var i = key.indexOf('\u0001');
    return i < 0 ? { classId: '', name: key } : { classId: key.substring(0, i), name: key.substring(i + 1) };
  }
  function renderBlocklist() {
    var box = document.getElementById('blockList');
    if (!box) return;
    box.innerHTML = '';
    if (!state.blocked.length) {
      box.innerHTML = '<span class="muted">暂无屏蔽，可输入本班姓名添加</span>';
      return;
    }
    for (var i = 0; i < state.blocked.length; i++) {
      (function (key) {
        var p = blockParts(key);
        var t = document.createElement('span');
        t.className = 'tag';
        t.textContent = p.name + (p.classId ? '（' + className(p.classId) + '）' : '');
        var b = document.createElement('button');
        b.textContent = '×';
        b.addEventListener('click', function () {
          state.blocked = Block.remove(state.blocked, key);
          syncBlockedFlags();
          saveStore();
          renderBlocklist();
          refreshPool();
          renderResult();
        });
        t.appendChild(b);
        box.appendChild(t);
      })(state.blocked[i]);
    }
  }

  function addBlock() {
    var inp = document.getElementById('blockInput');
    var name = (inp.value || '').trim();
    if (!name) return;
    // 按「班级+姓名」屏蔽：优先命中当前班级，避免同名误伤其他班
    var same = [];
    for (var i = 0; i < state.students.length; i++) {
      if (state.students[i].name === name) same.push(state.students[i]);
    }
    if (!same.length) {
      state.hint = '※ 未找到该学生，请确认姓名';
      renderResult();
      return;
    }
    var target = null;
    for (var j = 0; j < same.length; j++) if (same[j].classId === state.classId) { target = same[j]; break; }
    if (!target) target = same[0];
    state.blocked = Block.add(state.blocked, target.classId, name);
    syncBlockedFlags();
    saveStore();
    inp.value = '';
    renderBlocklist();
    refreshPool();
    state.hint = '√ 已屏蔽 ' + name + '（' + className(target.classId) + '）';
    renderResult();
  }

  // ---------- 抽取与动画 ----------
  var animTimer = null;
  function setPickEnabled(on) {
    var p = document.getElementById('pickBtn');
    var m = document.getElementById('multiBtn');
    var nb = document.getElementById('numBtn');
    if (p) p.disabled = !on;
    if (m) m.disabled = !on;
    // 动画期间一起禁用：否则随机编号会先落定，再被动画回调覆写结果区
    if (nb) nb.disabled = !on;
  }
  function stopAnim() {
    if (animTimer) { clearInterval(animTimer); animTimer = null; }
    state.animating = false;
    setPickEnabled(true);
  }
  function animate(finals) {
    // 进入前先清掉上一轮定时器：连点时旧 interval 会与新的一起改写结果区，导致重复播报与结果错乱
    if (animTimer) { clearInterval(animTimer); animTimer = null; }
    state.animating = true;
    setPickEnabled(false);
    var cands = candidates();
    var ticks = 0, total = 14;
    var pn = document.getElementById('pickedName');
    var mn = document.getElementById('multiNames');
    animTimer = setInterval(function () {
      ticks++;
      if (cands.length && pn) {
        var rnd = cands[Math.floor(Math.random() * cands.length)].name;
        pn.textContent = rnd;
        if (mn) mn.innerHTML = '';
      }
      if (ticks >= total) {
        clearInterval(animTimer);
        animTimer = null;
        state.animating = false;
        setPickEnabled(true);
        if (finals && finals.length > 1) {
          state.lastMulti = finals;
          state.lastPicked = null;
        } else {
          state.lastPicked = finals[0] ? finals[0].name : null;
          state.lastMulti = [];
        }
        recordDraw(finals || []);
        renderResult();
        speakDraw(finals || []);
        flashBall(finals.map(function (s) { return s.name; }).join('、'));
      }
    }, 55);
  }
  // 抽选记录 + 每人次数统计：一次抽取写一条记录，连抽五人在统计里每人计 1 次
  function recordDraw(finals) {
    if (!finals.length) return;
    var names = [];
    for (var i = 0; i < finals.length; i++) names.push(finals[i].name);
    var e = History.entry(state.classId, names, finals.length > 1);
    History.add(e);
    Stats.addEntry(e);
  }
  // 播报用「读音」而不是原名；连抽时逐人播放（并行取音频）
  function speakDraw(finals) {
    var texts = [];
    for (var i = 0; i < finals.length; i++) texts.push(Reading.spoken(finals[i]));
    if (!texts.length) return;
    TTS.speakSequence(texts);
  }
  function pickOne() {
    if (state.animating) return;
    var cands = candidates();
    if (state.noRepeat && !state.pool.length && cands.length) {
      if (!confirm('当前不重复池已空，是否重置并继续抽取？')) return;
      refreshPool();
    }
    var source = state.noRepeat ? state.pool : cands;
    if (!source.length) { state.hint = '※ 无候选人，无法抽取'; renderResult(); return; }
    var picked = Core.pickOne(source);
    // 按「班级+姓名」从池里移除：同名不同班的人不能被误删
    if (state.noRepeat) {
      state.pool = state.pool.filter(function (s) { return !(s.name === picked.name && s.classId === picked.classId); });
    }
    if (state.noRepeat && !state.pool.length) state.hint = '★ 抽中 ' + picked.name + '！剩余池已空，下次将提示重置。';
    else state.hint = '★ 抽中 ' + picked.name + '（' + className(state.classId) + '）';
    animate([picked]);
  }
  function pickMultiple(n) {
    if (state.animating) return;
    var cands = candidates();
    if (state.noRepeat && !state.pool.length && cands.length) {
      if (!confirm('当前不重复池已空，是否重置并继续连抽？')) return;
      refreshPool();
    }
    var source = state.noRepeat ? state.pool : cands;
    if (!source.length) { state.hint = '※ 无候选人，无法连抽'; renderResult(); return; }
    var chosen = Core.pickMany(source, n);
    if (state.noRepeat) {
      var keys = {};
      for (var i = 0; i < chosen.length; i++) keys[Key.of(chosen[i].classId, chosen[i].name)] = true;
      state.pool = state.pool.filter(function (s) { return !keys[Key.of(s.classId, s.name)]; });
    }
    state.hint = state.noRepeat && !state.pool.length ? '连抽完成，池已空，下次将提示重置' : '★ 连抽 ' + chosen.length + ' 人完成';
    animate(chosen);
  }

  // ---------- 随机编号（对齐 wpf/MainWindow.OnRandomNumber / DrawNumber / ShowNumberResult） ----------
  // 语义核对结论：闭区间 lo~hi（默认 1~50）、lo>hi 自动交换、非数字拒绝、默认「不重复」勾选、
  // 结果直接落定（无抽取动画）、播报编号、悬浮球显示编号、写一条 names 为空的记录，
  // 而 wpf/DrawStatisticsStore.Add 对 names 为空的条目直接 return true → 不计入次数统计。
  function showNumberModal() {
    if (state.animating) return;
    var o = showOverlay(
      '<div class="modal">' +
      '<h2>随机编号</h2>' +
      '<div class="m-sub">在指定范围内随机生成一个编号（没有名单时也能抽学号）</div>' +
      '<div class="setting-line"><span>编号范围</span>' +
      '  <input type="text" id="numLo" value="1" style="max-width:88px;flex:none">' +
      '  <span>~</span>' +
      '  <input type="text" id="numHi" value="50" style="max-width:88px;flex:none">' +
      '</div>' +
      '<div class="setting-line"><label><input type="checkbox" id="numNoRepeat" checked> 不重复（抽过的编号不再出现）</label></div>' +
      '<div class="modal-footer">' +
      '  <button class="btn btn-ghost" id="numCancel" type="button">取消</button>' +
      '  <button class="btn btn-primary" id="numGo" type="button">生成</button>' +
      '</div>' +
      '</div>');
    function gen() {
      var loEl = o.querySelector('#numLo'), hiEl = o.querySelector('#numHi'), cb = o.querySelector('#numNoRepeat');
      var lo = parseInt(String((loEl && loEl.value) || '').trim(), 10);
      var hi = parseInt(String((hiEl && hiEl.value) || '').trim(), 10);
      if (isNaN(lo) || isNaN(hi)) { alert('请输入有效的数字范围。'); return; }
      if (lo > hi) { var t = lo; lo = hi; hi = t; }
      var n = Core.drawNumber(state.numBox, lo, hi, cb ? !!cb.checked : true);
      if (isNaN(n) || n < 0) { alert('该范围内编号已抽完，请调整范围或关闭「不重复」。'); return; }
      closeOverlay(o);
      showNumberResult(n, lo, hi);
    }
    var goBtn = o.querySelector('#numGo');
    if (goBtn) goBtn.addEventListener('click', gen);
    var cancelBtn = o.querySelector('#numCancel');
    if (cancelBtn) cancelBtn.addEventListener('click', function () { closeOverlay(o); });
    return o;
  }
  function showNumberResult(n, lo, hi) {
    // 编号占「抽中一人」的显示位，连抽 chips 必须清空，否则下一屏同时挂着上轮五人
    state.lastPicked = String(n);
    state.lastMulti = [];
    state.hint = '√ 已生成编号：' + n + '（范围 ' + lo + ' ~ ' + hi + '）';
    renderResult();
    TTS.speakSequence([String(n)]);
    flashBall(String(n));
    recordNumber(n, lo, hi);
  }
  function recordNumber(n, lo, hi) {
    var e = {
      time: History.now(),
      text: '编号：' + n + '（范围 ' + lo + '~' + hi + '）',
      classId: String(state.classId || ''),
      names: []
    };
    History.add(e);
    Stats.addEntry(e);   // names 为空 → 只写记录，不累计人次
  }

  // 预热名单：按「读音」文本预热，连抽播报时才能直接命中缓存
  function warmNames() {
    var out = [];
    for (var i = 0; i < state.students.length; i++) {
      if (state.students[i].classId === state.classId) out.push(Reading.spoken(state.students[i]));
    }
    return out;
  }

  // ---------- 班级选择 ----------
  function showClassModal() {
    var ids = classIdsSorted();
    var grid = '';
    for (var i = 0; i < ids.length; i++) {
      (function (id) {
        grid += '<button class="btn" type="button" data-class="' + esc(id) + '">' + esc(id) + '班<small>' + esc(className(id)) + '</small></button>';
      })(ids[i]);
    }
    var o = showOverlay(
      '<div class="modal">' +
      '<h2>选择班级</h2>' +
      '<div class="m-sub">请点击要抽取的班级，进入摇人器（之后可随时用顶部下拉切换）</div>' +
      '<div class="class-grid">' + grid + '</div>' +
      '<div class="setting-line"><label><input type="checkbox" id="setDefCls"> 设为默认班级（下次打开直接进入，不再询问）</label></div>' +
      '</div>');
    var btns = o.querySelectorAll('.class-grid .btn');
    for (var k = 0; k < btns.length; k++) {
      btns[k].addEventListener('click', function () {
        var cid = this.getAttribute('data-class');
        var cb = o.querySelector('#setDefCls');
        if (cb && cb.checked) state.defaultClassId = cid;
        closeOverlay(o);
        applyClassChoice(cid);
      });
    }
    return o;
  }
  // 对齐 wpf/MainWindow.ApplyClassChoice：选班即进入，默认班级单独持久化
  function applyClassChoice(cid) {
    state.classId = cid;
    saveStore();
    initMain();
  }

  function initMain() {
    if (!state.classId) return;
    // 恢复主卡片显示（班级选择阶段为避免空白卡片露边会临时隐藏）
    if (app) app.style.display = '';
    renderMain();
    refreshPool();
    updateBadge();
    TTS.warmup(warmNames());
  }

  // ---------- 配色主题 ----------
  function showThemeMenu() {
    var rows = '';
    for (var i = 0; i < Theme.ids.length; i++) {
      var id = Theme.ids[i];
      var p = Theme.palettes[id], m = Theme.meta[id];
      rows += '<button class="btn theme-item' + (Theme.current === id ? ' on' : '') + '" type="button" data-theme-id="' + id + '">' +
        '<span class="sw" style="background:' + p.accent + '"></span>' +
        '<span class="sw" style="background:' + p.canvas + '"></span>' +
        '<span class="sw" style="background:' + p.chipBg + '"></span>' +
        '<b>' + esc(m.name) + '</b><small>' + esc(m.desc) + '</small></button>';
    }
    var o = showOverlay('<div class="modal"><h2>配色主题</h2>' +
      '<div class="m-sub">与桌面客户端同一套配色，切换后立即生效并保存在本机</div>' +
      '<div class="theme-grid">' + rows + '</div>' +
      '<div class="modal-footer"><button class="btn btn-ghost" id="closeTheme" type="button">关闭</button></div></div>');
    var btns = o.querySelectorAll('.theme-item');
    for (var k = 0; k < btns.length; k++) {
      btns[k].addEventListener('click', function () {
        Theme.apply(this.getAttribute('data-theme-id'), true);
        for (var j = 0; j < btns.length; j++) btns[j].classList.toggle('on', btns[j] === this);
      });
    }
    o.querySelector('#closeTheme').addEventListener('click', function () { closeOverlay(o); });
    return o;
  }

  function copyToClipboard(text, body) {
    var ok = false;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch (e) { ok = false; }
    try {
      if (!ok && typeof document !== 'undefined' && document.createElement) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = !!(document.execCommand && document.execCommand('copy'));
        document.body.removeChild(ta);
      }
    } catch (e2) {}
    if (body) showHistNote(body, ok ? '✓ 已复制到剪贴板' : '⚠ 当前浏览器不允许复制，请用「导出 CSV」');
    return ok;
  }
  function showHistNote(body, text) {
    if (!body) return;
    var old = body.querySelector('.ed-note');
    if (old) old.parentNode.removeChild(old);
    var d = document.createElement('div');
    d.className = 'ed-note';
    d.textContent = text;
    body.insertBefore(d, body.firstChild);
  }

  // ---------- 抽选记录 / 次数统计 ----------
  function openHistoryWindow(initialTab) {
    History.load();
    Stats.load();
    var tab = initialTab === 'stats' ? 'stats' : 'history';
    var o = showOverlay(
      '<div class="modal hist-modal">' +
      '<h2>抽选记录</h2>' +
      '<div class="tabs">' +
      '  <button class="tab on" data-htab="history" type="button">抽选记录</button>' +
      '  <button class="tab" data-htab="stats" type="button">次数统计</button>' +
      '</div>' +
      '<div id="hBody"></div>' +
      '<div class="modal-footer"><button class="btn btn-ghost" id="hClose" type="button">关闭</button></div>' +
      '</div>');
    var body = o.querySelector('#hBody');
    var tabs = o.querySelectorAll('.tab');
    var stFilter = '';
    function renderH() {
      if (tab === 'stats') renderStatsTab(body, stFilter);
      else renderHistoryTab(body);
    }
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () {
        tab = this.getAttribute('data-htab');
        for (var k = 0; k < tabs.length; k++) tabs[k].classList.toggle('on', tabs[k] === this);
        renderH();
      });
    }
    o.querySelector('#hClose').addEventListener('click', function () { closeOverlay(o); });
    renderH();
    return o;
  }

  function renderHistoryTab(body) {
    var items = History.load();
    var sum = History.summary();
    var trs = '';
    for (var i = 0; i < items.length; i++) {
      var e = items[i];
      trs += '<tr><td>' + esc(e.time) + '</td><td>' + esc(e.classId ? className(e.classId) : '未分班') +
        '</td><td>' + ((e.names || []).length) + '</td><td>' + esc(e.text || '（随机编号）') + '</td></tr>';
    }
    body.innerHTML =
      '<div class="muted">保留最近 ' + History.MAX + ' 条 · 当前 ' + sum.records + ' 条记录 · 累计 ' + sum.draws +
      ' 人次 · 去重 ' + sum.people + ' 人</div>' +
      '<div class="preview-wrap hist-wrap"><table class="grid"><thead><tr>' +
      '<th>时间</th><th>班级</th><th>人数</th><th>内容</th></tr></thead><tbody>' +
      (trs || '<tr><td colspan="4" class="muted">暂无抽选记录</td></tr>') + '</tbody></table></div>' +
      '<div class="row hist-actions">' +
      '<button class="btn btn-ghost" id="hCsv" type="button">导出 CSV</button>' +
      '<button class="btn btn-ghost" id="hCopy" type="button">复制全部</button>' +
      '<button class="btn btn-ghost" id="hClear" type="button">清空记录</button>' +
      '</div>' +
      '<div class="muted">清空抽选记录不影响「次数统计」。</div>';
    body.querySelector('#hCsv').addEventListener('click', function () {
      var fname = 'luckypicker-history-' + History.now().substring(0, 10) + '.csv';
      var ok = Host.saveFile(fname, History.toCsv(className), 'text/csv;charset=utf-8');
      showHistNote(body, ok ? '✓ 已导出 ' + fname : '⚠ 导出失败：当前环境不支持文件保存');
    });
    body.querySelector('#hCopy').addEventListener('click', function () {
      copyToClipboard(History.copyText(), body);
    });
    body.querySelector('#hClear').addEventListener('click', function () {
      if (!confirm('确定清空全部抽选记录？\n「次数统计」会保留。')) return;
      History.clear();
      renderHistoryTab(body);
      showHistNote(body, '✓ 已清空抽选记录（次数统计保留）');
    });
  }

  function renderStatsTab(body, filter) {
    var ids = Stats.filterIds(classIdsSorted());
    var opts = '<option value="">全部班级</option>';
    for (var i = 0; i < ids.length; i++) {
      opts += '<option value="' + esc(ids[i]) + '"' + (filter === ids[i] ? ' selected' : '') + '>' +
        esc(className(ids[i])) + '</option>';
    }
    var rows = Stats.rows(state.students, filter, className);
    var trs = '';
    for (var r = 0; r < rows.length; r++) {
      trs += '<tr><td>' + esc(rows[r].name) + '</td><td>' + esc(rows[r].className) + '</td><td>' +
        rows[r].count + '</td><td>' + esc(rows[r].lastTime) + '</td></tr>';
    }
    body.innerHTML =
      '<div class="muted">按「班级 + 姓名」累计；连抽时每人计 1 次；随机编号不计入。名单全员（含 0 次）与已移出的历史人员都会显示。</div>' +
      '<div class="row setting-line"><label>班级筛选：</label><select id="stFilter">' + opts + '</select>' +
      '<span class="muted">' + esc(Stats.info(rows)) + '</span></div>' +
      '<div class="preview-wrap hist-wrap"><table class="grid"><thead><tr>' +
      '<th>姓名</th><th>班级</th><th>抽取次数</th><th>最近抽取</th></tr></thead><tbody>' +
      (trs || '<tr><td colspan="4" class="muted">暂无可统计人员</td></tr>') + '</tbody></table></div>' +
      '<div class="row hist-actions">' +
      '<button class="btn btn-ghost" id="stCsv" type="button">导出 CSV</button>' +
      '<button class="btn btn-ghost" id="stReset" type="button">重置统计</button>' +
      '</div>' +
      '<div class="muted">统计独立保存，不受「最近 500 条」记录上限影响。</div>';
    body.querySelector('#stFilter').addEventListener('change', function () {
      var v = this.value;
      renderStatsTab(body, v);
      var sel = body.querySelector('#stFilter');
      if (sel) sel.value = v;
    });
    body.querySelector('#stCsv').addEventListener('click', function () {
      var fname = 'luckypicker-stats-' + History.now().substring(0, 10) + '.csv';
      var ok = Host.saveFile(fname, Stats.toCsv(rows), 'text/csv;charset=utf-8');
      showHistNote(body, ok ? '✓ 已导出 ' + fname : '⚠ 导出失败：当前环境不支持文件保存');
    });
    body.querySelector('#stReset').addEventListener('click', function () {
      if (!confirm('重置后每个人的抽取次数都会归零。\n抽选记录不会删除，重置后无法恢复。\n\n确定重置次数统计？')) return;
      if (!confirm('二次确认：真的要把 ' + rows.length + ' 人的抽取次数清零吗？')) return;
      Stats.clear();
      renderStatsTab(body, '');
      showHistNote(body, '✓ 次数统计已重置（抽选记录保留）');
    });
  }

  // ---------- 名单管理 ----------
  function openEditor(initialTab) {
    var tab = initialTab || 'students';
    var o = showOverlay(
      '<div class="modal" style="max-width:640px;">' +
      '<h2>名单管理</h2>' +
      '<div class="tabs">' +
      '  <button class="tab on" data-tab="students" type="button">学生名单</button>' +
      '  <button class="tab" data-tab="classes" type="button">班级名称</button>' +
      '  <button class="tab" data-tab="settings" type="button">语音设置</button>' +
      '</div>' +
      '<div id="tabBody"></div>' +
      '<div class="modal-footer">' +
      '  <button class="btn btn-primary" id="saveBtn" type="button">保存</button>' +
      '  <button class="btn btn-ghost" id="closeBtn" type="button">关闭</button>' +
      '</div>' +
      '</div>');
    var tabs = o.querySelectorAll('.tab');
    var body = o.querySelector('#tabBody');
    function renderTab() {
      if (tab === 'students') renderStudentsTab(body, o);
      else if (tab === 'classes') renderClassesTab(body, o);
      else renderSettingsTab(body, o);
    }
    // 供导入流程调用：导入后重绘当前 tab，保证「保存」能读到最新表格
    refreshEditorTab = renderTab;
    refreshEditorBody = body;
    function clearEditorRefs() {
      refreshEditorTab = null;
      refreshEditorBody = null;
    }
    for (var i = 0; i < tabs.length; i++) {
      tabs[i].addEventListener('click', function () {
        tab = this.getAttribute('data-tab');
        for (var k = 0; k < tabs.length; k++) tabs[k].classList.toggle('on', tabs[k] === this);
        renderTab();
      });
    }
    o.querySelector('#closeBtn').addEventListener('click', function () { clearEditorRefs(); closeOverlay(o); });
    o.querySelector('#saveBtn').addEventListener('click', function () {
      // 先取快照：若当前标签页没有可读取的表格（如刚导入后 UI 被替换），
      // 保存函数会直接返回，绝不能把名单清空。
      if (tab === 'students') saveStudentsTab(body);
      else if (tab === 'classes') saveClassesTab(body);
      var ok = commitRoster();
      renderTab();
      showEditorNote(ok ? '已保存并写入本机浏览器 √（建议定期点「导出」备份名单）'
        : '⚠ 仅在当前页面生效：本浏览器禁用了本地存储，刷新后会丢失');
    });
    renderTab();
  }

  function studentsTableHtml() {
    var h = '<div class="row" style="margin-bottom:10px;">' +
      '<button class="btn btn-ghost" id="addRow" type="button">＋ 添加学生</button>' +
      '<button class="btn btn-ghost" id="delRow" type="button">－ 删除选中</button>' +
      '<button class="btn btn-ghost" id="impBtn" type="button">导入</button>' +
      '<button class="btn btn-ghost" id="tplBtn" type="button">导入模板</button>' +
      '<button class="btn btn-ghost" id="expBtn" type="button">导出备份</button>' +
      '</div>' +
      '<div class="preview-wrap" style="max-height:300px;">' +
      '<table class="grid" id="stuGrid"><thead><tr><th style="width:24px;"></th><th>姓名</th>' +
      '<th style="width:66px;">班级</th><th style="width:66px;">性别</th><th style="width:120px;">读音</th></tr></thead>' +
      '<tbody id="stuBody"></tbody></table>' +
      '</div>' +
      '<div class="muted">可导入 .xlsx / .csv / JSON 备份（旧版 .xls 请先另存为 .xlsx）；' +
      '名单保存在<b>本浏览器</b>，换设备或清理浏览器数据会丢失，建议定期点「导出备份」。</div>';
    return h;
  }
  function readingCellHtml(s, i) {
    var rd = Reading.valid(s.name, s.reading);
    var slots = Reading.slots(s.name);
    var label = rd ? esc(rd) : '<span class="muted">按原名</span>';
    var btn = slots.length
      ? '<button class="btn btn-mini" type="button" data-read="' + i + '">' + (rd ? '改' : '设读音') + '</button>'
      : '';
    return '<td><span class="rd-text">' + label + '</span>' + btn + '</td>';
  }
  function renderStudentsTab(body, o) {
    body.innerHTML = studentsTableHtml();
    var tb = body.querySelector('#stuBody');
    function fill() {
      tb.innerHTML = '';
      for (var i = 0; i < state.students.length; i++) {
        var s = state.students[i];
        var tr = document.createElement('tr');
        tr.setAttribute('data-i', String(i));
        tr.innerHTML = '<td><input type="checkbox" class="sel"></td>' +
          '<td><input type="text" class="f-name" value="' + esc(s.name) + '"></td>' +
          '<td><input type="text" class="f-cls" value="' + esc(s.classId) + '"></td>' +
          '<td><select class="f-gender"><option value="男"' + (s.gender === '男' ? ' selected' : '') + '>男</option><option value="女"' + (s.gender === '女' ? ' selected' : '') + '>女</option><option value=""' + (s.gender ? '' : ' selected') + '>未知</option></select></td>' +
          readingCellHtml(s, i);
        tb.appendChild(tr);
      }
      var rbs = tb.querySelectorAll('[data-read]');
      for (var b = 0; b < rbs.length; b++) {
        rbs[b].addEventListener('click', function () {
          var idx = parseInt(this.getAttribute('data-read'), 10);
          openReadingDialog(state.students[idx], function () { fill(); });
        });
      }
    }
    fill();
    body.querySelector('#addRow').addEventListener('click', function () {
      state.students.push({ name: '', classId: state.classId || '1', gender: '' });
      fill();
    });
    body.querySelector('#delRow').addEventListener('click', function () {
      var sels = tb.querySelectorAll('.sel');
      var keep = [];
      for (var i = 0; i < state.students.length; i++) {
        if (sels[i] && sels[i].checked) continue;
        keep.push(state.students[i]);
      }
      state.students = keep;
      fill();
    });
    body.querySelector('#impBtn').addEventListener('click', function () { openImport(body, o); });
    body.querySelector('#tplBtn').addEventListener('click', function () {
      var ok = Host.saveFile(Import.templateName(), Import.templateCsv(), 'text/csv;charset=utf-8');
      showEditorNote(ok ? '✓ 导入模板已下载（含「读音」列）' : '⚠ 当前环境不支持下载模板');
    });
    body.querySelector('#expBtn').addEventListener('click', function () {
      var ok = Host.saveFile('students.json',
        JSON.stringify({ classes: state.classes, students: state.students }, null, 2), 'application/json;charset=utf-8');
      showEditorNote(ok ? '✓ 已导出备份 students.json' : '⚠ 导出失败：当前环境不支持文件保存');
    });
  }
  // 「设置读音」：候选取自 reading-data.js 的多音字表（由 wpf/NameReading.cs 生成）
  function openReadingDialog(stu, onDone) {
    if (!stu) return;
    var slots = Reading.slots(stu.name);
    if (!slots.length) { alert('该姓名没有多音字，无需设置读音'); return; }
    var current = Reading.valid(stu.name, stu.reading);
    var curPicks = {};
    if (current) {
      var curChars = Reading.chars(current), nameChars = Reading.chars(stu.name);
      for (var ci = 0; ci < nameChars.length; ci++) {
        if (curChars[ci] && curChars[ci] !== nameChars[ci]) curPicks[ci] = curChars[ci];
      }
    }
    var rows = '';
    for (var i = 0; i < slots.length; i++) {
      var sl = slots[i];
      var opts = '<option value="">（按原名 ' + esc(sl.ch) + '）</option>';
      for (var k = 0; k < sl.options.length; k++) {
        var op = sl.options[k];
        var sel = curPicks[sl.index] === op.x ? ' selected' : '';
        opts += '<option value="' + esc(op.x) + '"' + sel + '>' + esc(op.x) + ' · ' + esc(op.p) + '（' + esc(op.h) + '）</option>';
      }
      rows += '<div class="setting-line"><label>第 ' + (sl.index + 1) + ' 字「' + esc(sl.ch) + '」：</label>' +
        '<select data-slot="' + sl.index + '">' + opts + '</select></div>';
    }
    var o = showOverlay(
      '<div class="modal"><h2>设置读音 · ' + esc(stu.name) + '</h2>' +
      '<div class="m-sub">只为多音字选择同音替身字，其余字保持原样；留空即按原名朗读。</div>' +
      rows +
      '<div class="rd-preview" id="rdPrev"></div>' +
      '<div class="modal-footer">' +
      '<button class="btn btn-ghost" id="rdClear" type="button">清除读音</button>' +
      '<button class="btn btn-primary" id="rdOk" type="button">保存</button>' +
      '<button class="btn btn-ghost" id="rdCancel" type="button">取消</button>' +
      '</div></div>');
    var sels = o.querySelectorAll('[data-slot]');
    function preview() {
      var picks = {};
      for (var m = 0; m < sels.length; m++) {
        if (sels[m].value) picks[sels[m].getAttribute('data-slot')] = sels[m].value;
      }
      var text = Reading.compose(stu.name, picks);
      o.querySelector('#rdPrev').textContent = '朗读预览：' + text;
      return { picks: picks, text: text };
    }
    for (var s2 = 0; s2 < sels.length; s2++) sels[s2].addEventListener('change', preview);
    preview();
    o.querySelector('#rdCancel').addEventListener('click', function () { closeOverlay(o); });
    o.querySelector('#rdClear').addEventListener('click', function () {
      stu.reading = '';
      delete stu.reading;
      saveStore();
      closeOverlay(o);
      if (onDone) onDone();
    });
    o.querySelector('#rdOk').addEventListener('click', function () {
      var p = preview();
      // 与姓名长度不一致的一律丢弃（防止导入串列导致读错人）
      stu.reading = Reading.valid(stu.name, p.text) || '';
      if (!stu.reading) delete stu.reading;
      saveStore();
      closeOverlay(o);
      if (onDone) onDone();
    });
    return o;
  }
  function saveStudentsTab(body) {
    // 安全保护：当前 UI 不是学生表格（如刚导入后表格尚未重绘）时直接返回，
    // 绝不能用空列表覆盖已有名单。
    if (!body.querySelector('#stuGrid')) return;
    var rows = body.querySelectorAll('#stuBody tr');
    var out = [];
    var seen = {};
    var dup = 0;
    for (var i = 0; i < rows.length; i++) {
      var tr = rows[i];
      var orig = null;
      var di = parseInt(tr.getAttribute('data-i'), 10);
      if (!isNaN(di) && state.students && state.students[di]) orig = state.students[di];
      var name = (tr.querySelector('.f-name').value || '').trim();
      var cls = (tr.querySelector('.f-cls').value || '').trim();
      var gen = (tr.querySelector('.f-gender').value || '').trim();
      if (!name && !cls && !gen) continue;
      if (!name) { alert('第 ' + (i + 1) + ' 行：姓名不能为空'); return; }
      if (!cls) { alert('第 ' + (i + 1) + ' 行（' + name + '）：班级不能为空'); return; }
      var cid = Core.normalizeClass(cls);
      var key = Key.of(cid, name);
      if (seen[key]) { dup++; continue; }
      seen[key] = true;
      var rec = { name: name, classId: cid, gender: Core.normalizeGender(gen) };
      // 读音随原记录带过来；姓名被改过导致长度不一致时自动失效（回退按原名朗读）
      var rd = Reading.valid(name, orig ? orig.reading : '');
      if (rd) rec.reading = rd;
      if (orig && orig.blocked) rec.blocked = true;
      out.push(rec);
    }
    state.students = out;
    // 班级名称自动补齐
    var ids = {};
    for (var k = 0; k < out.length; k++) ids[out[k].classId] = true;
    for (var cid2 in ids) if (!state.classes[cid2]) state.classes[cid2] = cid2 + '班';
    // 当前班级被删掉时切到仍存在的首个班级
    if (!ids[state.classId]) {
      var next = classIdsSorted();
      if (next.length) state.classId = next[0];
      if (state.defaultClassId && !ids[state.defaultClassId]) state.defaultClassId = null;
    }
    if (dup) state.hint = '⚠ 已合并 ' + dup + ' 行同名同班重复项';
  }
  function renderClassesTab(body, o) {
    var h = '<div class="preview-wrap" style="max-height:260px;">' +
      '<table class="grid"><thead><tr><th>班级号</th><th>显示名称</th></tr></thead><tbody id="clsBody"></tbody></table>' +
      '</div><div class="muted">班级号与显示名称对应关系（如 19 → 示例十九班）。</div>';
    body.innerHTML = h;
    var tb = body.querySelector('#clsBody');
    var ids = classIdsSorted();
    for (var i = 0; i < ids.length; i++) {
      var tr = document.createElement('tr');
      tr.innerHTML = '<td><input type="text" class="f-id" value="' + esc(ids[i]) + '"></td>' +
        '<td><input type="text" class="f-disp" value="' + esc(state.classes[ids[i]] || (ids[i] + '班')) + '"></td>';
      tb.appendChild(tr);
    }
  }
  function saveClassesTab(body) {
    var rows = body.querySelectorAll('#clsBody tr');
    // 同上保护：没有班级表格时不覆盖
    if (!rows) return;
    var cls = {};
    for (var i = 0; i < rows.length; i++) {
      var id = (rows[i].querySelector('.f-id').value || '').trim();
      var disp = (rows[i].querySelector('.f-disp').value || '').trim();
      if (id) cls[id] = disp || (id + '班');
    }
    state.classes = cls;
  }

  // ---------- 语音与常规设置 ----------
  function buildDefaultClassHtml() {
    var ids = classIdsSorted();
    var opts = '<option value="">不设置（每次打开询问）</option>';
    for (var i = 0; i < ids.length; i++) {
      opts += '<option value="' + esc(ids[i]) + '"' + (state.defaultClassId === ids[i] ? ' selected' : '') + '>' +
        esc(className(ids[i])) + '</option>';
    }
    return '<div class="panel-title" style="margin-top:14px;">常规</div>' +
      '<div class="setting-line"><span>默认班级：</span><select id="defClassSel">' + opts + '</select>' +
      '<span class="muted">设置后打开直接进入该班，选「不设置」即清除并恢复询问</span></div>' +
      '<div class="setting-line"><span>配色主题：</span><select id="themeSel">' +
      '<option value="sage"' + (Theme.current === 'sage' ? ' selected' : '') + '>鼠尾草绿</option>' +
      '<option value="mist"' + (Theme.current === 'mist' ? ' selected' : '') + '>雾霭蓝</option>' +
      '<option value="ink"' + (Theme.current === 'ink' ? ' selected' : '') + '>墨色极简</option>' +
      '</select><span class="muted">与桌面客户端同一套配色</span></div>' +
      '<div class="setting-line"><span>抽选记录：</span>' +
      '<button class="btn btn-ghost" id="openHist" type="button">打开记录与次数统计</button></div>';
  }
  function bindDefaultClassSettings(body) {
    var dc = body.querySelector('#defClassSel');
    if (dc) dc.addEventListener('change', function () {
      state.defaultClassId = this.value || null;
      saveStore();
      showEditorNote(this.value ? '✓ 已设默认班级，下次打开直接进入' : '✓ 已清除默认班级，下次打开会询问');
    });
    var th = body.querySelector('#themeSel');
    if (th) th.addEventListener('change', function () { Theme.apply(this.value, true); });
    var hb = body.querySelector('#openHist');
    if (hb) hb.addEventListener('click', function () { openHistoryWindow('stats'); });
  }
  function renderSettingsTab(body, o) {
    var localNote = TTS.hasLocal() ? '本机支持浏览器语音（离线备用）' : '本机不支持浏览器语音，离线时将提示无可用语音';
    body.innerHTML =
      '<div class="setting-line"><span>使用在线语音：</span>' +
      '<span class="switch ' + (TTS.online ? 'on' : '') + '" id="swOnline"></span></div>' +
      '<div class="setting-line"><span>在线语音源：</span>' +
      '<select id="srcSel">' +
      '<option value="auto"' + (TTS.source === 'auto' ? ' selected' : '') + '>自动（微软神经语音 → 百度 → 本地）</option>' +
      '<option value="azure"' + (TTS.source === 'azure' ? ' selected' : '') + '>微软神经语音（直连）</option>' +
      '<option value="baidu"' + (TTS.source === 'baidu' ? ' selected' : '') + '>百度翻译</option>' +
      '<option value="off"' + (TTS.source === 'off' ? ' selected' : '') + '>仅本地（浏览器语音）</option>' +
      '</select></div>' +
      '<div class="setting-line"><span>音色：</span>' +
      '<select id="voiceSel">' +
      '<option value="zh-CN-XiaoxiaoNeural"' + (TTS.voice === 'zh-CN-XiaoxiaoNeural' ? ' selected' : '') + '>晓晓（女声，推荐）</option>' +
      '<option value="zh-CN-YunxiNeural"' + (TTS.voice === 'zh-CN-YunxiNeural' ? ' selected' : '') + '>云希（男声）</option>' +
      '<option value="zh-CN-YunyangNeural"' + (TTS.voice === 'zh-CN-YunyangNeural' ? ' selected' : '') + '>云扬（男声·新闻）</option>' +
      '</select></div>' +
      '<div class="muted">' + esc(localNote) + '。语音会缓存，听过的名字再次抽取秒播；连抽五人会并行取音频后按顺序播报。</div>' +
      buildDefaultClassHtml() +
      buildBallSettingsHtml() +
      buildBootSettingsHtml();
    body.querySelector('#swOnline').addEventListener('click', function () {
      TTS.online = !TTS.online;
      this.classList.toggle('on', TTS.online);
      saveStore();
    });
    body.querySelector('#srcSel').addEventListener('change', function () { TTS.source = this.value; saveStore(); });
    body.querySelector('#voiceSel').addEventListener('change', function () {
      TTS.voice = this.value;
      saveStore();
      TTS.warmup(warmNames());
    });
    bindDefaultClassSettings(body);
    bindBallSettings(body);
    bindBootSettings(body);
  }

  // 悬浮球设置（所有平台均可开关）
  function buildBallSettingsHtml() {
    var on = ball.visible !== false;
    return '<div class="setting-line" style="margin-top:12px;"><span>桌面悬浮球：</span>' +
      '<span class="switch ' + (on ? 'on' : '') + '" id="swBall"></span>' +
      '<span class="muted">单击抽一人，拖动移动，长按出菜单</span></div>';
  }
  function bindBallSettings(body) {
    var sw = body.querySelector('#swBall');
    if (!sw) return;
    sw.addEventListener('click', function () {
      var on = !sw.classList.contains('on');
      sw.classList.toggle('on', on);
      if (on) showBallAgain();
      else {
        ball.visible = false;
        if (ball.el) { ball.el.parentNode.removeChild(ball.el); ball.el = null; }
        saveBallPrefs();
      }
    });
  }
  // 开机自启动（仅 Android 原生桥接可用时显示）
  function buildBootSettingsHtml() {
    var bridge = (typeof window !== 'undefined') ? window.LuckyBridge : null;
    if (!bridge || typeof bridge.isBootEnabled !== 'function') return '';
    var on = String(bridge.isBootEnabled()) === '1';
    return '<div class="setting-line"><span>开机自启动：</span>' +
      '<span class="switch ' + (on ? 'on' : '') + '" id="swBoot"></span>' +
      '<span class="muted">开机后仅显示悬浮球</span></div>';
  }
  function bindBootSettings(body) {
    var sw = body.querySelector('#swBoot');
    if (!sw) return;
    var bridge = window.LuckyBridge;
    sw.addEventListener('click', function () {
      var on = !sw.classList.contains('on');
      try {
        bridge.setBootEnabled(on);
        sw.classList.toggle('on', String(bridge.isBootEnabled()) === '1');
      } catch (e) {}
    });
  }

  // ---------- 导入 ----------
  // 编辑器当前 tab 的重绘回调（导入后必须重绘，保证「保存」能读到最新表格）
  var refreshEditorTab = null;
  var refreshEditorBody = null;

  function showEditorNote(text) {
    if (!refreshEditorBody) return;
    var body = refreshEditorBody;
    var old = body.querySelector('.ed-note');
    if (old) old.parentNode.removeChild(old);
    var d = document.createElement('div');
    d.className = 'ed-note';
    d.textContent = text;
    body.insertBefore(d, body.firstChild);
  }

  var BACKUP_KEY = 'lucky_picker_roster_backup_v1';
  function backupRoster(reason) {
    var snap = {
      at: History.now(), reason: reason || '',
      classes: state.classes, students: (state.students || []).slice()
    };
    KV.set(BACKUP_KEY, JSON.stringify(snap));
    return snap;
  }
  function lastBackup() {
    var raw = KV.get(BACKUP_KEY);
    if (!raw) return null;
    try {
      var o = JSON.parse(raw);
      return (o && o.students) ? o : null;
    } catch (e) { return null; }
  }

  // 导入用的 file input：部分 Android WebView 对「未挂载到 DOM」的 input 不弹选择器，
  // 所以挂在 document.body 上、用离屏定位隐藏（不用 display:none），并复用同一个节点。
  // onchange 用赋值而非 addEventListener，避免每次打开导入都累积一个监听器导致重复导入。
  var importInput = null;
  function openImport(body, o) {
    if (!importInput || !importInput.parentNode) {
      importInput = document.createElement('input');
      importInput.type = 'file';
      importInput.id = 'importFile';
      importInput.accept = '.xlsx,.csv,.txt,.json';
      importInput.setAttribute('aria-hidden', 'true');
      importInput.style.position = 'fixed';
      importInput.style.left = '-9999px';
      importInput.style.top = '0';
      importInput.style.width = '1px';
      importInput.style.height = '1px';
      importInput.style.opacity = '0';
      importInput.style.pointerEvents = 'none';
      if (document.body) document.body.appendChild(importInput);
    }
    var fileInput = importInput;
    fileInput.onchange = function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var buf = reader.result;
        var u8 = (buf instanceof ArrayBuffer) ? new Uint8Array(buf) : new Uint8Array(0);
        try { handleImportFile(u8, file.name, body); }
        catch (e) { alert('导入失败：' + e.message); }
      };
      reader.onerror = function () { alert('文件读取失败'); };
      reader.readAsArrayBuffer(file);
      fileInput.value = '';
    };
    fileInput.click();
    return fileInput;
  }

  function handleImportFile(u8, fileName, body) {
    var lower = String(fileName || '').toLowerCase();
    if (/\.json$/.test(lower)) { importJson(Host.fromUtf8(u8), body); return; }
    var rows = null, encNote = '';
    if (/\.xlsx$/.test(lower)) {
      rows = Core.parseXlsx(u8, (typeof pako !== 'undefined') ? pako : null);
      if (!rows) { alert('无法解析该 .xlsx 文件（旧版 .xls 请先另存为 .xlsx 或 .csv）'); return; }
      encNote = 'Excel 工作表';
    } else {
      var dec = Import.decodeText(u8);
      encNote = '文本 ' + dec.encoding;
      rows = Core.parseCsv(dec.text);
    }
    if (!rows || !rows.length) { alert('文件中没有找到数据行'); return; }
    openMapping(rows, encNote, function (map) {
      var res = Import.build(rows, map, state.students);
      if (!res.accepted.length) {
        alert('没有解析到有效学生' + (res.emptyNames ? '（' + res.emptyNames + ' 行姓名为空）' : ''));
        return;
      }
      askMergeMode(res, body);
    });
  }

  function importJson(text, body) {
    var obj = null;
    try { obj = JSON.parse(text); } catch (e) { alert('JSON 解析失败：' + e.message); return; }
    var st = obj && obj.students ? obj.students : null;
    if (!st || !st.length) { alert('该 JSON 中没有学生数据'); return; }
    var accepted = [];
    for (var i = 0; i < st.length; i++) {
      var s = st[i];
      if (!s || !String(s.name || '').trim()) continue;
      var rec = {
        name: String(s.name).trim(),
        classId: Core.normalizeClass(s.classId || s.className || ''),
        gender: Core.normalizeGender(s.gender || '')
      };
      var rd = Reading.valid(rec.name, s.reading);
      if (rd) rec.reading = rd;
      if (!rec.classId) rec.classId = state.classId || '1';
      accepted.push(rec);
    }
    if (!accepted.length) { alert('JSON 中没有有效学生记录'); return; }
    if (obj.classes) {
      for (var cid in obj.classes) if (!state.classes[cid]) state.classes[cid] = obj.classes[cid];
    }
    askMergeMode({
      accepted: accepted, dataRows: st.length, emptyRows: 0, emptyNames: st.length - accepted.length,
      duplicateInFile: 0, duplicateExisting: 0, warnings: []
    }, body);
  }

  // 追加去重 / 整表替换：整表替换前先备份原名单
  function askMergeMode(res, body) {
    var o = showOverlay(
      '<div class="modal"><h2>导入方式</h2>' +
      '<div class="m-sub">解析到 <b>' + res.accepted.length + '</b> 名可导入学生' +
      '（数据行 ' + res.dataRows + ' · 跳过 空姓名 ' + res.emptyNames +
      ' · 文件内重复 ' + res.duplicateInFile + ' · 已在名单 ' + res.duplicateExisting + '）</div>' +
      '<div class="row" style="flex-direction:column;align-items:stretch;">' +
      '<button class="btn btn-primary" id="imAppend" type="button">追加到现有名单（自动去重）</button>' +
      '<button class="btn btn-blue" id="imReplace" type="button">整表替换（替换前自动备份原名单）</button>' +
      '<button class="btn btn-ghost" id="imCancel" type="button">取消</button>' +
      '</div></div>');
    o.querySelector('#imCancel').addEventListener('click', function () { closeOverlay(o); });
    o.querySelector('#imAppend').addEventListener('click', function () {
      closeOverlay(o);
      applyImport(res, false, body);
    });
    o.querySelector('#imReplace').addEventListener('click', function () {
      closeOverlay(o);
      if (!confirm('整表替换会用文件内容覆盖当前名单（' + (state.students || []).length + ' 人）。\n原名单会先自动备份，可再次导入 JSON 备份恢复。\n\n确定整表替换？')) return;
      applyImport(res, true, body);
    });
    return o;
  }

  function applyImport(res, replace, body) {
    if (replace) backupRoster('整表替换导入');
    state.students = Import.merge(state.students || [], res.accepted, replace);
    finishImport(res, replace, body);
  }

  /**
   * 导入收尾：补齐班级名 → 立即落盘 → 重绘编辑器表格 → 提示。
   * 关键：必须重绘表格，否则「保存」按钮读不到行数据，会把名单清空。
   */
  function finishImport(res, replace, body) {
    var ids = {};
    for (var i = 0; i < state.students.length; i++) ids[state.students[i].classId] = true;
    for (var cid in ids) if (!state.classes[cid]) state.classes[cid] = cid + '班';
    var ok = commitRoster();
    if (typeof refreshEditorTab === 'function') refreshEditorTab();
    var msg = (replace ? '已整表替换，' : '已追加，') + '现共 ' + state.students.length + ' 人（本次导入 ' +
      res.accepted.length + ' 人）' + (ok ? ' √ 已写入本机' : ' ⚠ 本机存储不可用');
    if (res.warnings && res.warnings.length) {
      msg += ' · ' + res.warnings.length + ' 条提示';
    }
    showEditorNote(msg + '。' + (replace ? '原名单已备份，可在「名单管理」导出/导入 JSON 恢复。' : '建议点「导出备份」留一份。'));
    if (body && res.warnings && res.warnings.length) {
      var w = document.createElement('div');
      w.className = 'imp-warn';
      w.textContent = res.warnings.slice(0, 6).join(' / ') + (res.warnings.length > 6 ? ' …' : '');
      body.appendChild(w);
    }
    return msg;
  }

  function openMapping(rows, encNote, onDone) {
    var cols = Import.columnCount(rows);
    cols = Math.max(1, Math.min(cols, 12));
    var headerRow = Import.detectHeaderRow(rows);
    var sug = Import.suggest(rows, headerRow);
    var preview = '';
    for (var r = 0; r < Math.min(rows.length, 8); r++) {
      preview += '<tr' + (r === headerRow ? ' class="hdr"' : '') + '>';
      for (var c = 0; c < cols; c++) preview += '<td>' + esc((rows[r] && rows[r][c]) || '') + '</td>';
      preview += '</tr>';
    }
    var th = '';
    for (var c3 = 0; c3 < cols; c3++) th += '<th>第' + (c3 + 1) + '列</th>';
    var colOpts = '<option value="-1">（不导入）</option>';
    for (var c2 = 0; c2 < cols; c2++) colOpts += '<option value="' + c2 + '">第' + (c2 + 1) + '列</option>';
    var o = showOverlay(
      '<div class="modal" style="max-width:620px;">' +
      '<h2>导入预览与列匹配</h2>' +
      '<div class="m-sub">' + esc(encNote || '') + ' · 共 ' + rows.length + ' 行' +
      (headerRow >= 0 ? ' · 已识别表头（第 ' + (headerRow + 1) + ' 行）' : ' · 未识别到表头') + '</div>' +
      '<div class="preview-wrap"><table class="grid"><thead><tr>' + th + '</tr></thead><tbody>' + preview + '</tbody></table></div>' +
      '<div class="row map-row">' +
      '<label>姓名列：</label><select id="mapName">' + colOpts + '</select>' +
      '<label>班级列：</label><select id="mapCls">' + colOpts + '</select>' +
      '<label>性别列：</label><select id="mapGender">' + colOpts + '</select>' +
      '<label>读音列：</label><select id="mapReading">' + colOpts + '</select>' +
      '</div>' +
      '<div class="setting-line"><label><input type="checkbox" id="mapHeader"' + (headerRow >= 0 ? ' checked' : '') +
      '> 首行为表头（跳过该行）</label></div>' +
      '<div class="setting-line"><span>缺班级的行归入：</span><select id="mapDefault">' + defaultClassOpts() + '</select></div>' +
      '<div class="modal-footer">' +
      '<button class="btn btn-primary" id="okBtn" type="button">下一步</button>' +
      '<button class="btn btn-ghost" id="cancelBtn" type="button">取消</button>' +
      '</div></div>');
    function set(sel, v) { if (sel) sel.value = String(v >= 0 ? v : -1); }
    set(o.querySelector('#mapName'), sug.name);
    set(o.querySelector('#mapCls'), sug.cls);
    set(o.querySelector('#mapGender'), sug.gender);
    set(o.querySelector('#mapReading'), sug.reading);
    var dSel = o.querySelector('#mapDefault');
    var dv = sug.defaultClass || state.classId || (classIdsSorted()[0] || '1');
    if (dSel) dSel.value = dv;
    o.querySelector('#okBtn').addEventListener('click', function () {
      var chk = o.querySelector('#mapHeader');
      var map = {
        header: chk.checked ? headerRow : -1,
        name: parseInt(o.querySelector('#mapName').value, 10),
        cls: parseInt(o.querySelector('#mapCls').value, 10),
        gender: parseInt(o.querySelector('#mapGender').value, 10),
        reading: parseInt(o.querySelector('#mapReading').value, 10),
        defaultClass: o.querySelector('#mapDefault').value || state.classId || '1'
      };
      closeOverlay(o);
      onDone(map);
    });
    o.querySelector('#cancelBtn').addEventListener('click', function () { closeOverlay(o); });
    return o;
  }
  function defaultClassOpts() {
    var ids = classIdsSorted();
    var out = '';
    for (var i = 0; i < ids.length; i++) {
      out += '<option value="' + esc(ids[i]) + '"' + (ids[i] === state.classId ? ' selected' : '') + '>' +
        esc(className(ids[i])) + '</option>';
    }
    if (!out) out = '<option value="1">1班</option>';
    return out;
  }

  // ---------- 悬浮球（可拖动，单击抽一人，长按/右键出菜单） ----------
  var BALL_KEY = 'lucky_picker_ball_v1';
  var ball = { el: null, x: null, y: null, size: 56, flashTimer: null, pressTimer: null,
    dragged: false, visible: true, menuOut: null };

  // 安全区（刘海屏 / 状态栏）：用一个只用于测量的隐藏元素让浏览器解析 env()
  var safeCache = null;
  function safeInsets() {
    if (safeCache) return safeCache;
    var r = { top: 0, right: 0, bottom: 0, left: 0 };
    try {
      if (typeof document === 'undefined' || !document.createElement) return r;
      var probe = document.createElement('div');
      probe.className = 'lp-safe-probe';
      probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;' +
        'padding-top:env(safe-area-inset-top,0px);padding-right:env(safe-area-inset-right,0px);' +
        'padding-bottom:env(safe-area-inset-bottom,0px);padding-left:env(safe-area-inset-left,0px);';
      document.body.appendChild(probe);
      var cs = window.getComputedStyle(probe);
      r.top = parseFloat(cs.paddingTop) || 0;
      r.right = parseFloat(cs.paddingRight) || 0;
      r.bottom = parseFloat(cs.paddingBottom) || 0;
      r.left = parseFloat(cs.paddingLeft) || 0;
      document.body.removeChild(probe);
    } catch (e) {}
    safeCache = r;
    return r;
  }
  function loadBallPrefs() {
    var raw = KV.get(BALL_KEY);
    if (!raw) return;
    try {
      var o = JSON.parse(raw);
      if (!o) return;
      if (typeof o.visible === 'boolean') ball.visible = o.visible;
      if (typeof o.x === 'number' && isFinite(o.x)) ball.x = o.x;
      if (typeof o.y === 'number' && isFinite(o.y)) ball.y = o.y;
    } catch (e) {}
  }
  function saveBallPrefs() {
    return KV.set(BALL_KEY, JSON.stringify({
      visible: ball.visible !== false, x: ball.x, y: ball.y
    }));
  }
  function viewport() {
    var w = (typeof window !== 'undefined' && window.innerWidth) || 360;
    var h = (typeof window !== 'undefined' && window.innerHeight) || 640;
    return { w: w, h: h };
  }
  function ballDefaultPos() {
    var v = viewport(), sa = safeInsets();
    return { x: Math.max(sa.left + 8, v.w - ball.size - 12 - sa.right),
      y: Math.round(v.h * 0.62 - sa.top) };
  }
  function clampBall() {
    var v = viewport(), sa = safeInsets(), s = ball.size;
    // 完整留在可视区内并避开安全区：此前允许半颗球出界，刘海屏上会被遮挡
    ball.x = Math.max(sa.left + 6, Math.min(ball.x, v.w - s - 6 - sa.right));
    ball.y = Math.max(sa.top + 6, Math.min(ball.y, v.h - s - 6 - sa.bottom));
  }
  function placeBall() {
    if (!ball.el) return;
    clampBall();
    ball.el.style.left = ball.x + 'px';
    ball.el.style.top = ball.y + 'px';
  }
  function ensureBall() {
    if (ball.el || typeof document === 'undefined' || !document.body) return;
    loadBallPrefs();
    if (ball.visible === false) return;   // 用户隐藏过则不创建
    var b = document.createElement('div');
    b.id = 'lp-ball';
    b.setAttribute('role', 'button');
    b.setAttribute('aria-label', '摇人悬浮球');
    b.innerHTML = '<span class="lp-ball-face">摇</span>';
    document.body.appendChild(b);
    ball.el = b;

    var pos = ballDefaultPos();
    if (ball.x == null) { ball.x = pos.x; ball.y = pos.y; }
    placeBall();

    var startX = 0, startY = 0, baseX = 0, baseY = 0, pressing = false;
    b.addEventListener('pointerdown', function (e) {
      if (e.button === 2) return;
      pressing = true; ball.dragged = false;
      startX = e.clientX; startY = e.clientY; baseX = ball.x; baseY = ball.y;
      try { b.setPointerCapture(e.pointerId); } catch (er) {}
      if (ball.pressTimer) clearTimeout(ball.pressTimer);
      ball.pressTimer = setTimeout(function () {
        ball.pressTimer = null;
        if (pressing && !ball.dragged) { pressing = false; showBallMenu(); }
      }, 550);
    });
    b.addEventListener('pointermove', function (e) {
      if (!pressing) return;
      var dx = e.clientX - startX, dy = e.clientY - startY;
      if (Math.abs(dx) + Math.abs(dy) > 8) {
        ball.dragged = true;
        if (ball.pressTimer) { clearTimeout(ball.pressTimer); ball.pressTimer = null; }
      }
      if (ball.dragged) { ball.x = baseX + dx; ball.y = baseY + dy; placeBall(); }
    });
    b.addEventListener('pointerup', function () {
      if (ball.pressTimer) { clearTimeout(ball.pressTimer); ball.pressTimer = null; }
      if (!pressing) return;
      pressing = false;
      if (ball.dragged) { saveBallPrefs(); return; }
      pickFromBall();
    });
    b.addEventListener('pointercancel', function () {
      if (ball.pressTimer) { clearTimeout(ball.pressTimer); ball.pressTimer = null; }
      pressing = false;
    });
    b.addEventListener('contextmenu', function (e) {
      if (e.preventDefault) e.preventDefault();
      showBallMenu();
    });
  }
  // 视口变化（旋转 / 分屏 / 键盘弹出）后把球拉回可视区
  function bindBallViewport() {
    if (typeof window === 'undefined' || !window.addEventListener) return;
    window.addEventListener('resize', function () {
      if (ball.el) { placeBall(); saveBallPrefs(); }
      if (state.classId && !state.animating) renderMain();
    });
    if (typeof screen !== 'undefined' && screen.orientation && screen.orientation.addEventListener) {
      try { screen.orientation.addEventListener('change', function () { safeCache = null; }); } catch (e) {}
    }
  }
  function pickFromBall() {
    if (!state.classId) return;   // 尚未选择班级（还在班级选择页）
    pickOne();
  }
  function flashBall(names) {
    if (!ball.el || !names) return;
    var face = ball.el.querySelector('.lp-ball-face');
    if (!face) return;
    var text = names.length > 4 ? names.slice(0, 3) + '…' : names;
    face.textContent = text;
    ball.el.classList.add('flash');
    if (ball.flashTimer) clearTimeout(ball.flashTimer);
    var el = ball.el;
    ball.flashTimer = setTimeout(function () {
      ball.flashTimer = null;
      if (!el || !el.parentNode) return;   // 球已被隐藏/重建
      var f = el.querySelector('.lp-ball-face');
      if (f) f.textContent = '摇';
      el.classList.remove('flash');
    }, 3000);
  }
  function closeBallMenu() {
    var m = document.getElementById('lpBallMenu');
    if (m && m.parentNode) m.parentNode.removeChild(m);
    if (ball.menuOut && typeof document !== 'undefined') {
      document.removeEventListener('click', ball.menuOut);
    }
    ball.menuOut = null;
  }
  function hideBall() {
    ball.visible = false;
    closeBallMenu();
    if (ball.el && ball.el.parentNode) ball.el.parentNode.removeChild(ball.el);
    ball.el = null;
    if (ball.flashTimer) { clearTimeout(ball.flashTimer); ball.flashTimer = null; }
    saveBallPrefs();
  }
  function showBallMenu() {
    closeBallMenu();
    var m = document.createElement('div');
    m.id = 'lpBallMenu';
    m.innerHTML =
      '<div class="lp-ball-item" data-act="show">打开主界面</div>' +
      '<div class="lp-ball-item" data-act="one">抽一人</div>' +
      '<div class="lp-ball-item" data-act="multi">连抽五人</div>' +
      '<div class="lp-ball-item" data-act="reset">重置不重复池</div>' +
      '<div class="lp-ball-item" data-act="hist">抽选记录</div>' +
      '<div class="lp-ball-item" data-act="hide">隐藏悬浮球</div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) {
      var act = e.target.getAttribute && e.target.getAttribute('data-act');
      if (!act) return;
      closeBallMenu();
      if (act === 'hide') {
        hideBall();
        state.hint = '悬浮球已隐藏，可在「语音设置 → 桌面悬浮球」重新开启';
        renderResult();
        return;
      }
      if (act === 'hist') { openHistoryWindow('history'); return; }
      if (!state.classId) return;
      if (act === 'show') { window.scrollTo(0, 0); }
      else if (act === 'one') { pickOne(); }
      else if (act === 'multi') { pickMultiple(5); }
      else if (act === 'reset') {
        refreshPool();
        state.hint = '√ 不重复池已重置，可以开始抽取';
        renderResult();
      }
    });
    // 点击外部关闭：监听器命名并在关闭时移除，避免反复开菜单累积
    ball.menuOut = function once(ev) {
      if (ball.el && ball.el.contains && ball.el.contains(ev.target)) return;
      closeBallMenu();
    };
    setTimeout(function () {
      if (typeof document !== 'undefined') document.addEventListener('click', ball.menuOut);
    }, 0);
    return m;
  }
  function showBallAgain() {
    ball.visible = true;
    saveBallPrefs();
    if (ball.el && ball.el.parentNode) return;
    ensureBall();
  }

  // ---------- 返回键（契约 C：关掉弹层返回 true，否则 false） ----------
  function onBack() {
    var menu = (typeof document !== 'undefined') ? document.getElementById('lpBallMenu') : null;
    if (menu && menu.parentNode) { closeBallMenu(); return true; }
    if (overlays.length) { closeOverlay(overlays[overlays.length - 1]); return true; }
    return false;
  }

  // ---------- 启动 ----------
  function init() {
    if (typeof document === 'undefined' || !document.getElementById) return;
    app = document.getElementById('app');
    if (!app) return;
    Host.detect();
    api.client = Host.client;
    Theme.apply(Theme.load(), false);
    History.load();
    Stats.load();
    loadStore();
    if (!state.seeded || !state.students) {
      // 首次打开（本机从未存过名单）才铺示例数据；用户主动清空不会重新出现
      state.students = DEFAULT_DATA.students.slice();
      state.classes = {};
      for (var k in DEFAULT_DATA.classes) state.classes[k] = DEFAULT_DATA.classes[k];
    }
    if (!state.classes) state.classes = {};
    TTS.onStatus = function (s) {
      var b = document.getElementById('voiceBadge');
      if (b) b.textContent = s;
    };
    var ids = classIdsSorted();
    // 默认班级：仅在从未设置或已失效时询问一次（失效且名单非空才清除，避免误删用户配置）
    var def = state.defaultClassId;
    if (def && ids.indexOf(def) < 0) {
      if (ids.length) { state.defaultClassId = null; saveStore(); }
      def = null;
    }
    // 先渲染主界面（选定班级），避免班级选择遮罩下露出空白卡片形成的“白条”
    state.classId = def || ids[0] || '1';
    if (def) refreshPool();
    renderMain();
    ensureBall();
    bindBallViewport();
    var vc = TTS.pickVoice();
    TTS.status('♪ 语音：' + (TTS.online ? '在线神经语音优先 · ' : '本地语音模式 · ') +
      (vc ? '本地语音备用就绪' : (TTS.hasLocal() ? '本地语音备用' : '本机无可用语音，将提示')));
    if (!def) showClassModal();

    var dl = document.querySelector('.dl-bar');
    var clientShell = Host.isClient();
    if (dl && clientShell) dl.style.display = 'none';
    // 只有下载条真的可见时才预留底部空间，避免客户端底部出现一条空带
    if (document.body && document.body.classList) {
      if (clientShell) document.body.classList.remove('dl-space');
      else document.body.classList.add('dl-space');
    }
    var ext = document.getElementById('dlLink');
    if (ext && ext.getAttribute('data-href')) {
      ext.addEventListener('click', function (e) {
        if (e.preventDefault) e.preventDefault();
        Host.openExternal(this.getAttribute('data-href'));
      });
    }
  }

  var api = {
    Core: Core, TTS: TTS, Sha256: Sha256, Reading: Reading, Host: Host, KV: KV,
    History: History, Stats: Stats, Theme: Theme, Import: Import, Key: Key, Block: Block,
    state: state, version: '1.3+27', client: Host.client,
    onBack: onBack, showBallAgain: showBallAgain, openHistoryWindow: openHistoryWindow,
    refreshRoster: commitRoster, init: init
  };
  if (typeof window !== 'undefined') window.LuckyPicker = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      Core: Core, TTS: TTS, Sha256: Sha256, DEFAULT_DATA: DEFAULT_DATA, Reading: Reading,
      Host: Host, KV: KV, History: History, Stats: Stats, Theme: Theme, Import: Import,
      Key: Key, Block: Block, state: state, onBack: onBack, version: '1.3+27'
    };
  }
  if (typeof document !== 'undefined' && document.getElementById) init();
})();
