/* スタンプメーカー（LINE 用と Messenger 用）— 画面側（依存なし） */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function api(url, opts) { return fetch(url, opts).then(function (r) { return r.json(); }); }
  function postJSON(url, body) { return api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) }); }
  function del(url) { return api(url, { method: 'DELETE' }); }
  function fmtDate(t) { var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
  function z2(n) { return String(n).padStart(2, '0'); }
  function ic(name) { return '<svg class="ic"><use href="#i-' + name + '"/></svg>'; }

  // 画面の下に短いお知らせを出す（alert のかわり）
  var toastTimer = null;
  function toast(msg, warn) {
    var t = $('toast');
    t.textContent = msg; t.classList.toggle('warn', !!warn); t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.add('hidden'); }, 4000);
  }
  // 消すボタンは 2 回押しで消す（confirm のかわり）。1 回目で「本当に消す」に変わり、4 秒で元に戻る
  function armDelete(btn, run) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      if (btn.dataset.armed) { run(); return; }
      var old = btn.innerHTML;
      btn.dataset.armed = '1'; btn.innerHTML = ic('trash') + '本当に消す';
      setTimeout(function () { if (btn.isConnected) { delete btn.dataset.armed; btn.innerHTML = old; } }, 4000);
    });
  }

  // ---------- ライセンス ----------
  var license = { mode: 'free' };
  function isFree() { return license.mode !== 'member' && license.mode !== 'full'; }
  function loadLicense() {
    return api('/api/license').then(function (d) {
      license = d;
      var b = $('license-banner');
      // 会員でないときは、いつも上に「会員専用」の案内を出す（作ったものを見る・保存する・消すはできる）
      b.textContent = isFree() ? '' : (d.message || '');
      b.classList.toggle('member', !isFree());
      b.classList.toggle('hidden', isFree() || !d.message);
      $('activate-panel').classList.toggle('hidden', !isFree());
      if (d.joinUrl) $('activate-join').href = d.joinUrl;
    }).catch(function () {});
  }
  $('activate-btn').addEventListener('click', function () {
    var email = ($('activate-email').value || '').trim();
    if (!email) return;
    var msg = $('activate-msg');
    msg.textContent = '確かめています'; msg.classList.remove('hidden');
    postJSON('/api/activate', { email: email }).then(function (d) {
      msg.textContent = d.message || (d.activated ? '認証しました' : '認証できませんでした');
      if (d.activated) loadLicense();
    });
  });

  // ---------- タブと段階 ----------
  var views = ['make', 'list', 'detail', 'chars', 'settings'];
  var viewNow = 'make', detailStage = 2;
  function showView(name) {
    viewNow = name;
    views.forEach(function (v) { $('view-' + v).classList.toggle('hidden', v !== name); });
    document.querySelectorAll('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.view === name || (name === 'detail' && t.dataset.view === 'list')); });
    if (name === 'list') loadSets();
    if (name === 'chars') loadChars();
    if (name === 'settings') loadConfig();
    if (name !== 'detail') currentSet = null;
    renderStages();
    window.scrollTo(0, 0);
  }
  // いまどの段階か: 1 絵を入れる → 2 作る → 3 保存して使う
  function renderStages() {
    var box = $('stages');
    var show = viewNow === 'make' || viewNow === 'detail';
    box.classList.toggle('hidden', !show);
    if (!show) return;
    var n = viewNow === 'detail' ? detailStage : (picked.length ? 2 : 1);
    box.querySelectorAll('li').forEach(function (li) {
      var s = parseInt(li.dataset.stage, 10);
      li.classList.toggle('now', s === n); li.classList.toggle('past', s < n);
    });
  }
  document.querySelectorAll('.tab').forEach(function (t) { t.addEventListener('click', function () { showView(t.dataset.view); }); });
  $('btn-back').addEventListener('click', function () { showView('list'); });

  // ---------- 設定・準備 ----------
  var specs = {}, config = {}, characters = [], textLimits = { title: 40, description: 160 };
  function loadConfig() {
    return api('/api/config').then(function (d) {
      config = d.config || {};
      specs = d.specs || {};
      characters = d.characters || [];
      textLimits = d.textLimits || textLimits;
      $('s-datadir').value = config.dataDir || '';
      $('s-creator').value = config.creatorName || '';
      $('s-copyright').value = config.copyright || '';
      $('s-workurl').value = config.workUrl || '';
      $('s-reviewnote').value = config.reviewNote || '';
      $('s-batch').value = config.batchSize || '5';
      $('s-parallel').value = config.parallel || '2';
      $('s-check').value = config.checkImages || '1';
      $('s-model').value = config.codexModel || '';
      renderEnv(d.env || {});
      renderDest();
      renderCharPick();
      $('spec-list').innerHTML = Object.keys(specs).map(function (k) {
        var s = specs[k];
        return '<li><b>' + esc(s.label) + '</b>　' + esc(s.counts.join(' / ')) + ' 個・' + s.size.w + 'x' + s.size.h + 'px' + (s.dest === 'messenger' ? '（透明）と、白い背景の 1024px' : ' 以内') + (s.animated ? '・5〜20 コマ・最大 4 秒' : '') + '</li>';
      }).join('') + '<li><b>LINE 共通</b>　メイン画像 240x240・タブ画像 96x74・背景は透明・1 個 1MB 以下</li>';
    });
  }
  function renderEnv(env) {
    $('env-check').innerHTML = '<div class="env-row"><span class="' + (env.codex ? 'ok' : 'ng') + '">' + ic(env.codex ? 'check' : 'x') + '</span><span>Codex（絵とセリフを作る AI）' +
      (env.codex ? '<br>使えます' : '<br><span class="note">見つかりません。Codex を入れて、ログインしてください。</span>') + '</span></div>';
    var warn = $('env-warning');
    if (!env.codex) { warn.textContent = 'Codex が見つかりません。作るには Codex（ChatGPT の有料プラン）が必要です。'; warn.classList.remove('hidden'); }
    else warn.classList.add('hidden');
  }
  $('btn-save-settings').addEventListener('click', function () {
    postJSON('/api/config', { dataDir: $('s-datadir').value, creatorName: $('s-creator').value, copyright: $('s-copyright').value, workUrl: $('s-workurl').value, reviewNote: $('s-reviewnote').value, batchSize: $('s-batch').value, parallel: $('s-parallel').value, checkImages: $('s-check').value, codexModel: $('s-model').value })
      .then(function (d) { $('settings-msg').textContent = d.ok ? '保存しました' : (d.error || '保存できませんでした'); if (d.ok) { config = d.config; $('s-datadir').value = config.dataDir || ''; renderEnv(d.env || {}); } });
  });
  $('btn-open-data').addEventListener('click', function () { postJSON('/api/open-data-dir'); });
  $('btn-open-data-list').addEventListener('click', function () { postJSON('/api/open-data-dir'); });

  // ---------- キャラクター ----------
  var picked = [];
  function charCard(c, on, plain) {
    // 選ぶ画面では押せるカード（ボタン）、一覧では押せない入れ物
    var tag = plain ? 'div' : 'button';
    return '<' + tag + (plain ? '' : ' type="button"') + ' class="char-card' + (plain ? ' plain' : '') + (on ? ' on' : '') + '" data-id="' + esc(c.id) + '">' +
      (plain ? '' : '<span class="pick-mark">' + ic('check') + '</span>') +
      '<img src="' + esc(c.image) + '" alt="">' +
      '<span class="cn">' + esc(c.name) + '</span>' +
      (plain && c.description ? '<span class="cd">' + esc(c.description) + '</span>' : '') +
      (plain ? (c.bundled ? '<span class="tag">見本</span>' : '<button type="button" class="ghost small danger del-char" data-id="' + esc(c.id) + '">' + ic('trash') + '消す</button>') : '') +
      '</' + tag + '>';
  }
  function renderCharPick() {
    var box = $('char-pick');
    // 自分で入れたキャラクターを前に、見本を後ろに並べる
    var mine = characters.filter(function (c) { return !c.bundled; }), samples = characters.filter(function (c) { return c.bundled; });
    box.innerHTML = '<button type="button" class="char-card add" id="btn-open-add">' + ic('plus') + '<span class="cn">絵を入れる</span></button>' +
      mine.concat(samples).map(function (c) { return charCard(c, picked.indexOf(c.id) >= 0, false); }).join('');
    box.querySelectorAll('.char-card[data-id]').forEach(function (el) {
      el.addEventListener('click', function () {
        var id = el.dataset.id, i = picked.indexOf(id);
        if (i >= 0) picked.splice(i, 1); else { if (picked.length >= 20) picked.shift(); picked.push(id); }
        renderCharPick();
      });
    });
    $('btn-open-add').addEventListener('click', function () { openAdd(true); });
    renderStages();
  }
  function loadChars() {
    return api('/api/characters').then(function (d) {
      characters = d.characters || [];
      picked = picked.filter(function (id) { return characters.some(function (c) { return c.id === id; }); });
      var box = $('char-list');
      box.innerHTML = characters.map(function (c) { return charCard(c, false, true); }).join('');
      box.querySelectorAll('.del-char').forEach(function (b) {
        armDelete(b, function () { del('/api/characters/' + encodeURIComponent(b.dataset.id)).then(loadChars); });
      });
      renderCharPick();
    });
  }
  // 絵を入れる: 画像は「画像を選ぶ」ボタンで選ぶ（場所を文字で打たせない）
  var pickedImage = '';
  function openAdd(open) {
    $('add-panel').classList.toggle('hidden', !open);
    if (open) $('add-panel').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  function resetAdd() {
    $('c-name').value = ''; $('c-desc').value = ''; $('c-speech').value = ''; pickedImage = ''; $('c-file').value = '';
    $('c-preview').classList.add('hidden'); $('c-file-name').textContent = 'PNG を 1 枚'; $('char-msg').textContent = '';
  }
  $('c-pick').addEventListener('click', function () { $('c-file').click(); });
  $('c-file').addEventListener('change', function () {
    var f = $('c-file').files[0];
    if (!f) return;
    if (f.type !== 'image/png') { $('char-msg').textContent = 'PNG の画像を選んでください'; return; }
    var r = new FileReader();
    r.onload = function () {
      pickedImage = String(r.result);
      $('c-preview').src = pickedImage; $('c-preview').classList.remove('hidden');
      $('c-file-name').textContent = '選びました';
      $('char-msg').textContent = '';
    };
    r.readAsDataURL(f);
  });
  $('btn-add-char').addEventListener('click', function () {
    if (!pickedImage) { $('char-msg').textContent = '画像を選んでください'; return; }
    if (!($('c-name').value || '').trim()) { $('char-msg').textContent = '名前を入れてください'; return; }
    var body = { name: $('c-name').value, imageData: pickedImage, description: $('c-desc').value, speech: $('c-speech').value };
    $('char-msg').textContent = '登録しています';
    postJSON('/api/characters', body).then(function (d) {
      if (!d.ok) { $('char-msg').textContent = d.error || '登録できませんでした'; return; }
      // 登録したキャラクターを、そのまま選んだ状態にする
      picked = [d.character.id];
      resetAdd(); openAdd(false);
      loadChars().then(function () { toast('登録しました'); });
    });
  });
  $('btn-add-cancel').addEventListener('click', function () { resetAdd(); openAdd(false); });
  $('btn-goto-add').addEventListener('click', function () { showView('make'); openAdd(true); });

  // ---------- どこで使う（出し先）・種類・個数 ----------
  // 出し先: line（LINE Creators Market に出す）/ messenger（Messenger のトークで使う）
  var dest = 'line', lineKind = 'static', count = 0, autoTouched = false;
  try { if (localStorage.getItem('stamp-dest') === 'messenger') dest = 'messenger'; } catch (e) {}
  function kindNow() { return dest === 'messenger' ? 'messenger' : lineKind; }
  // 画面に出す短い名前とアイコン（LINE の種類）
  var KIND_NAMES = { static: ['スタンプ', 'smile'], big: ['BIG', 'big'], message: ['メッセージ', 'msg'], animation: ['動くスタンプ', 'film'], emoji: ['絵文字', 'emoji'] };
  function countNote(k, n) {
    if (k === 'messenger') return { 8: 'おためし', 16: 'おすすめ' }[n] || '';
    if (k === 'animation') return n === 16 ? 'おすすめ' : '';
    return n === 32 ? 'おすすめ' : n === 8 ? 'おためし' : '';
  }
  function defaultCount(k) { return k === 'messenger' ? 8 : k === 'animation' ? 16 : k === 'emoji' ? 24 : 32; }
  function renderDest() {
    document.querySelectorAll('#dest-grid .dest').forEach(function (b) { b.classList.toggle('on', b.dataset.dest === dest); });
    if (!Object.keys(specs).length) return;
    var k = kindNow(), s = specs[k];
    // 種類を選ぶのは LINE だけ（Messenger は 1 種類）
    var box = $('kind-grid');
    box.classList.toggle('hidden', dest !== 'line');
    $('kind-title').textContent = dest === 'line' ? '種類と個数' : '個数';
    box.innerHTML = Object.keys(specs).filter(function (x) { return specs[x].dest === 'line'; }).map(function (x) {
      var n = KIND_NAMES[x] || [specs[x].short, 'smile'];
      return '<button type="button" class="kind' + (x === lineKind ? ' active' : '') + '" data-kind="' + x + '">' + ic(n[1]) + '<span class="kn">' + esc(n[0]) + '</span></button>';
    }).join('');
    box.querySelectorAll('.kind').forEach(function (b) { b.addEventListener('click', function () { lineKind = b.dataset.kind; count = 0; renderDest(); }); });
    if (s.counts.indexOf(count) < 0) count = defaultCount(k);
    var cg = $('count-grid');
    cg.innerHTML = s.counts.map(function (n) {
      return '<button type="button" class="count' + (n === count ? ' active' : '') + '" data-n="' + n + '"><b>' + n + '<small>個</small></b><span>' + countNote(k, n) + '</span></button>';
    }).join('');
    cg.querySelectorAll('.count').forEach(function (b) { b.addEventListener('click', function () { count = parseInt(b.dataset.n, 10); renderDest(); }); });
    $('kind-hint').textContent = s.hint;
    $('f-frames-wrap').classList.toggle('hidden', !s.animated);
    $('f-textmode').disabled = k === 'emoji';
    // 進め方のおすすめ: LINE は「セリフを見てから描く」、Messenger は「最後まで一気に作る」（自分で変えたらそのまま）
    if (!autoTouched) $('f-auto').value = dest === 'messenger' ? 'auto' : 'plan';
    $('btn-submit-label').textContent = $('f-auto').value === 'auto' ? 'スタンプを作る' : 'セリフを考える';
  }
  document.querySelectorAll('#dest-grid .dest').forEach(function (b) {
    b.addEventListener('click', function () {
      dest = b.dataset.dest; count = 0;
      try { localStorage.setItem('stamp-dest', dest); } catch (e) {}
      renderDest();
    });
  });
  document.querySelectorAll('#theme-chips .chip').forEach(function (b) { b.addEventListener('click', function () { $('f-theme').value = b.dataset.v; }); });

  // ---------- 作る ----------
  $('btn-submit').addEventListener('click', function () {
    if (!picked.length) { toast('キャラクターを選んでください', true); $('char-pick').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    var auto = $('f-auto').value === 'auto';
    var body = {
      kind: kindNow(), count: count, characterIds: picked, auto: auto,
      brief: { title: $('f-title').value, theme: $('f-theme').value, audience: $('f-audience').value, tone: $('f-tone').value, phrases: $('f-phrases').value, notes: $('f-notes').value, textMode: $('f-textmode').value, frames: $('f-frames').value },
    };
    var btn = $('btn-submit'); btn.disabled = true;
    postJSON('/api/create', body).then(function (d) {
      if (d.error) { toast(d.error, true); return; }
      $('submit-note').textContent = auto ? '1 個 1〜2 分かかります' : '2〜3 分でセリフができます';
      pollJobs(function () { var jb = $('jobs-card'); if (jb) jb.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    }).finally(function () { btn.disabled = false; });
  });
  $('f-auto').addEventListener('change', function () { autoTouched = true; $('btn-submit-label').textContent = $('f-auto').value === 'auto' ? 'スタンプを作る' : 'セリフを考える'; });

  // ---------- 進み具合 ----------
  var jobTimer = null, lastJobsJSON = '', lastJobs = [];
  function jobActive(j) { return j.stage !== 'done' && j.stage !== 'error'; }
  function jobHtml(j, withOpen) {
    return '<div class="job' + (j.stage === 'error' ? ' error' : '') + (j.stage === 'done' ? ' done' : '') + '"><div class="jrow"><div>' + (withOpen ? '<div class="jl">' + esc(j.label) + '</div>' : '') + '<div class="js">' + (jobActive(j) ? '<span class="spin"></span>' : '') + esc(j.stageLabel) + (j.detail ? ' <span class="jd">' + esc(j.detail) + '</span>' : '') + '</div></div>' +
      (withOpen && j.projectId ? '<button type="button" class="' + (j.stage === 'done' ? 'primary' : 'ghost') + ' small open-job" data-id="' + esc(j.projectId) + '">ひらく' + ic('next') + '</button>' : '') + '</div>' +
      (j.error ? '<div class="je">' + esc(j.error) + '</div>' : '') + '<div class="bar"><i style="width:' + (j.progress || 0) + '%"></i></div></div>';
  }
  function renderJobs(jobs) {
    $('jobs-card').classList.toggle('hidden', !jobs.length);
    var box = $('jobs');
    box.innerHTML = jobs.slice(0, 5).map(function (j) { return jobHtml(j, true); }).join('');
    box.querySelectorAll('.open-job').forEach(function (b) { b.addEventListener('click', function () { openSet(b.dataset.id); }); });
  }
  function pollJobs(after) {
    api('/api/jobs').then(function (d) {
      var jobs = d.jobs || [];
      var s = JSON.stringify(jobs.map(function (j) { return [j.id, j.stage, j.progress, j.detail]; }));
      if (s !== lastJobsJSON) {
        lastJobsJSON = s; lastJobs = jobs; renderJobs(jobs);
        if (currentSet) openSet(currentSet, true);
        if (!$('view-list').classList.contains('hidden')) loadSets();
      }
      if (typeof after === 'function') after();
      var active = jobs.some(jobActive);
      clearTimeout(jobTimer);
      jobTimer = setTimeout(pollJobs, active ? 3000 : 15000);
    }).catch(function () { clearTimeout(jobTimer); jobTimer = setTimeout(pollJobs, 10000); });
  }

  // ---------- 作ったもの ----------
  function destTag(d) { return '<span class="dtag ' + (d === 'messenger' ? 'messenger' : 'line') + '">' + (d === 'messenger' ? 'Messenger' : 'LINE') + '</span>'; }
  function loadSets() {
    return api('/api/sets').then(function (d) {
      var sets = d.sets || [];
      var box = $('set-list');
      if (!sets.length) { box.innerHTML = '<p class="note">まだありません。「作る」から始めます。</p>'; return; }
      box.innerHTML = sets.map(function (s) {
        var thumb = s.done ? '/files/' + encodeURIComponent(s.id) + '/stickers/' + z2(s.mainNo || 1) + '.png?t=' + s.updatedAt : '';
        var badge = s.status === 'done' ? 'done' : s.status === 'error' ? 'error' : s.status === 'running' ? 'running' : '';
        var kn = s.dest === 'messenger' ? '' : ((KIND_NAMES[s.kind] || [s.kindLabel])[0] + '・');
        return '<div class="set" data-id="' + esc(s.id) + '">' +
          '<img src="' + esc(thumb) + '" alt="" onerror="this.style.visibility=\'hidden\'">' +
          '<div><div class="st">' + esc(s.title) + '<span class="badge ' + badge + '">' + esc(s.statusLabel) + '</span></div>' +
          '<div class="sm">' + destTag(s.dest) + esc(kn) + s.done + ' / ' + s.count + ' 個・' + fmtDate(s.createdAt) + '</div></div>' +
          '<div class="sa"><button type="button" class="primary small open-set" data-id="' + esc(s.id) + '">ひらく' + ic('next') + '</button> <button type="button" class="ghost small danger del-set" data-id="' + esc(s.id) + '">' + ic('trash') + '消す</button></div></div>';
      }).join('');
      box.querySelectorAll('.open-set').forEach(function (b) { b.addEventListener('click', function () { openSet(b.dataset.id); }); });
      box.querySelectorAll('.del-set').forEach(function (b) { armDelete(b, function () { del('/api/sets/' + encodeURIComponent(b.dataset.id)).then(loadSets); }); });
    });
  }

  // ---------- 詳細 ----------
  var currentSet = null, selectedNo = null, editingPlan = false, planOpen = false;
  function openSet(id, silent) {
    if (!silent && currentSet !== id) { selectedNo = null; editingPlan = false; planOpen = false; }
    currentSet = id;
    api('/api/sets/' + encodeURIComponent(id)).then(function (p) {
      if (p.error) { toast('ひらけませんでした', true); return; }
      if (editingPlan && silent) return; // 編集中は上書きしない
      if (silent && document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName) && $('detail').contains(document.activeElement)) return; // 入力中は上書きしない
      renderDetail(p);
      if (!silent) showView('detail');
    });
  }
  function fileUrl(p, rel) { return '/files/' + encodeURIComponent(p.id) + '/' + rel + '?t=' + p.updatedAt; }

  // できあがりの中身（出し先ごと）。out = p.outputs（セットの出し先ぶん）か p.outputs.also（もう一方の出し先ぶん）
  function resultHtml(p, out, destName) {
    var dir = out.dir || 'export';
    var probs = out.problems || [];
    var h = '';
    if (destName === 'messenger') {
      h += '<img class="sheet" src="' + fileUrl(p, out.sheet || (dir + '/sheet.png')) + '" alt="スタンプの一覧">' +
        '<div class="done-actions"><a class="abtn primary big" href="' + fileUrl(p, out.zip) + '">' + ic('download') + 'ZIP を保存</a>' +
        '<a class="abtn ghost" target="_blank" rel="noopener" href="' + fileUrl(p, out.guide || (dir + '/guide.html')) + '">' + ic('book') + '使い方を見る</a></div>' +
        '<ul class="zip-items">' +
        '<li>' + ic('smile') + '透明のスタンプ<small>sticker</small></li>' +
        '<li>' + ic('image') + '白い背景の絵<small>photo</small></li>' +
        '<li>' + ic('grid') + '一覧<small>sheet.png</small></li>' +
        '<li>' + ic('book') + '使い方ページ<small>guide.html</small></li></ul>' +
        '<div class="ways"><div class="way"><span class="wt">A</span><div><b>スタンプ一覧に入れる</b><small>白い背景の絵をアプリで読みこむ</small></div></div>' +
        '<div class="way b"><span class="wt">B</span><div><b>画像のまま送る</b><small>透明のスタンプをトークへ</small></div></div></div>' +
        (probs.length ? '<div class="problems" style="margin-top:0.9rem">確かめてください: ' + esc(probs.join(' / ')) + '</div>' : '');
    } else {
      var animated = destName === 'line' && specs[p.kind] && specs[p.kind].animated;
      h += '<div class="preview-row">' +
        (out.main ? '<figure><img src="' + fileUrl(p, out.main) + '" width="120" height="120" alt=""><figcaption>メイン画像</figcaption></figure>' : '') +
        '<figure><img src="' + fileUrl(p, out.tab || (dir + '/tab.png')) + '" width="96" height="74" alt=""><figcaption>タブ画像</figcaption></figure></div>' +
        '<div class="done-actions"><a class="abtn primary big" href="' + fileUrl(p, out.zip) + '">' + ic('download') + 'ZIP を保存</a>' +
        '<a class="abtn ghost" target="_blank" rel="noopener" href="' + fileUrl(p, out.autofill || (dir + '/line-autofill.html')) + '">' + ic('pen') + '申請の入力を楽に</a></div>' +
        (probs.length ? '<div class="problems" style="margin-top:0.9rem">確かめてください: ' + esc(probs.join(' / ')) + '</div>'
          : '<div class="ok-box" style="margin-top:0.9rem">' + ic('check') + 'LINE の決まりに合っています（大きさ・1MB 以内' + (animated ? '・コマ数' : '') + '）</div>');
    }
    return h;
  }

  function renderDetail(p) {
    var plan = p.plan;
    var isBig = p.kind === 'big';
    var isMsg = p.dest === 'messenger';
    var animated = !!(specs[p.kind] && specs[p.kind].animated);
    var html = '';
    var badge = p.status === 'done' ? 'done' : p.status === 'error' ? 'error' : p.status === 'running' ? 'running' : '';
    var hasZip = !!(p.outputs && p.outputs.zip);
    detailStage = hasZip && p.status !== 'running' ? 3 : 2;
    renderStages();
    html += '<section class="card"><div class="row-between"><h2>' + esc(plan ? plan.title : p.title) + '<span class="badge ' + badge + '">' + esc(p.statusLabel) + '</span></h2>' +
      '<button type="button" class="ghost small" id="d-open">' + ic('folder') + 'フォルダ</button></div>' +
      '<div class="meta-line">' + destTag(p.dest) + (isMsg ? '' : esc((KIND_NAMES[p.kind] || [p.kindLabel])[0]) + '・') + p.count + ' 個・' + esc(p.characters.map(function (c) { return c.name; }).join('・')) + '</div>';
    // このセットを作っている最中なら、進み具合をここにも出す
    var run = lastJobs.filter(function (j) { return j.projectId === p.id && jobActive(j); })[0];
    if (run) html += '<div class="jobs" style="margin-top:0.8rem">' + jobHtml(run, false) + '</div>';
    else if (!plan && p.status === 'running') html += '<p class="note">セリフを考えています。2〜3 分かかります。</p>';
    if (p.error) html += '<div class="problems" style="margin-top:0.8rem">' + esc(p.error) + '</div>';
    if (!plan && p.status !== 'running') html += '<div class="actions"><button type="button" class="primary" id="d-generate">' + ic('refresh') + 'もう一度作る</button></div>';
    html += '</section>';
    if (!plan) { $('detail').innerHTML = html; bindDetail(p); return; }

    // できあがり（セットの出し先ぶん）
    if (hasZip) {
      html += '<section class="card"><h2>' + ic('check') + 'できあがり' + destTag(p.dest) + '</h2>' + resultHtml(p, p.outputs, p.dest) + '</section>';
      // もう一方の出し先ぶん（同じ絵から、描き直さずに作る）
      var other = p.otherDest || (isMsg ? 'line' : 'messenger');
      var otherName = other === 'messenger' ? 'Messenger' : 'LINE';
      var also = p.outputs.also;
      if (also && also.zip) {
        html += '<section class="card"><div class="row-between"><h2>' + ic('swap') + otherName + ' 用</h2>' +
          (p.status !== 'running' ? '<button type="button" class="ghost small" id="d-also">' + ic('refresh') + '作り直す</button>' : '') + '</div>' + resultHtml(p, also, other) + '</section>';
      } else if (animated) {
        html += '<section class="card flat-note">' + ic('film') + '動くスタンプは LINE 専用です</section>';
      } else if (p.status !== 'running') {
        html += '<section class="card also-card"><span class="also-art ' + other + '" aria-hidden="true">' + ic('swap') + '</span>' +
          '<div class="also-text"><b>' + otherName + ' でも使う</b><small>同じ絵から作ります。描き直しません</small></div>' +
          '<button type="button" class="primary" id="d-also">' + ic('spark') + otherName + ' 用も作る</button></section>';
      }
    }

    // スタンプ
    var anyDone = p.stickers.some(function (s) { return s.status === 'done'; });
    var allDone = anyDone && p.stickers.every(function (s) { return s.status === 'done'; });
    html += '<section class="card"><div class="row-between"><h2>スタンプ</h2><div class="btn-row">' +
      (p.status !== 'running' && !allDone ? '<button type="button" class="primary" id="d-generate">' + ic('brush') + (anyDone ? '残りを描く' : '描き始める') + '</button> ' : '') +
      (anyDone && p.status !== 'running' ? '<button type="button" class="ghost small" id="d-export">' + ic('refresh') + 'ZIP を作り直す</button>' : '') +
      '</div></div><div class="sticker-grid">';
    plan.stickers.forEach(function (ps) {
      var st = p.stickers.find(function (x) { return x.no === ps.no; }) || { status: 'pending' };
      var img = st.status === 'done' || st.status === 'drawn' ? fileUrl(p, 'stickers/' + z2(ps.no) + '.png') : (st.raw ? fileUrl(p, st.raw) : '');
      html += '<button type="button" class="sticker' + (isBig ? ' big' : '') + (isMsg ? ' sq' : '') + (st.status === 'done' ? '' : ' pending') + (selectedNo === ps.no ? ' sel' : '') + '" data-no="' + ps.no + '">' +
        '<span class="no">' + z2(ps.no) + '</span>' + (isMsg ? '' : plan.mainNo === ps.no ? '<span class="mark">メイン</span>' : plan.tabNo === ps.no ? '<span class="mark">タブ</span>' : '') +
        (img ? '<img src="' + img + '" alt="" onerror="this.style.visibility=\'hidden\'">' : '<span class="empty">' + ic('image') + '</span>') +
        '<span class="ph">' + esc(ps.phrase || '（文字なし）') + '</span>' +
        (st.issue && st.status !== 'done' ? '<span class="ng">' + esc(st.issue) + '</span>' : '') +
        '</button>';
    });
    html += '</div>' + (anyDone && !selectedNo ? '<p class="note">押すと、その 1 個だけ作り直せます。</p>' : '');

    // 1 個の修正パネル
    if (selectedNo) {
      var ps = plan.stickers.find(function (x) { return x.no === selectedNo; }) || {};
      var whoOpts = p.characters.map(function (c) { return '<option value="' + esc(c.id) + '"' + (ps.who === c.id ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join('') + (p.characters.length === 2 ? '<option value="both"' + (ps.who === 'both' ? ' selected' : '') + '>両方</option>' : '')
        + (p.characters.length > 2 && String(ps.who || '').indexOf('+') > 0 ? '<option value="' + esc(ps.who) + '" selected>' + esc(String(ps.who).split('+').map(function (id) { var c = p.characters.find(function (x) { return x.id === id; }); return c ? c.name : id; }).join('と')) + '</option>' : '');
      html += '<div class="edit-panel"><h3>' + z2(selectedNo) + ' を直す</h3><div class="form-grid">' +
        '<div class="field"><label for="e-phrase">セリフ</label><input type="text" id="e-phrase" value="' + esc(ps.phrase) + '"' + (p.kind === 'emoji' ? ' disabled' : '') + '></div>' +
        '<div class="field"><label for="e-instruction">どう直す？</label><input type="text" id="e-instruction" placeholder="例）文字をもっと大きく / もっと笑顔に"></div>' +
        '</div><details class="more"><summary>' + ic('down') + 'こまかく決める</summary><div class="form-grid">' +
        (p.characters.length > 1 ? '<div class="field"><label for="e-who">出るキャラ</label><select id="e-who">' + whoOpts + '</select></div>' : '<select id="e-who" class="hidden">' + whoOpts + '</select>') +
        '<div class="field"><label for="e-expression">表情</label><input type="text" id="e-expression" value="' + esc(ps.expression) + '"></div>' +
        '<div class="field"><label for="e-pose">ポーズ</label><input type="text" id="e-pose" value="' + esc(ps.pose) + '"></div>' +
        '<div class="field"><label for="e-framing">写し方（顔だけ / 上半身 / 全身）</label><input type="text" id="e-framing" value="' + esc(ps.framing || '') + '"></div>' +
        '<div class="field"><label for="e-angle">向き（正面 / 斜め / 横）</label><input type="text" id="e-angle" value="' + esc(ps.angle || '') + '"></div>' +
        '<div class="field"><label for="e-props">小物</label><input type="text" id="e-props" value="' + esc(ps.props) + '"></div>' +
        (animated ? '<div class="field"><label for="e-motion">動き</label><input type="text" id="e-motion" value="' + esc(ps.motion) + '"></div>' : '') +
        '</div></details><div class="actions">' +
        (p.status !== 'running' ? '<button type="button" class="primary" id="e-regen">' + ic('refresh') + '作り直す</button>' : '<span class="note">作っている間は直せません</span>') +
        (isMsg ? '' : '<button type="button" class="ghost" id="e-main">メインにする</button><button type="button" class="ghost" id="e-tab">タブにする</button>') +
        '<button type="button" class="ghost" id="e-close">' + ic('x') + '閉じる</button></div></div>';
    }
    html += '</section>';

    // セリフの一覧（できあがるまでは開いておく。できたあとは、たたんである）
    var cols = '<th>#</th><th>セリフ</th><th>表情</th><th>ポーズ</th><th>写し方</th><th>向き</th><th>小物</th>' + (animated ? '<th>動き</th>' : '');
    var th = '<thead><tr>' + cols + '</tr></thead><tbody>';
    html += '<section class="card"><details class="more" id="plan-details" style="margin-top:0;border-top:0;padding-top:0"' + (planOpen || editingPlan || !anyDone ? ' open' : '') + '><summary>' + ic('down') + 'セリフの一覧</summary>';
    if (plan.concept || plan.description) html += '<div class="plan-about">' + (plan.concept ? '<p><b>ねらい</b>　' + esc(plan.concept) + '</p>' : '') + (plan.description && !isMsg ? '<p><b>説明文</b>　' + esc(plan.description) + '</p>' : '') + '</div>';
    html += '<div class="plan-tools"><input type="text" id="pl-instruction" placeholder="例）もっと短いセリフに / お礼を増やして"><button type="button" class="primary" id="pl-replan">' + ic('spark') + '言葉で直す</button>' +
      '<button type="button" class="ghost" id="d-edit-plan">' + ic(editingPlan ? 'x' : 'pen') + (editingPlan ? 'やめる' : '表で直す') + '</button></div>';
    if (editingPlan) {
      html += '<div class="form-grid" style="margin-top:1rem"><div class="field' + (isMsg ? ' wide' : '') + '"><label for="pl-title">タイトル</label><input type="text" id="pl-title" value="' + esc(plan.title) + '"></div>' +
        (isMsg ? '' : '<div class="field"><label for="pl-main">メイン / タブの番号</label><div style="display:flex;gap:.5rem"><input type="text" id="pl-main" value="' + plan.mainNo + '" style="width:5rem"><input type="text" id="pl-tab" value="' + plan.tabNo + '" style="width:5rem" aria-label="タブの番号"></div></div>' +
        '<div class="field wide"><label for="pl-desc">説明文（' + textLimits.description + ' 文字まで）</label><textarea id="pl-desc" rows="2">' + esc(plan.description) + '</textarea></div>') + '</div>';
      html += '<div class="table-wrap"><table class="plan-table">' + th;
      plan.stickers.forEach(function (ps) {
        html += '<tr data-no="' + ps.no + '"><td class="n">' + z2(ps.no) + '</td><td><input data-k="phrase" value="' + esc(ps.phrase) + '"></td><td><input data-k="expression" value="' + esc(ps.expression) + '"></td><td><input data-k="pose" value="' + esc(ps.pose) + '"></td><td><input data-k="framing" value="' + esc(ps.framing || '') + '"></td><td><input data-k="angle" value="' + esc(ps.angle || '') + '"></td><td><input data-k="props" value="' + esc(ps.props) + '"></td>' + (animated ? '<td><input data-k="motion" value="' + esc(ps.motion) + '"></td>' : '') + '</tr>';
      });
      html += '</tbody></table></div><div class="actions"><button type="button" class="primary" id="pl-save">' + ic('check') + '保存</button><span class="note">変えた分は「残りを描く」で描き直せます</span></div>';
    } else {
      html += '<div class="table-wrap"><table class="plan-table">' + th;
      plan.stickers.forEach(function (ps) {
        html += '<tr><td class="n">' + z2(ps.no) + '</td><td>' + esc(ps.phrase || '（文字なし）') + '</td><td>' + esc(ps.expression) + '</td><td>' + esc(ps.pose) + '</td><td>' + esc(ps.framing || '') + '</td><td>' + esc(ps.angle || '') + '</td><td>' + esc(ps.props) + '</td>' + (animated ? '<td>' + esc(ps.motion) + '</td>' : '') + '</tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</details></section>';

    $('detail').innerHTML = html;
    bindDetail(p);
  }
  function bindDetail(p) {
    var id = p.id;
    var base = '/api/sets/' + encodeURIComponent(id);
    var on = function (elId, fn) { var el = $(elId); if (el) el.addEventListener('click', fn); };
    var after = function (d) { if (d.error) toast(d.error, true); else { pollJobs(); openSet(id, true); } };
    var pd = $('plan-details'); if (pd) pd.addEventListener('toggle', function () { planOpen = pd.open; });
    on('d-open', function () { postJSON(base + '/open'); });
    document.querySelectorAll('#detail #d-generate').forEach(function (el) { el.addEventListener('click', function () { postJSON(base + '/generate').then(after); }); });
    // 時間がかかるボタンは、押したら「作っています」に変えて二度押しを防ぐ
    var busy = function (elId) { var b = $(elId); if (b) { b.disabled = true; b.innerHTML = '<span class="spin"></span>作っています'; } };
    on('d-export', function () { busy('d-export'); postJSON(base + '/export').then(function (d) { if (d.error) toast(d.error, true); else toast('ZIP を作り直しました'); openSet(id, true); }); });
    on('d-also', function () {
      busy('d-also');
      postJSON(base + '/export-also').then(function (d) { if (d.error) toast(d.error, true); else toast((p.otherDest === 'messenger' ? 'Messenger' : 'LINE') + ' 用もできました'); openSet(id, true); });
    });
    document.querySelectorAll('#detail .sticker').forEach(function (el) {
      el.addEventListener('click', function () { selectedNo = parseInt(el.dataset.no, 10); renderDetail(p); var ep = document.querySelector('.edit-panel'); if (ep) ep.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    });
    on('e-close', function () { selectedNo = null; renderDetail(p); });
    on('e-regen', function () {
      var patch = { phrase: ($('e-phrase').value || '').trim(), who: $('e-who').value, expression: $('e-expression').value, pose: $('e-pose').value, framing: $('e-framing').value, angle: $('e-angle').value, props: $('e-props').value };
      if ($('e-motion')) patch.motion = $('e-motion').value;
      var ins = $('e-instruction').value;
      document.activeElement && document.activeElement.blur();
      var no = selectedNo; selectedNo = null; // 直す欄は閉じて、進み具合を見せる
      postJSON(base + '/stickers/' + no + '/regen', { instruction: ins, patch: patch }).then(function (d) { after(d); window.scrollTo({ top: 0, behavior: 'smooth' }); });
    });
    on('e-main', function () { postJSON(base + '/plan', { mainNo: selectedNo }).then(function (d) { if (d.error) toast(d.error, true); else toast('メイン画像にしました'); openSet(id, true); }); });
    on('e-tab', function () { postJSON(base + '/plan', { tabNo: selectedNo }).then(function (d) { if (d.error) toast(d.error, true); else toast('タブ画像にしました'); openSet(id, true); }); });
    on('d-edit-plan', function () { editingPlan = !editingPlan; planOpen = true; renderDetail(p); });
    on('pl-save', function () {
      var stickers = Array.prototype.map.call(document.querySelectorAll('#detail .plan-table tbody tr'), function (tr) {
        var o = { no: parseInt(tr.dataset.no, 10) };
        tr.querySelectorAll('input').forEach(function (i) { o[i.dataset.k] = i.value; });
        var orig = p.plan.stickers.find(function (x) { return x.no === o.no; }) || {};
        return Object.assign({}, orig, o);
      });
      var body = { title: $('pl-title').value, stickers: stickers };
      if ($('pl-desc')) { body.description = $('pl-desc').value; body.mainNo = parseInt($('pl-main').value, 10); body.tabNo = parseInt($('pl-tab').value, 10); }
      postJSON(base + '/plan', body).then(function (d) { if (d.error) toast(d.error, true); else toast('保存しました'); editingPlan = false; openSet(id, true); });
    });
    on('pl-replan', function () {
      var ins = ($('pl-instruction').value || '').trim();
      if (!ins) { toast('どう直すかを書いてください', true); return; }
      $('pl-instruction').blur();
      postJSON(base + '/replan', { instruction: ins }).then(after);
    });
  }

  // ---------- 起動 ----------
  loadLicense().then(loadConfig).then(function () { renderStages(); pollJobs(); });
})();
