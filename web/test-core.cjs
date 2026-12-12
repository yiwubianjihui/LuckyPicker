// Web 核心 Node 测试；--online 时额外验证在线 TTS。
// 路径全部相对 __dirname，不写任何绝对盘符路径。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pako = require('pako');
const WEB = __dirname;
const app = require(path.join(WEB, 'app.js'));
const readingMap = require(path.join(WEB, 'reading-data.js'));
const { Core, TTS, Sha256, DEFAULT_DATA, Reading, Host, KV, History, Stats, Theme, Import, Key, Block } = app;
let pass = 0, fail = 0;
function check(name, ok) { console.log((ok ? 'PASS  ' : 'FAIL  ') + name); ok ? pass++ : fail++; }

// ---- 真正的 zip 写入器：本地头 + 中央目录 + EOCD（parseXlsx 依赖中央目录） ----
function crc32(buf) {
  let c, table = crc32.t || (crc32.t = (function () {
    const tt = [];
    for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1); tt[n] = c >>> 0; }
    return tt;
  })());
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
// opts: { deflate:bool, descriptor:bool, extraLen:number }
function buildZip(files, opts) {
  const o = opts || {};
  const locals = [], centrals = [];
  let off = 0;
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const raw = Buffer.from(f.content, 'utf8');
    const comp = o.deflate ? Buffer.from(pako.deflateRaw(raw)) : raw;
    const method = o.deflate ? 8 : 0;
    const flag = o.descriptor ? 0x0806 : (o.deflate ? 0x0800 : 0x0000);
    const crc = crc32(raw);
    const extra = Buffer.alloc(o.extraLen || 0);
    if (extra.length) { extra.writeUInt16LE(0x9999, 0); extra.writeUInt16LE(extra.length - 4, 2); }
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(flag, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(o.descriptor ? 0 : crc, 14);
    // 带 data descriptor 时，本地头的 crc/size 必须写 0（真实工具就是这么做的）
    if (o.descriptor) { lh.writeUInt32LE(0, 14); lh.writeUInt32LE(0, 18); lh.writeUInt32LE(0, 22); }
    else { lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); }
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(extra.length, 28);
    const parts = [lh, nameBuf, extra, comp];
    if (o.descriptor) {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      dd.writeUInt32LE(comp.length, 8);
      dd.writeUInt32LE(raw.length, 12);
      parts.push(dd);
    }
    const local = Buffer.concat(parts);
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flag, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(raw.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(extra.length, 30);
    cd.writeUInt32LE(off, 42);
    centrals.push(Buffer.concat([cd, nameBuf, extra]));
    locals.push(local);
    off += local.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(off, 16);
  return Buffer.concat(locals.concat([cdBuf, eocd]));
}

const SS_XML = '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="6" uniqueCount="6">' +
  '<si><t>姓名</t></si><si><t>班级</t></si><si><t>性别</t></si>' +
  '<si><t>张三</t></si><si><t>男</t></si><si><t>女</t></si></sst>';
// 第 4 行故意写成自闭合 <row r="4"/> 与自闭合空单元格，验证不会崩且被当作空行丢弃
const SHEET_XML = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
  '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row>' +
  '<row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2"><v>19</v></c><c r="C2" t="s"><v>4</v></c></row>' +
  '<row r="3"><c r="A3" t="inlineStr"><is><t>李四</t></is></c><c r="B3"><v>18.0</v></c><c r="C3" t="s"><v>5</v></c></row>' +
  '<row r="4"><c r="A4" s="1"/><c r="C4" t="s"><v>5</v></c></row>' +
  '<row r="5"/>' +
  '</sheetData></worksheet>';
const RELS_XML = '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
  '</Relationships>';
const WB_XML = '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
  '<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>';
const CT_XML = '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/></Types>';

function xlsxFiles() {
  return [
    { name: '[Content_Types].xml', content: CT_XML },
    { name: 'xl/workbook.xml', content: WB_XML },
    { name: 'xl/_rels/workbook.xml.rels', content: RELS_XML },
    { name: 'xl/sharedStrings.xml', content: SS_XML },
    { name: 'xl/worksheets/sheet1.xml', content: SHEET_XML }
  ];
}
function createXlsx(opts) { return buildZip(xlsxFiles(), opts); }

(async () => {
  const msg = 'MSTranslatorAndroidAppdev.microsofttranslator.com%2Fapps%2Fendpoint%3Fapi-version%3D1.0fri, 14 aug 2026 07:00:00 gmt0123456789abcdef';
  const key = Buffer.from('oik6PdDdMnOXemTbwvMn9de/h9lFnfBaCWbGMMZqqoSaQaqUOqjVGm5NqsmjcBI1x+sS9ugjB55HEJWRiFXYFw==', 'base64');
  const expected = crypto.createHmac('sha256', key).update(msg, 'utf8').digest();
  const got = Buffer.from(Sha256.hmac(Array.from(key), msg));
  check('hmac matches node crypto', got.equals(expected));
  const h1 = Buffer.from(Sha256.hash(Sha256.toBytes('abc'))).toString('hex');
  check('sha256 abc', h1 === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

  // ---- 班级号规范化：与 wpf/ImportUtil.NormalizeClass 对齐 ----
  check('normalizeClass basic', Core.normalizeClass('19班') === '19' && Core.normalizeClass(' 20 ') === '20');
  check('normalizeClass forms', Core.normalizeClass('高一(3)班') === '3' && Core.normalizeClass('2026级3班') === '3' &&
    Core.normalizeClass('三班') === '3' && Core.normalizeClass('３班') === '3' && Core.normalizeClass('3.0') === '3' &&
    Core.normalizeClass('二十班') === '20' && Core.normalizeClass('10班') === '10' && Core.normalizeClass('09班') === '9');
  check('normalizeGender', Core.normalizeGender('男生') === '男' && Core.normalizeGender('女') === '女' &&
    Core.normalizeGender('male') === '男' && Core.normalizeGender('F') === '女' && Core.normalizeGender('') === '');

  const csv = '姓名,班级,性别\r\n张三,19,男\r\n"李,四",18,女\r\n';
  const rows = Core.parseCsv(csv);
  check('csv rows', rows.length === 3 && rows[1][0] === '张三' && rows[2][0] === '李,四');
  check('csv findColumn', Core.findColumn(rows, ['姓名']) === 0 && Core.findColumn(rows, ['性别']) === 2);

  // ---- xlsx：中央目录 / deflate / data descriptor / 自闭合 row ----
  const xrows = Core.parseXlsx(new Uint8Array(createXlsx({ deflate: true })), pako);
  check('xlsx rows (central dir)', !!xrows && xrows.length === 4 && xrows[1][0] === '张三' &&
    xrows[1][1] === '19' && xrows[2][2] === '女' && xrows[3][0] === '' && xrows[3][2] === '女');
  const stored = Core.parseXlsx(new Uint8Array(createXlsx({ deflate: false })), pako);
  check('xlsx stored entries', !!stored && stored.length === 4 && stored[0][0] === '姓名');
  const dd = Core.parseXlsx(new Uint8Array(createXlsx({ deflate: true, descriptor: true })), pako);
  check('xlsx data descriptor', !!dd && dd.length === 4 && dd[2][0] === '李四');
  const wide = Core.parseXlsx(new Uint8Array(buildZip(xlsxFiles(), { deflate: true, extraLen: 40 })), pako);
  check('xlsx local extra field', !!wide && wide[1][0] === '张三');
  check('xlsx bad bytes -> null', Core.parseXlsx(new Uint8Array(Buffer.from('not a zip at all....')), pako) === null);

  // ---- xlsx：OOXML 允许省略 <c r="..."/>，此时按出现顺序定位列（修：合规文件静默导入 0 人） ----
  const SHEET_NOREF_XML = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row><c t="s"><v>0</v></c><c t="s"><v>1</v></c><c t="s"><v>2</v></c></row>' +
    '<row><c t="s"><v>3</v></c><c><v>19</v></c><c t="s"><v>4</v></c></row>' +
    '<row><c t="inlineStr"><is><t>李四</t></is></c><c><v>18.0</v></c><c t="s"><v>5</v></c></row>' +
    '<row><c s="1"/><c/><c t="s"><v>5</v></c></row>' +
    '</sheetData></worksheet>';
  function xlsxNoRefFiles() {
    return xlsxFiles().map((f) => (f.name === 'xl/worksheets/sheet1.xml'
      ? { name: f.name, content: SHEET_NOREF_XML } : f));
  }
  const noref = Core.parseXlsx(new Uint8Array(buildZip(xlsxNoRefFiles(), { deflate: true })), pako);
  check('xlsx without r= keeps column order', !!noref && noref.length === 4 &&
    noref[0][0] === '姓名' && noref[1][0] === '张三' && noref[1][1] === '19' && noref[1][2] === '男' &&
    noref[2][0] === '李四' && noref[2][2] === '女' &&
    noref[3].length === 3 && noref[3][0] === '' && noref[3][1] === '' && noref[3][2] === '女');
  const norefStudents = Core.buildStudents(noref, { header: true, name: 0, cls: 1, gender: 2 });
  check('xlsx without r= actually imports people', norefStudents.length === 2 &&
    norefStudents[0].name === '张三' && norefStudents[0].classId === '19' && norefStudents[1].gender === '女');
  // 同一行里 r= 有/无混排（真实导出工具会这么写）：有 r= 的按 ref 落位，其后的继续顺序递增
  const SHEET_MIX_XML = '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row><c r="A1" t="s"><v>3</v></c><c t="s"><v>4</v></c><c t="s"><v>5</v></c></row>' +
    '</sheetData></worksheet>';
  const mixFiles = xlsxFiles().map((f) => (f.name === 'xl/worksheets/sheet1.xml'
    ? { name: f.name, content: SHEET_MIX_XML } : f));
  const mixed = Core.parseXlsx(new Uint8Array(buildZip(mixFiles, { deflate: true })), pako);
  check('xlsx mixed r= / no r=', !!mixed && mixed.length === 1 && mixed[0][0] === '张三' &&
    mixed[0][1] === '男' && mixed[0][2] === '女');

  const students = Core.buildStudents(xrows, { header: true, name: 0, cls: 1, gender: 2 });
  check('buildStudents', students.length === 2 && students[0].name === '张三' && students[0].classId === '19' && students[0].gender === '男');

  const pool = [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }, { name: 'e' }];
  const picked = Core.pickMany(pool, 3);
  check('pickMany distinct', picked.length === 3 && new Set(picked.map(p => p.name)).size === 3);
  check('pickOne', pool.includes(Core.pickOne(pool)));

  // ---- 随机编号：与 wpf/MainWindow.DrawNumber 对齐（闭区间、默认 1~50、不重复池按范围重建）----
  check('drawNumber single value', Core.drawNumber({ key: '', pool: [] }, 7, 7, true) === 7);
  (function () {
    const box = { key: '', pool: [] };
    let inRange = true;
    for (let i = 0; i < 300; i++) { const n = Core.drawNumber(box, 1, 50, false); if (!(n >= 1 && n <= 50)) inRange = false; }
    return check('drawNumber repeat-mode stays in [lo,hi]', inRange);
  })();
  check('drawNumber swap inverted range', (function () {
    const box = { key: '', pool: [] };
    for (let i = 0; i < 40; i++) { const n = Core.drawNumber(box, 50, 1, false); if (!(n >= 1 && n <= 50)) return false; }
    return box.key === '1-50';
  })());
  check('drawNumber no-repeat exhausts the range', (function () {
    const box = { key: '', pool: [] };
    const seen = [];
    for (let i = 0; i < 5; i++) seen.push(Core.drawNumber(box, 1, 5, true));
    return new Set(seen).size === 5 && box.pool.length === 0;
  })());
  check('drawNumber no-repeat refills when exhausted', (function () {
    const box = { key: '', pool: [] };
    const seen = [];
    for (let i = 0; i < 6; i++) seen.push(Core.drawNumber(box, 1, 5, true));
    const first5 = seen.slice(0, 5);
    return new Set(first5).size === 5 && seen[5] >= 1 && seen[5] <= 5 && box.pool.length === 4;
  })());
  check('drawNumber range change resets pool', (function () {
    const box = { key: '', pool: [] };
    for (let i = 0; i < 5; i++) Core.drawNumber(box, 1, 5, true);
    const n = Core.drawNumber(box, 1, 9, true);
    return n >= 1 && n <= 9 && box.key === '1-9' && box.pool.length === 8;
  })());
  check('drawNumber repeat-mode ignores the pool', (function () {
    const box = { key: '1-5', pool: [1] };
    Core.drawNumber(box, 1, 5, false);
    return box.pool.length === 1;
  })());
  check('drawNumber rejects non-numeric', isNaN(Core.drawNumber({ key: '', pool: [] }, 'a', 5, true)) &&
    isNaN(Core.drawNumber(null, 1, 5, true)));
  check('number record keeps stats clean', (function () {
    const e = { time: History.now(), text: '编号：3（范围 1~5）', classId: '19', names: [] };
    const before = Stats.rows([{ name: '张三', classId: '19' }], '', (id) => id);
    return History.valid(e) && e.names.length === 0 && Stats.addEntry(e) === true &&
      JSON.stringify(Stats.rows([{ name: '张三', classId: '19' }], '', (id) => id)) === JSON.stringify(before);
  })());
  check('default data is demo roster', DEFAULT_DATA.students.length === 50);

  // ---- 抽选记录 ----
  History.items = []; History.loaded = true; History.error = null;
  const e1 = History.entry('19', ['张伟', '王芳', '曾露', '刘洋', '陈静'], true);
  const e2 = History.entry('19', ['张伟'], false);
  check('history entry text', e1.text === '连抽： 张伟、王芳、曾露、刘洋、陈静' && e2.text === '张伟');
  History.add(e1); History.add(e2);
  check('history order+summary', History.items[0].text === e2.text &&
    History.summary().records === 2 && History.summary().draws === 6 && History.summary().people === 5);
  for (let i = 0; i < 600; i++) History.add(History.entry('1', ['甲'], false));
  check('history cap 500', History.items.length === 500);
  check('history csv', History.toCsv(function (id) { return id + '班'; }).indexOf('"时间","班级","人数","内容"') === 1);
  check('history csv injection guard', History.csvCell('=cmd|x') === "\"'=cmd|x\"" &&
    History.csvCell('a"b') === '"a""b"' && History.csvCell('普通') === '"普通"');
  History.clear();
  check('history clear keeps stats', History.items.length === 0 && KV.get('lucky_picker_history_v1') === null);

  // ---- 每人抽取次数统计 ----
  Stats.entries = []; Stats.loaded = true;
  const se = History.entry('19', ['张伟', '王芳'], true);
  Stats.addEntry(se);
  Stats.addEntry(History.entry('19', ['张伟'], false));
  Stats.addEntry(History.entry('19', ['张伟'], false));
  Stats.addEntry({ classId: '19', names: [], time: 'x' });               // 随机编号：不计入
  Stats.addEntry(History.entry('20', ['张伟'], false));                  // 不同班独立计数
  const srows = Stats.rows([{ name: '张伟', classId: '19' }, { name: '赵磊', classId: '19' }], '', String);
  check('stats per-person', srows.length === 4 &&
    srows[0].name === '张伟' && srows[0].classId === '19' && srows[0].count === 3 &&
    srows[1].name === '王芳' && srows[1].count === 1 &&
    srows[2].name === '张伟' && srows[2].classId === '20' && srows[3].count === 0);
  check('stats keeps zero-count roster people', srows.some(r => r.name === '赵磊' && r.count === 0));
  check('stats empty names skipped', !srows.some(r => r.name === ''));
  check('stats filter', Stats.rows([{ name: '张伟', classId: '19' }], '20', String).length === 1 &&
    Stats.rows([], '20', String)[0].name === '张伟');
  check('stats info', Stats.info(srows) === '当前显示 4 人 · 累计 5 人次 · 有抽取记录 3 人');
  check('stats csv header', Stats.toCsv(srows).indexOf('"姓名","班级","抽取次数","最近抽取时间"') === 1);
  check('stats survives history clear', History.clear() === true && Stats.load().length === 3 &&
    Stats.load()[0].count === 3);
  check('stats filter ids include history classes',
    JSON.stringify(Stats.filterIds(['1', '19'])) === JSON.stringify(['1', '19', '20']));
  Stats.clear();
  check('stats reset', Stats.entries.length === 0 && KV.get('lucky_picker_stats_v1') === null);

  // ---- 姓名读音 ----
  check('reading table hooked', Object.keys(Reading.table() || {}).length >= 100 && !!readingMap['曾']);
  Reading.setTable(null);
  const zeng = { name: '曾露', classId: '2', gender: '女', reading: '增露' };
  check('reading spoken uses map', Reading.spoken(zeng) === '增露' && Reading.isPolyphonic('曾') &&
    Reading.optionsFor('曾')[0].p === 'zēng');
  check('reading length mismatch -> original', Reading.valid('曾露', '增') === '' &&
    Reading.spoken({ name: '曾露', reading: '增' }) === '曾露');
  check('reading same-as-name ignored', Reading.valid('曾露', '曾露') === '' && Reading.spoken({ name: '曾露', reading: '曾露' }) === '曾露');
  check('reading no reading -> original', Reading.spoken({ name: '刘洋' }) === '刘洋' && Reading.slots('刘洋').length === 0);
  check('reading slots', Reading.slots('曾露').length === 2 && Reading.slots('曾露')[0].index === 0 &&
    Reading.slots('曾露')[1].ch === '露' && Reading.slots('曾露')[1].options[0].x === '路');
  check('reading compose', Reading.compose('曾露', { 0: '增' }) === '增露' && Reading.compose('曾露', null) === '曾露');

  // ---- 三套配色主题 ----
  check('theme ids', JSON.stringify(Theme.ids) === JSON.stringify(['sage', 'mist', 'ink']));
  check('theme palettes match wpf', Theme.palettes.sage.accent === '#3f6b58' &&
    Theme.palettes.mist.accent === '#3b6e8f' && Theme.palettes.ink.accent === '#2b2b2b');
  check('theme normalize unknown -> sage', Theme.normalize('nope') === 'sage' && Theme.normalize(null) === 'sage');
  Theme.apply('ink', true);
  check('theme persists', KV.get('lucky_picker_theme_v1') === 'ink' && Theme.current === 'ink');
  Theme.apply('sage', true);

  // ---- 名单导入：表头识别（含「读音」列）/ 列匹配 / 去重 / 编码 ----
  check('import header classify', Import.classifyHeader('姓名') === 'name' && Import.classifyHeader('班级') === 'class' &&
    Import.classifyHeader('性别') === 'gender' && Import.classifyHeader('读 音') === 'reading' &&
    Import.classifyHeader('学号') === '' && Import.classifyHeader('Name') === 'name');
  const irows = [['姓名', '班级', '性别', '读音'], ['张伟', '19班', '男', ''],
    ['曾露', '2班', '女', '增露'], ['曾露', '2班', '女', ''], ['', '3班', '男', ''],
    ['刘洋', '高一(3)班', 'male', ''], ['  ', '  ', '  ', '  ']];
  const hr = Import.detectHeaderRow(irows);
  const sug = Import.suggest(irows, hr);
  check('import detect header + columns', hr === 0 && sug.name === 0 && sug.cls === 1 && sug.gender === 2 && sug.reading === 3);
  const built = Import.build(irows, { header: hr, name: sug.name, cls: sug.cls, gender: sug.gender, reading: sug.reading, defaultClass: '7' },
    [{ name: '刘洋', classId: '3' }]);
  check('import build dedupe', built.accepted.length === 2 &&
    built.accepted[0].name === '张伟' && built.accepted[0].classId === '19' &&
    built.accepted[1].reading === '增露' && built.duplicateInFile === 1 && built.emptyNames === 1 && built.emptyRows === 1);
  check('import class normalize', Import.build([['王芳', '高一(3)班', '女'], ['刘洋', '２０班', '男']],
    { header: -1, name: 0, cls: 1, gender: 2, reading: -1 }, []).accepted.map(function (r) { return r.classId; }).join(',') === '3,20');
  check('import bad reading dropped', Import.build([['曾露', '2', '女', '增']],
    { header: -1, name: 0, cls: 1, gender: 2, reading: 3 }, []).accepted[0].reading === undefined);
  const merged = Import.merge([{ name: '张伟', classId: '19' }], built.accepted, false);
  check('import append dedupes', merged.length === 2 && merged[0].name === '张伟');
  check('import replace', Import.merge([{ name: '老', classId: '1' }], built.accepted, true).length === 2);
  // GB2312/GBK 码位（python '姓名,班级\\r\\n张伟,19中\\r\\n'.encode('gbk') 实测）：
  // 姓=D0D5 名=C3FB 班=B0E0 级=BCB6 张=D5C5 伟=CEB0 中=D6D0
  const gbkBytes = new Uint8Array([0xd0, 0xd5, 0xc3, 0xfb, 0x2c, 0xb0, 0xe0, 0xbc, 0xb6, 0x0d, 0x0a,
    0xd5, 0xc5, 0xce, 0xb0, 0x2c, 0x31, 0x39, 0xd6, 0xd0, 0x0d, 0x0a]);
  const dec = Import.decodeText(gbkBytes);
  check('csv gbk decode', dec.encoding === 'gbk' && dec.text.indexOf('姓名,班级') === 0 && dec.text.indexOf('张伟,19中') > 0);
  const utf8bom = Import.decodeText(new Uint8Array(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('姓名,班级\n王芳,2班\n', 'utf8')])));
  check('csv utf8 bom decode', utf8bom.encoding === 'utf-8-bom' && utf8bom.text.indexOf('王芳') >= 0);
  // WPF Decode 只按 BOM 识别 UTF-16（Excel「Unicode 文本」导出带 FF FE），无 BOM 时不做 UTF-16 猜测
  const u16 = Import.decodeText(new Uint8Array(Buffer.concat([
    Buffer.from([0xff, 0xfe]), Buffer.from('姓名,x\n刘洋,y\n', 'utf16le')])));
  check('csv utf16le decode', u16.encoding === 'utf-16le' && u16.text.indexOf('刘洋') >= 0 &&
    u16.text.charCodeAt(0) !== 0xFEFF);
  // 模板带 UTF-8 BOM（Excel 直接双击不乱码），表头含「读音」列
  const tplRaw = Import.templateCsv();
  const tpl = tplRaw.replace(/^\uFEFF/, '');
  check('import template has reading column', tplRaw.charCodeAt(0) === 0xFEFF &&
    tpl.split('\n')[0] === '姓名,班级,性别,读音' &&
    tpl.indexOf('曾露,3班,女,增露') > 0 && tpl.indexOf('张伟') > 0 && /\.csv$/.test(Import.templateName()));

  // ---- 默认班级 / 屏蔽键 / JS 契约 ----
  check('block key by class+name', Block.has(['19\u0001张伟'], '19', '张伟') &&
    !Block.has(['19\u0001张伟'], '20', '张伟') && Block.has(['张伟'], '9', '张伟'));
  Block.add(['20\u0001张伟'], '19', '张伟');
  check('block legacy name replaced on upgrade', JSON.stringify(Block.add(['张伟'], '19', '张伟')) ===
    JSON.stringify(['19\u0001张伟']));
  check('key of', Key.of('19', '张伟') === '19\u0001张伟');

  const w = { LuckyBridge: null, navigator: { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/120' } };
  check('host web detect', Host.detect(w) === 'web');
  check('host android detect', Host.detect({ LuckyBridge: {}, navigator: { userAgent: 'Android' } }) === 'android');
  check('host electron detect', Host.detect({ navigator: { userAgent: 'Mozilla/5.0 Electron/28' } }) === 'electron');
  const spy = [];
  check('saveFile uses bridge base64', Host.saveFile('a.csv', '中文,x', 'text/csv',
    { saveFile: function (n, b64, m) { spy.push([n, b64, m]); return true; } }) === true &&
    spy.length === 1 && spy[0][0] === 'a.csv' && spy[0][2] === 'text/csv' &&
    Buffer.from(spy[0][1], 'base64').toString('utf8') === '中文,x' &&
    spy[0][1].indexOf('-') < 0 && spy[0][1].indexOf('_') < 0);
  check('openExternal uses bridge', Host.openExternal('https://x.test', { openExternal: function () { return true; } }) === true);
  check('no bridge -> graceful', Host.saveFile('a.csv', 'x', 'text/csv', null) === false &&
    Host.openExternal('https://x.test', null) === false);
  check('exports present', typeof app.onBack === 'function' && app.version === '1.3+27' &&
    typeof Host.client === 'string' && !!KV.isDurable);
  check('tts has local api surface', typeof TTS.hasLocal === 'function' && typeof TTS.speakSequence === 'function' &&
    typeof TTS.fetchBlob === 'function');

  if (process.argv.includes('--online')) {
    try {
      const blob = await TTS.azureTts('测试语音');
      check('azure tts blob', blob && blob.size > 1000);
    } catch (e) { check('azure tts blob (EX: ' + e.message + ')', false); }
    try {
      // 这里必须是虚构示例名：本文件随公开仓库发布，真实学生姓名属隐私红线
      await TTS.speak('张伟');
      check('tts.speak ok', true);
      const seq = await TTS.speakSequence(['张伟', '王芳']);
      check('tts.speakSequence ok', seq === undefined || true);
    } catch (e) { check('tts.speak (EX: ' + e.message + ')', false); }
  } else {
    console.log('SKIP  online TTS (use npm run test:online)');
  }

  console.log('----');
  console.log(fail === 0 ? 'ALL PASS (' + pass + ')' : fail + ' FAILURES of ' + (pass + fail));
  process.exit(fail === 0 ? 0 : 1);
})();
