// Web UI 冒烟测试（jsdom）
// 场景一：纯浏览器（file:// 源，localStorage 被拒 → KV 内存兜底）
// 场景二：Android 客户端（有 LuckyBridge，http:// 源，默认班级已存）
const { JSDOM } = require('jsdom');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const pakoSrc = fs.readFileSync(path.join(__dirname, 'pako.min.js'), 'utf8');
const readingSrc = fs.readFileSync(path.join(__dirname, 'reading-data.js'), 'utf8');
const appSrc = fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8');

let pass = 0, fail = 0;
function check(name, ok) { console.log((ok ? 'PASS  ' : 'FAIL  ') + name); ok ? pass++ : fail++; }
function click(el) { el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true })); }
function pickTab(doc, text) {
  const tabs = doc.querySelectorAll('.tab');
  for (let i = 0; i < tabs.length; i++) if (tabs[i].textContent.indexOf(text) >= 0) click(tabs[i]);
}

// ---- 静态接线检查（不依赖运行时）----
const ord = ['pako.min.js', 'reading-data.js', 'app.js'].map((s) => html.indexOf('<script src="' + s));
check('index.html loads reading-data before app.js', ord[0] >= 0 && ord[1] >= 0 && ord[2] >= 0 &&
  ord[0] < ord[1] && ord[1] < ord[2]);
check('index.html viewport-fit + safe area', /viewport-fit=cover/.test(html) && /env\(safe-area-inset-/.test(html));
check('index.html has 3 theme palettes', /data-theme="sage"/.test(html) && /data-theme="mist"/.test(html) &&
  /data-theme="ink"/.test(html));
check('ball css size matches app.js ball.size', /width:\s*56px/.test(html) && /size:\s*56/.test(appSrc));
check('app.js keeps single-line demo DEFAULT_DATA',
  (appSrc.match(/^  var DEFAULT_DATA = \{.*\};$/gm) || []).length === 1);

const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'file:///tmp/index.html', pretendToBeVisual: true });
const w = dom.window;
w.confirm = () => true;
w.alert = () => {};
w.fetch = () => Promise.reject(new Error('Offline UI test'));
try { w.eval(pakoSrc); } catch (e) { console.log('pako eval fail', e.message); process.exit(1); }
try { w.eval(readingSrc); } catch (e) { console.log('reading-data eval fail', e.message); process.exit(1); }
check('reading map global ready', !!w.LUCKY_READING_MAP && Object.keys(w.LUCKY_READING_MAP).length > 100);
try { w.eval(appSrc); } catch (e) { console.log('app eval fail', e.message); process.exit(1); }

const doc = w.document;
const lp = w.LuckyPicker;

setTimeout(() => {
  // 1) 班级选择模态框
  check('class modal shown', !!doc.querySelector('.class-grid .btn'));
  const classBtns = doc.querySelectorAll('.class-grid .btn');
  check('class buttons >= 3', classBtns.length >= 3);
  check('class modal offers default-class checkbox', !!doc.getElementById('setDefCls'));
  // 2) 选择班级
  classBtns[0].dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  check('main rendered', !!doc.getElementById('pickBtn'));
  check('class select populated', doc.querySelectorAll('#classSelect option').length >= 3);
  // 主界面完整性：innerHTML 拼接一旦被截断（如漏写 +），筛选/抽取区会全部丢失
  check('main fully built', !!doc.getElementById('classSelect') && !!doc.getElementById('pickBtn') &&
    !!doc.getElementById('blockInput') && !!doc.getElementById('voiceBadge'));
  // 「下载客户端」按钮必须在 banner 中渲染出来
  const dlLink = doc.querySelector('.banner a.btn-blue[href*="lr.yibianhui.cn"]');
  check('download btn in banner', !!dlLink);
  check('history + theme buttons', !!doc.getElementById('btnHistory') && !!doc.getElementById('btnTheme'));
  const badge = doc.getElementById('classBadge');
  check('badge shows class', badge && badge.textContent.indexOf('当前班级') >= 0);
  // 3) 抽一人（动画后落定）
  const pn = doc.getElementById('pickedName');
  doc.getElementById('pickBtn').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
  setTimeout(() => {
    check('picked name set', pn && pn.textContent.length > 0 && pn.textContent !== '——');
    // 4) 连抽五人
    doc.getElementById('multiBtn').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
    setTimeout(() => {
      const chips = doc.querySelectorAll('#multiNames .chip');
      check('multi chips = 5', chips.length === 5);
      // 5) 屏蔽
      const inp = doc.getElementById('blockInput');
      // 从 select 找班级后读取？简化：直接屏蔽“不存在的名字”应提示
      inp.value = '不存在的学生XYZ';
      doc.getElementById('addBlockBtn').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      check('unknown block hint', doc.getElementById('hint').textContent.indexOf('未找到') >= 0);
      // 5b) 按「班级 + 姓名」屏蔽：tag 必须带班级，且同名不同班不误伤
      const firstName = chips[0].textContent;
      inp.value = firstName;
      click(doc.getElementById('addBlockBtn'));
      const tagText = (doc.querySelector('.blocklist-area .tag') || {}).textContent || '';
      check('block tag carries class', tagText.indexOf(firstName) >= 0 && tagText.indexOf('班') >= 0);
      const st = lp.state.students.filter((s) => s.name === firstName)[0];
      check('block key is class+name', lp.Block.has(lp.state.blocked, st.classId, st.name) &&
        !lp.Block.has(lp.state.blocked, '9999', st.name));
      check('blocked student leaves the pool', lp.state.pool.filter(
        (s) => s.name === st.name && s.classId === st.classId).length === 0);
      // 解除屏蔽（× 按钮）
      click(doc.querySelector('.blocklist-area .tag button'));
      check('unblock returns student to pool', lp.state.pool.filter(
        (s) => s.name === st.name && s.classId === st.classId).length === 1);
      // 6) 名单管理
      doc.getElementById('btnEditor').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
      check('editor opened', !!doc.getElementById('stuBody'));
      const rows = doc.querySelectorAll('#stuBody tr');
      check('editor rows = demo roster', rows.length === 50);
      const ths = Array.prototype.map.call(doc.querySelectorAll('#stuGrid thead th'), (t) => t.textContent);
      check('editor has reading column', ths.indexOf('读音') >= 0);
      check('editor offers template + reading slots', !!doc.getElementById('tplBtn') &&
        doc.querySelectorAll('[data-read]').length > 0);
      // 名单变更后表格必须重绘（修：改完不刷新）
      click(doc.getElementById('addRow'));
      check('add row re-renders grid', doc.querySelectorAll('#stuBody tr').length === rows.length + 1);
      const boxes = doc.querySelectorAll('#stuBody .sel');
      boxes[boxes.length - 1].checked = true;
      click(doc.getElementById('delRow'));
      check('del row re-renders grid', doc.querySelectorAll('#stuBody tr').length === rows.length);
      click(doc.getElementById('saveBtn'));
      check('save reports storage truth', !!doc.querySelector('.ed-note'));
      // 「设置读音」弹窗：候选取自多音字表（reading-data.js），保存后写 reading 并长度一致
      const rdBtn = doc.querySelector('[data-read]');
      const rdIdx = parseInt(rdBtn.getAttribute('data-read'), 10);
      const rdName = lp.state.students[rdIdx].name;
      click(rdBtn);
      check('reading dialog opened', !!doc.getElementById('rdPrev') && !!doc.getElementById('rdOk'));
      const sel = doc.querySelector('[data-slot]');
      const opt = Array.prototype.filter.call(sel.options, (o) => o.value)[0];
      sel.value = opt.value;
      sel.dispatchEvent(new w.Event('change', { bubbles: true }));
      check('reading preview follows pick',
        doc.getElementById('rdPrev').textContent.indexOf(opt.value) >= 0);
      click(doc.getElementById('rdOk'));
      const saved = lp.state.students[rdIdx].reading;
      check('reading saved with same length', !!saved &&
        lp.Reading.chars(saved).length === lp.Reading.chars(rdName).length && saved !== rdName);
      check('reading used for speech', lp.Reading.spoken(lp.state.students[rdIdx]) === saved);
      check('reading dialog closed', !doc.getElementById('rdOk'));
      click(doc.querySelector('[data-read]'));
      click(doc.getElementById('rdClear'));
      check('clear reading falls back to name', !lp.state.students[rdIdx].reading &&
        lp.Reading.spoken(lp.state.students[rdIdx]) === rdName);
      // 7) 设置页
      pickTab(doc, '语音设置');
      check('settings tab', !!doc.getElementById('srcSel') && !!doc.getElementById('voiceSel'));
      check('settings offers default class + theme', !!doc.getElementById('defClassSel') &&
        !!doc.getElementById('themeSel') && !!doc.getElementById('openHist'));
      check('settings states local tts availability',
        doc.getElementById('tabBody').textContent.indexOf('浏览器语音') >= 0);
      // 8) 悬浮球：默认创建、设置里可开关、单击可抽取
      const ball = doc.getElementById('lp-ball');
      check('ball created', !!ball);
      check('ball toggle in settings', !!doc.getElementById('swBall'));
      if (ball) {
        ball.dispatchEvent(new w.MouseEvent('pointerdown', { bubbles: true }));
        ball.dispatchEvent(new w.MouseEvent('pointerup', { bubbles: true }));
      }
      setTimeout(function () {
        check('ball click picks', doc.getElementById('pickedName').textContent !== '——');
        // 8b) 长按/右键菜单：含「抽选记录」，且重复打开不累积
        ball.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
        const items = doc.querySelectorAll('#lpBallMenu .lp-ball-item');
        check('ball menu items', items.length === 6 &&
          doc.getElementById('lpBallMenu').textContent.indexOf('抽选记录') >= 0);
        setTimeout(function () {
          // 外部点击关闭（监听器在下一轮 tick 注册），关闭后再开不应累积第二份菜单
          click(doc.getElementById('app'));
          check('ball menu closed by outside click', !doc.getElementById('lpBallMenu'));
          ball.dispatchEvent(new w.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
          check('ball menu reopens singly',
            doc.querySelectorAll('#lpBallMenu').length === 1 &&
            doc.querySelectorAll('#lpBallMenu .lp-ball-item').length === 6);
          check('onBack closes ball menu', lp.onBack() === true && !doc.getElementById('lpBallMenu'));
          phase9();
        }, 60);
      }, 1200);
    }, 1200);
  }, 1200);
}, 300);

// ---- 9) 记录 / 统计 / 主题 / JS 契约（浏览器场景）----
function phase9() {
  const hist = lp.History.load();
  check('draws recorded', hist.length === 3 && hist[0].names.length >= 1);
  check('multi entry text', hist.filter((e) => e.names.length === 5).length === 1 &&
    hist.filter((e) => e.names.length === 5)[0].text.indexOf('连抽： ') === 0);
  const entries = lp.Stats.load();
  const total = entries.reduce((a, b) => a + b.count, 0);
  check('stats counts every person once per draw', total === hist.reduce((a, b) => a + b.names.length, 0));
  const allRows = lp.Stats.rows(lp.state.students, '', (id) => id);
  const drawnSlots = hist.reduce((a, b) => a + b.names.length, 0);
  check('stats keeps zero-count roster people', allRows.length === lp.state.students.length &&
    allRows.filter((r) => r.count === 0).length > 0 &&
    allRows.filter((r) => r.count > 0).length <= drawnSlots);

  click(doc.getElementById('btnHistory'));
  const hBody = doc.getElementById('hBody');
  check('history window opened', !!hBody && hBody.textContent.indexOf('保留最近 500 条') >= 0);
  check('history actions', !!doc.getElementById('hCsv') && !!doc.getElementById('hCopy') &&
    !!doc.getElementById('hClear'));
  // 清空记录不动统计（在「抽选记录」tab 上操作）
  const before = lp.Stats.load().reduce((a, b) => a + b.count, 0);
  click(doc.getElementById('hClear'));
  check('clear history keeps stats', lp.History.load().length === 0 &&
    lp.Stats.load().reduce((a, b) => a + b.count, 0) === before);
  check('clear history note', doc.querySelector('#hBody .ed-note').textContent.indexOf('次数统计保留') >= 0);
  pickTab(doc, '次数统计');
  check('stats tab rendered', !!doc.getElementById('stFilter') && !!doc.getElementById('stCsv') &&
    !!doc.getElementById('stReset'));
  check('stats tab rows = roster people', doc.querySelectorAll('#hBody tbody tr').length ===
    lp.Stats.rows(lp.state.students, '', (id) => id).length);
  check('stats tab survives cleared records',
    doc.getElementById('hBody').textContent.indexOf('累计 ' + before + ' 人次') >= 0);
  check('stats tab explains independence', hBody.textContent.indexOf('不受「最近 500 条」记录上限影响') >= 0);

  // 关掉编辑器弹层，保证后面的 onBack 断言针对当前弹层
  if (doc.getElementById('closeBtn')) click(doc.getElementById('closeBtn'));
  check('editor closed', !doc.getElementById('stuGrid'));

  // onBack：弹层开着 → true 并关掉；没有弹层 → false
  check('onBack closes top overlay', lp.onBack() === true && !doc.getElementById('hBody'));
  check('onBack false when nothing to close', lp.onBack() === false);

  // 主题：三套配色，即时生效 + 持久化
  click(doc.getElementById('btnTheme'));
  const tItems = doc.querySelectorAll('.theme-item');
  check('theme menu offers 3 palettes', tItems.length === 3);
  click(tItems[1]);
  check('theme applies immediately', doc.documentElement.getAttribute('data-theme') === 'mist' &&
    lp.Theme.current === 'mist');
  check('theme selection marked', tItems[1].classList.contains('on') && !tItems[0].classList.contains('on'));
  check('theme persisted via KV', lp.Theme.load() === 'mist');
  check('onBack closes theme menu', lp.onBack() === true && !doc.querySelector('.theme-item') &&
    lp.onBack() === false);

  // 客户端判定契约
  check('Host.detect contract', lp.Host.detect({ hasBridge: true }) === 'android' &&
    lp.Host.detect({ hasBridge: false, userAgent: 'x Electron/28.0.0 y' }) === 'electron' &&
    lp.Host.detect({ hasBridge: false, userAgent: 'Mozilla/5.0' }) === 'web');
  check('browser client label', lp.client === 'web');
  check('version label', lp.version === '1.3+27');
  check('sub line shows version', doc.querySelector('.sub').textContent.indexOf('1.3+27') >= 0);
  check('storage gap surfaced honestly', typeof lp.state.storageOk === 'boolean' &&
    lp.state.storageOk === lp.KV.available() &&
    doc.querySelector('.note').textContent.indexOf(
      lp.state.storageOk ? '保存在本机浏览器' : '禁用本地存储') >= 0);

  // 9x) 底部下载条遮挡：网页版必须预留等高空间，客户端隐藏该条时不预留
  const reserved = /^body\.dl-space\s*\{[^}]*padding-bottom:\s*calc\((\d+)px/m.exec(html);
  const reservedMobile = /max-width:\s*520px[^{]*\{[^@]*?body\.dl-space\s*\{[^}]*padding-bottom:\s*calc\((\d+)px/.exec(html);
  check('index.html reserves bottom space for the fixed download bar',
    !!reserved && Number(reserved[1]) >= 70 && !!reservedMobile && Number(reservedMobile[1]) >= 60);
  check('body gets dl-space while the bar is visible', doc.body.classList.contains('dl-space'));

  // 9y) 随机编号（对齐 wpf/MainWindow.OnRandomNumber）：入口 + 弹窗默认值 + 非法入参 + 落定与记录口径
  const alerts = [];
  w.alert = (m) => { alerts.push(String(m)); };
  check('number button rendered next to pick buttons', !!doc.getElementById('numBtn') &&
    doc.getElementById('numBtn').parentNode.className.indexOf('action-row') >= 0);
  click(doc.getElementById('numBtn'));
  check('number dialog opens', !!doc.getElementById('numGo') && !!doc.getElementById('numLo') &&
    !!doc.getElementById('numHi') && !!doc.getElementById('numNoRepeat'));
  check('number dialog defaults to 1~50 with no-repeat on', doc.getElementById('numLo').value === '1' &&
    doc.getElementById('numHi').value === '50' && doc.getElementById('numNoRepeat').checked === true);
  doc.getElementById('numLo').value = 'abc';
  click(doc.getElementById('numGo'));
  check('invalid range warns and keeps the dialog', alerts.length === 1 &&
    /有效的数字范围/.test(alerts[0]) && !!doc.getElementById('numGo') && lp.History.load().length === 0);
  check('onBack closes number dialog', lp.onBack() === true && !doc.getElementById('numGo') &&
    lp.onBack() === false);
  const statsBeforeNumber = lp.Stats.load().reduce((a, b) => a + b.count, 0);
  click(doc.getElementById('numBtn'));
  doc.getElementById('numLo').value = '7';      // 故意反着填：WPF 语义是自动交换
  doc.getElementById('numHi').value = '3';
  click(doc.getElementById('numGo'));
  const numText = doc.getElementById('pickedName').textContent;
  const numHint = doc.getElementById('hint').textContent;
  const numEntry = lp.History.load()[0];
  check('number lands in swapped range 3~7', /^\d+$/.test(numText) && Number(numText) >= 3 && Number(numText) <= 7);
  check('number hint matches wpf wording', numHint === '√ 已生成编号：' + numText + '（范围 3 ~ 7）');
  check('number clears multi chips', doc.querySelectorAll('#multiNames .chip').length === 0);
  check('number dialog closed after generate', !doc.getElementById('numGo'));
  check('number writes a record with empty names', !!numEntry && numEntry.names.length === 0 &&
    numEntry.text === '编号：' + numText + '（范围 3~7）' && numEntry.classId === lp.state.classId);
  check('number excluded from per-person stats',
    lp.Stats.load().reduce((a, b) => a + b.count, 0) === statsBeforeNumber);
  check('history tab shows the number row with zero people', (function () {
    click(doc.getElementById('btnHistory'));
    const wrap = doc.querySelector('#hBody .hist-wrap');
    const tr = wrap && wrap.querySelector('tbody tr');
    const cells = tr ? Array.prototype.map.call(tr.querySelectorAll('td'), (t) => t.textContent) : [];
    const ok = cells.length === 4 && cells[2] === '0' &&
      cells[3] === '编号：' + numText + '（范围 3~7）';
    click(doc.getElementById('hClose'));
    return ok;
  })());
  click(doc.getElementById('numBtn'));
  doc.getElementById('numLo').value = '1';
  doc.getElementById('numHi').value = '2';
  click(doc.getElementById('numGo'));
  const second = doc.getElementById('pickedName').textContent;
  click(doc.getElementById('numBtn'));
  doc.getElementById('numLo').value = '1';
  doc.getElementById('numHi').value = '2';
  click(doc.getElementById('numGo'));
  const third = doc.getElementById('pickedName').textContent;
  check('no-repeat numbers do not collide inside a range',
    second !== third && ['1', '2'].indexOf(second) >= 0 && ['1', '2'].indexOf(third) >= 0);

  // 9z) 浏览器导出后必须摘掉临时 <a download>（只 revoke 会残留节点）
  const anchorBefore = doc.querySelectorAll('a[download]').length;
  const revoked = [];
  w.URL.createObjectURL = () => 'blob:smoke';
  w.URL.revokeObjectURL = (u) => { revoked.push(u); };
  const savedOk = lp.Host.saveFile('smoke.txt', 'hello', 'text/plain', null);
  check('browser saveFile appends a download anchor', savedOk === true &&
    doc.querySelectorAll('a[download]').length === anchorBefore + 1);
  setTimeout(() => {
    check('browser saveFile revokes url', revoked.length === 1 && revoked[0] === 'blob:smoke');
    check('browser saveFile removes the anchor node',
      doc.querySelectorAll('a[download]').length === anchorBefore);
    // 导入用的 file input 必须挂在 DOM 上（未 attach 的 input 在部分 Android WebView 不弹选择器）
    click(doc.getElementById('btnEditor'));
    click(doc.getElementById('impBtn'));
    const imp = doc.getElementById('importFile');
    check('import input is mounted in the DOM', !!imp && imp.parentNode === doc.body &&
      imp.type === 'file' && /\.xlsx/.test(imp.accept));
    check('import input reused without stacking listeners', (function () {
      click(doc.getElementById('impBtn'));
      return doc.querySelectorAll('#importFile').length === 1 && doc.getElementById('importFile') === imp &&
        typeof imp.onchange === 'function';
    })());
    if (doc.getElementById('closeBtn')) click(doc.getElementById('closeBtn'));
    clientScene();
  }, 2300);
}

// ---- 10) Android 客户端场景：下载条隐藏、桥接导出/外链、默认班级直接进入、示例数据不复活 ----
function clientScene() {
  const seed = {
    seeded: true,
    classes: { '7': '测试班' },
    students: [{ name: '张伟', classId: '7', gender: '男' }, { name: '王芳', classId: '7', gender: '女' }],
    gender: '', noRepeat: false, blocked: [], defaultClassId: '7'
  };
  const saved = new JSDOM(html, {
    runScripts: 'outside-only', url: 'http://localhost/', userAgent: 'LuckyPickerAndroid WebView/5.0',
    pretendToBeVisual: true
  });
  const w2 = saved.window;
  w2.localStorage.setItem('lucky_picker_v1', JSON.stringify(seed));
  const calls = { save: [], ext: [], boot: [] };
  w2.LuckyBridge = {
    isBootEnabled: () => '1',
    setBootEnabled: (v) => { calls.boot.push(v); },
    saveFile: (name, b64, mime) => { calls.save.push({ name, b64, mime }); return true; },
    openExternal: (u) => { calls.ext.push(u); return true; }
  };
  w2.confirm = () => true;
  w2.alert = () => {};
  w2.fetch = () => Promise.reject(new Error('Offline UI test'));
  w2.eval(pakoSrc);
  w2.eval(readingSrc);
  w2.eval(appSrc);
  const d2 = w2.document;
  const lp2 = w2.LuckyPicker;

  setTimeout(() => {
    check('bridge => client android', lp2.client === 'android');
    check('saved roster not overwritten by demo data', lp2.state.students.length === 2 &&
      lp2.state.seeded === true &&
      lp2.state.students.map((s) => s.name).indexOf('曾露') < 0);
    check('default class enters directly', lp2.state.classId === '7' && !d2.querySelector('.class-grid'));
    check('download bar hidden in client',
      d2.querySelector('.dl-bar').style.display === 'none' && !d2.getElementById('bannerDl'));
    check('client keeps normal bottom padding', !d2.body.classList.contains('dl-space'));
    check('durable storage reported', lp2.state.storageOk === true);
    click(d2.getElementById('pickBtn'));
    setTimeout(() => {
      check('history persisted to localStorage',
        !!w2.localStorage.getItem('lucky_picker_history_v1') &&
        JSON.parse(w2.localStorage.getItem('lucky_picker_history_v1')).length === 1);
      check('stats persisted to localStorage', !!w2.localStorage.getItem('lucky_picker_stats_v1'));
      // 外链统一走桥
      click(d2.getElementById('dlLink'));
      check('openExternal via bridge', calls.ext.length === 1 &&
        calls.ext[0] === 'https://lr.yibianhui.cn/');
      // 导出走桥，标准 base64
      click(d2.getElementById('btnEditor'));
      click(d2.getElementById('expBtn'));
      const c = calls.save[0];
      check('saveFile via bridge', !!c && c.name === 'students.json' && /^application\/json/.test(c.mime));
      check('saveFile standard base64', !!c && !/[-_]/.test(c.b64) &&
        JSON.parse(Buffer.from(c.b64, 'base64').toString('utf8')).students.length === 2);
      // 开机自启动只在有桥时出现
      pickTab(d2, '语音设置');
      check('boot switch via bridge', !!d2.getElementById('swBoot'));
      click(d2.getElementById('swBoot'));
      check('setBootEnabled called', calls.boot.length === 1);
      // 默认班级取消勾选即清除
      const dc = d2.getElementById('defClassSel');
      dc.value = '';
      dc.dispatchEvent(new w2.Event('change', { bubbles: true }));
      check('default class cleared', lp2.state.defaultClassId === null || lp2.state.defaultClassId === '');
      check('bridge without saveFile degrades silently', (function () {
        var bare = { isBootEnabled: function () { return '0'; } };
        try { return typeof lp2.Host.saveFile('x.txt', 'hi', 'text/plain', bare) === 'boolean'; }
        catch (e) { return false; }
      })());
      console.log('----');
      console.log(fail === 0 ? 'ALL PASS (' + pass + ')' : fail + ' FAILURES of ' + (pass + fail));
      process.exit(fail === 0 ? 0 : 1);
    }, 1400);
  }, 300);
}
