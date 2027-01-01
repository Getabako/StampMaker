// 制作パイプライン: 企画（codex → plan JSON）→ 画像（codex image_gen → 透過・枠合わせ）→ 点検 → アニメのコマ → APNG → 書き出し
// 書き出しは出し先ごと（LINE 用 ZIP ／ Messenger 用の透過・白背景・一覧・使い方ページ・ZIP）。企画・作画・点検は共通
// 生成 AI は codex CLI（サブスク）のみ。有料 API は一切使わない。
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const store = require('./store.js');
const prompts = require('./prompts.js');
const image = require('./image.js');
const png = require('./png.js');
const textanim = require('./textanim.js');
const autofill = require('./autofill.js');
const guide = require('./guide.js');
const { latestCodexModel } = require('../codex-model.cjs');
const zip = require('./zip.js');
const { spec, destOf, TEXT_LIMITS, MAX_FILE_BYTES, lineLength } = require('./specs.js');
const { which, runCodex, cleanCodexOutput } = require('./codex.js');

// --- ジョブ管理（メモリ内。画面は /api/jobs でポーリング） ---
const jobs = [];
let seq = 0;
function newJob(kind, label, projectId) {
  const j = { id: ++seq, kind, label, projectId, stage: 'queued', stageLabel: '待機中', progress: 0, detail: '', error: '', createdAt: Date.now(), updatedAt: Date.now() };
  jobs.unshift(j);
  while (jobs.length > 60) jobs.pop();
  return j;
}
function setStage(j, stage, label, progress, detail) {
  j.stage = stage; j.stageLabel = label;
  if (progress != null) j.progress = progress;
  if (detail !== undefined) j.detail = detail;
  j.updatedAt = Date.now();
}
function listJobs() { return jobs; }
// 画面に出すのは日本語の案内だけ。英語のエラー文や、自分の名前が入った場所は出さない（元の文は端末のログに残す）
function friendly(e) {
  const m = String((e && e.message) || '');
  if (/[ぁ-んァ-ヶ一-龠]/.test(m) && !m.includes(require('node:os').homedir()) && !/\bat .+:\d+/.test(m)) return m;
  console.error('[stampmaker] ' + m);
  return 'うまく作れませんでした。少し待ってから、もう一度やり直してください。';
}

// セット単位で直列（同じセットの作業が重ならないように）。別セットは同時に走ってよいが codex の負荷を考え全体でも 1 本に絞る
let chain = Promise.resolve();
function enqueue(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}
function waitIdle() { return chain; }

function z2(n) { return String(n).padStart(2, '0'); }
function setStatus(cfg, project, status, label, error) {
  project.status = status; project.statusLabel = label; project.error = error || '';
  store.saveProject(cfg.dataDir, project);
}
/** codex の出力から致命的な失敗（レート制限・未ログイン）を読み取る。該当すれば日本語のメッセージ、無ければ '' */
function codexFatal(cx) {
  const t = (cx.out || '') + '\n' + (cx.err || '');
  if (/429 Too Many Requests|exceeded retry limit/.test(t)) return 'codex（ChatGPT サブスク）の利用上限に達しているか、混雑しています（429）。しばらく待ってから「残りを描く」でやり直してください。';
  if (/not logged in|codex login|401 Unauthorized/i.test(t)) return 'codex にログインしていません。ターミナルで codex login を実行してください。';
  return '';
}

async function ensureCodex() {
  if (!(await which('codex'))) throw new Error('codex CLI が見つかりません。brew install codex（または npm i -g @openai/codex）のあと codex login してください。');
}
// stickers を渡すと、その中の who に出てくるキャラの参照画像だけ（大人数セットで取り違えを防ぐ）
function refPaths(project, stickers) {
  const ids = stickers ? prompts.idsOfStickers(project, stickers) : project.characters.map((c) => c.id);
  return project.characters.filter((c) => ids.includes(c.id)).map((c) => path.join(project.dir, c.ref));
}
function planOf(project, no) { return project.plan.stickers.find((p) => p.no === no) || {}; }

/** codex に JSON を書かせて読み戻す（通信切れ対策で 1 回だけやり直す） */
async function codexJSON(cfg, prompt, outPath, cwd, job, images) {
  await ensureCodex();
  try { fs.rmSync(outPath, { force: true }); } catch {}
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  let cx, gen;
  for (let attempt = 1; attempt <= 2; attempt++) {
    cx = await runCodex(prompt, { cwd, model: cfg.codexModel || latestCodexModel(), images: images || [] }); // 画面には段階と進み具合だけ出す（codex の生の出力行は出さない）
    gen = store.readJSON(outPath, null);
    if (gen && typeof gen === 'object') return gen;
    const fatal = codexFatal(cx);
    if (fatal) throw new Error(fatal);
    if (attempt === 1 && job) job.detail = '通信が切れたため、もう一度やり直しています';
  }
  // 画面に出すのは日本語の案内だけ。codex の生の出力は端末（サーバーのログ）に残す
  const noise = cleanCodexOutput(cx.err).slice(-400) || cleanCodexOutput(cx.out).slice(-400);
  if (noise) console.error(`[stampmaker] codex code=${cx.code} ${noise}`);
  throw new Error('AI から返事を受け取れませんでした。少し待ってから、もう一度やり直してください。続くときは、Codex にログインできているか（codex login）と、通信の状態を確かめてください。');
}

// ---- 1. 企画 ----
// who: 1 人の id / 「id+id」（2 人）/ "both"（2 人セットのみ）。不正なら 1 人目
function normalizeWho(ids, who) {
  const w = String(who || '').trim();
  if (ids.includes(w)) return w;
  if (w === 'both') return ids.length === 2 ? 'both' : ids[0];
  const list = Array.from(new Set(w.split('+').map((x) => x.trim()).filter((x) => ids.includes(x)))).slice(0, 2);
  if (list.length === 2 && ids.length === 2) return 'both';
  return list.length ? list.join('+') : ids[0];
}
function normalizePlan(project, raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const list = Array.isArray(p.stickers) ? p.stickers : [];
  const ids = project.characters.map((c) => c.id);
  const stickers = [];
  for (let i = 0; i < project.count; i++) {
    const s = list[i] || {};
    const phrase = project.kind === 'emoji' ? '' : String(s.phrase || '').trim().slice(0, 12);
    stickers.push({
      no: i + 1,
      who: normalizeWho(ids, s.who),
      phrase,
      expression: String(s.expression || '笑顔').trim(),
      pose: String(s.pose || '上半身、正面').trim(),
      framing: String(s.framing || '').trim(),
      angle: String(s.angle || '').trim(),
      props: String(s.props || '').trim(),
      textPlacement: phrase ? String(s.textPlacement || '上').trim() : 'なし',
      motion: String(s.motion || '').trim(),
      textMotion: String(s.textMotion || '').trim(),
      charMotion: String(s.charMotion || '').trim(),
      textStyle: String(s.textStyle || '').trim(),
    });
  }
  const inRange = (n) => Number.isInteger(n) && n >= 1 && n <= project.count;
  let title = String(p.title || project.title).trim();
  while (lineLength(title) > TEXT_LIMITS.title) title = title.slice(0, -1);
  let description = String(p.description || '').trim();
  if (lineLength(description) > TEXT_LIMITS.description) {
    // 文の途中で切れないよう、収まる範囲の最後の「。」までにする（無ければ字数で切る）
    while (lineLength(description) > TEXT_LIMITS.description) description = description.slice(0, -1);
    const end = description.lastIndexOf('。');
    if (end > description.length * 0.4) description = description.slice(0, end + 1);
  }
  const clipEn = (v, n) => { let t = String(v || '').replace(/\s+/g, ' ').trim(); if (t.length > n) { t = t.slice(0, n); const e = Math.max(t.lastIndexOf('. '), t.lastIndexOf('.')); if (e > n * 0.4) t = t.slice(0, e + 1); } return t; };
  return {
    title, description,
    titleEn: clipEn(p.titleEn, 40), descriptionEn: clipEn(p.descriptionEn, 160),
    concept: String(p.concept || '').trim(),
    style: String(p.style || '').trim(),
    mainNo: inRange(p.mainNo) ? p.mainNo : 1,
    tabNo: inRange(p.tabNo) ? p.tabNo : (inRange(p.mainNo) ? p.mainNo : 1),
    stickers,
  };
}

function initStickers(project) {
  project.stickers = project.plan.stickers.map((s) => {
    const old = (project.stickers || []).find((x) => x.no === s.no);
    // 完成済み、またはアニメの決めポーズまで描けているもの（コマ待ち）は残す。中断後の再開で描き直さないため
    if (old && (old.status === 'done' || (old.status === 'drawn' && fs.existsSync(rawPath(project, s.no))))) return old;
    return { no: s.no, status: 'pending', file: '', raw: '', frames: [], issue: '', history: [] };
  });
}

async function runPlan(cfg, project, job) {
  const outPath = path.join(project.dir, 'work', 'plan.json');
  setStage(job, 'plan', 'セリフと表情を考えています', 10, `${project.kindLabel} ${project.count} 個`);
  const raw = await codexJSON(cfg, prompts.planPrompt(project, outPath), outPath, project.dir, job, refPaths(project));
  project.plan = normalizePlan(project, raw);
  // 構図・向き・小物が単調なら、指摘を付けて 1 回だけ codex に手直しさせる
  const issues = prompts.varietyIssues(project, project.plan);
  if (issues.length) {
    setStage(job, 'plan', '構図と小物に変化をつけています', 15, `${project.kindLabel} ${project.count} 個`);
    try {
      const fixed = normalizePlan(project, await codexJSON(cfg, prompts.replanPrompt(project, (issues.some((x) => /登場/.test(x)) ? '番号は変えずに、登場キャラ（who）の振り分けと、振り替えたスタンプのセリフ・表情・ポーズ・小物を直し、' : 'セリフと番号は変えずに、表情・ポーズ・構図・向き・小物だけを直して、') + '次の問題をすべて解消する:\n- ' + issues.join('\n- '), outPath), outPath, project.dir, job, refPaths(project)));
      if (prompts.varietyIssues(project, fixed).length <= issues.length) project.plan = fixed;
    } catch (e) { if (/429|ログイン/.test(e.message)) throw e; }
  }
  project.title = project.plan.title || project.title;
  initStickers(project);
  store.saveProject(cfg.dataDir, project);
}

// ---- 2. 画像 ----
function rawName(no) { return `raw_${z2(no)}.png`; }
function rawPath(project, no) { return path.join(project.dir, 'work', rawName(no)); }
function textName(no) { return `text_${z2(no)}.png`; }
function textPath(project, no) { return path.join(project.dir, 'work', textName(no)); }
/** アニメでセリフがある → 文字は別画像（text_NN.png）で描かせて 1 文字ずつ動かす */
function needsTextImage(project, no) {
  if (!spec(project.kind).animated) return false;
  const p = project.plan.stickers.find((x) => x.no === no);
  return !!(p && p.phrase);
}
function stickerPath(project, no) { return path.join(project.dir, 'stickers', `${z2(no)}.png`); }

/** 生成直後の正方形画像 → 透過 → 枠に収めて stickers/NN.png に保存。成功なら true */
function finalizeStatic(project, no) {
  const s = spec(project.kind);
  const src = rawPath(project, no);
  if (!fs.existsSync(src)) return false;
  let img;
  try { img = image.loadAsTransparent(src); } catch { return false; }
  if (image.coverage(img) < 0.01) return false;
  const fitted = image.fitInBox(img, s.sticker.w, s.sticker.h, s.sticker.margin);
  const out = stickerPath(project, no);
  image.save(out, fitted);
  if (fs.statSync(out).size > MAX_FILE_BYTES) image.save(out, fitted); // 通常 1MB を超えないが念のため
  return true;
}

function pending(project) {
  return project.stickers.filter((st) => st.status !== 'done' && st.status !== 'drawn');
}

/** まとめて描く（バッチ）。並列数 cfg.parallelN */
async function generateBatches(cfg, project, job, targets, label) {
  await ensureCodex();
  const rawDir = path.join(project.dir, 'work');
  const batches = [];
  // 大人数セットは同じキャラの組み合わせごとにまとめて描く（渡す参照画像を絞るため）
  const groups = new Map();
  for (const t of targets) {
    const key = project.characters.length > 2 ? prompts.whoIds(project, planOf(project, t.no).who).sort().join('+') : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  for (const g of groups.values()) for (let i = 0; i < g.length; i += cfg.batchSizeN) batches.push(g.slice(i, i + cfg.batchSizeN));
  let doneCount = project.stickers.filter((st) => st.status === 'done').length;
  const total = project.count;
  // 描けた数に合わせて進み具合の棒も進める（30〜58%）
  const report = () => { job.detail = `${doneCount}/${total} 個 できました`; if (!spec(project.kind).animated) job.progress = Math.max(job.progress, 30 + Math.round(28 * doneCount / Math.max(1, total))); job.updatedAt = Date.now(); };
  let idx = 0;
  const worker = async () => {
    while (idx < batches.length) {
      const batch = batches[idx++];
      const plans = batch.map((st) => Object.assign({}, project.plan.stickers.find((p) => p.no === st.no), { instruction: st.instruction }));
      const prompt = plans.length === 1 && plans[0].instruction
        ? prompts.regenPrompt(project, plans[0], rawDir, plans[0].instruction)
        : prompts.imagesPrompt(project, plans, rawDir);
      for (const st of batch) for (const f of [rawPath(project, st.no), textPath(project, st.no)]) try { fs.rmSync(f, { force: true }); } catch {}
      const cx = await runCodex(prompt, { cwd: project.dir, model: cfg.codexModel || latestCodexModel(), images: refPaths(project, plans), timeout: 40 * 60 * 1000 });
      const fatal = codexFatal(cx);
      for (const st of batch) {
        const textOk = !needsTextImage(project, st.no) || fs.existsSync(textPath(project, st.no));
        const ok = finalizeStatic(project, st.no) && textOk;
        const target = project.stickers.find((x) => x.no === st.no);
        if (ok) { target.status = 'drawn'; target.raw = `work/${rawName(st.no)}`; target.file = `stickers/${z2(st.no)}.png`; target.issue = ''; }
        else { target.status = 'error'; target.issue = fatal || (textOk ? '画像が生成されなかった' : '文字画像が生成されなかった'); }
        if (ok && !spec(project.kind).animated) { target.status = 'done'; doneCount++; }
      }
      store.saveProject(cfg.dataDir, project);
      report();
    }
  };
  setStage(job, 'images', label || 'スタンプを描いています', Math.max(job.progress || 0, 30), // 点検のあとの描き直しで、棒が後ろに戻らないように
    `${targets.length} 個を描きます（1 個 1〜2 分）`);
  await Promise.all(Array.from({ length: Math.min(cfg.parallelN, batches.length) }, worker));
  const fatalAll = targets.length && targets.every((t) => { const st = project.stickers.find((x) => x.no === t.no); return st.status === 'error' && /429|ログイン/.test(st.issue || ''); });
  if (fatalAll) throw new Error(project.stickers.find((x) => x.no === targets[0].no).issue);
}

// ---- 3. 点検 ----
async function checkImages(cfg, project, job, targets) {
  if (!cfg.checkImagesOn || !targets.length) return [];
  setStage(job, 'check', '文字とキャラクターの崩れを点検しています', 60, `${targets.length} 個`);
  const outPath = path.join(project.dir, 'work', 'check.json');
  const bad = [];
  for (let i = 0; i < targets.length; i += 8) {
    const chunk = targets.slice(i, i + 8);
    const list = [];
    for (const st of chunk) {
      const p = project.plan.stickers.find((x) => x.no === st.no);
      const apart = needsTextImage(project, st.no);
      list.push(Object.assign({}, p, { rawName: rawName(st.no) }, apart ? { phrase: '' } : {}));
      if (apart) list.push(Object.assign({}, p, { rawName: textName(st.no), textOnly: true }));
    }
    const imgs = refPaths(project, chunk.map((st) => planOf(project, st.no))).concat(chunk.flatMap((st) => [rawPath(project, st.no), textPath(project, st.no)]).filter((p) => fs.existsSync(p)));
    let r;
    try { r = await codexJSON(cfg, prompts.checkPrompt(project, list, outPath), outPath, project.dir, job, imgs); } catch { continue; }
    for (const res of (r && r.results) || []) {
      const m = /(?:raw|text)_(\d+)\.png/.exec(String(res.file || ''));
      if (!m) continue;
      const no = parseInt(m[1], 10);
      const target = project.stickers.find((x) => x.no === no);
      if (!target) continue;
      if (res.textOk === false || res.charOk === false || res.bgOk === false) {
        const issue = (/text_/.test(String(res.file)) ? '文字画像: ' : '') + String(res.issue || '点検で不備');
        target.issue = (bad.some((b) => b.no === no) ? target.issue + ' / ' : '') + issue.slice(0, 200);
        const prev = bad.find((b) => b.no === no);
        if (prev) { prev.instruction = target.issue; continue; }
        bad.push({ no, instruction: target.issue });
      }
    }
  }
  store.saveProject(cfg.dataDir, project);
  return bad;
}

// ---- 4. アニメ ----
function framePath(project, no, i) { return path.join(project.dir, 'work', `frame_${z2(no)}_${z2(i)}.png`); }

async function animateOne(cfg, project, job, st, frameCount) {
  const s = spec(project.kind);
  const plan = project.plan.stickers.find((p) => p.no === st.no);
  const raw = rawPath(project, st.no);
  if (!fs.existsSync(raw)) throw new Error(`${z2(st.no)} の決めポーズがありません`);
  for (let i = 2; i <= frameCount; i++) try { fs.rmSync(framePath(project, st.no, i), { force: true }); } catch {}
  fs.copyFileSync(raw, framePath(project, st.no, 1));
  for (let attempt = 1; attempt <= 2; attempt++) {
    const missing = [];
    for (let i = 2; i <= frameCount; i++) if (!fs.existsSync(framePath(project, st.no, i))) missing.push(i);
    if (!missing.length) break;
    const cx = await runCodex(prompts.framesPrompt(project, plan, `work/${rawName(st.no)}`, frameCount, path.join(project.dir, 'work')), {
      cwd: project.dir, model: cfg.codexModel || latestCodexModel(), images: refPaths(project, [plan]).concat([raw]), timeout: 40 * 60 * 1000,
    });
    const fatal = codexFatal(cx); if (fatal) throw new Error(fatal);
  }
  assembleAnimation(cfg, project, st, frameCount);
}

/** 描けているコマ（work/frame_NN_*.png）と文字画像から APNG を組む。codex は使わない */
function assembleAnimation(cfg, project, st, frameCount) {
  const s = spec(project.kind);
  const plan = project.plan.stickers.find((p) => p.no === st.no);
  const frames = [];
  for (let i = 1; i <= frameCount; i++) {
    const p = framePath(project, st.no, i);
    if (!fs.existsSync(p)) continue;
    try { const im = image.loadAsTransparent(p); if (image.coverage(im) >= 0.01) frames.push(im); } catch {}
  }
  if (frames.length < s.frames.min) throw new Error(`${z2(st.no)} のコマが ${frames.length} 枚しか作れませんでした（最低 ${s.frames.min} 枚）`);
  const out = stickerPath(project, st.no);
  // セリフは文字画像から 1 文字ずつ動かして合成（キャラ 1 コマを 2 拍に分け、文字だけ細かく動かす）。
  // 1MB を超えたら拍を減らす。文字画像が使えない時はキャラのコマだけで組む
  // 再生時間: LINE は 1 回の再生が 1 秒ちょうど等の整数秒でないと受け付けない（0.72 秒などはエラー）。
  // 1 回 1 秒に割り振り、ループ 4 回（合計 4 秒）にする
  let fitted = null;
  const tp = textPath(project, st.no);
  // 256 色に減色して書く（LINE も減色ツールを案内。容量が 1/4 前後になり、コマを細かく割れる）
  const write = (fr) => { const t = png.lineTiming(fr.length, 1, s.maxDurationMs / 1000); fs.writeFileSync(out, png.encodeAPNG(fr, t.delays, t.plays, 9, { indexed: true })); return t; };
  let timing = null;
  if (needsTextImage(project, st.no) && fs.existsSync(tp)) {
    const textImg = image.loadAsTransparent(tp);
    const box = { w: s.sticker.w, h: s.sticker.h, margin: s.sticker.margin };
    // 1 秒を最大 20 コマに割ってなめらかに（キャラのコマは同じ絵を何拍か保つ）。1MB を超えたらコマを減らす
    for (const ticks of [s.frames.max, 16, 12, 8]) {
      const r = textanim.compose(frames, textImg, plan.phrase, plan.textPlacement, plan.textMotion, box, { ticks, maxTicks: s.frames.max, charMotion: plan.charMotion, motion: plan.motion });
      if (!r) break;
      timing = write(r.frames); fitted = r.frames;
      if (fs.statSync(out).size <= MAX_FILE_BYTES) break;
    }
  }
  if (!fitted) {
    fitted = image.fitFramesInBox(frames, s.sticker.w, s.sticker.h, s.sticker.margin);
    timing = write(fitted);
  }
  const target = project.stickers.find((x) => x.no === st.no);
  target.frames = fitted.length; target.loops = timing.plays; target.durationMs = 1000 * timing.plays;
  target.file = `stickers/${z2(st.no)}.png`;
  target.status = 'done';
  store.saveProject(cfg.dataDir, project);
}

async function animateAll(cfg, project, job, targets) {
  const frameCount = Math.max(5, Math.min(8, parseInt((project.brief || {}).frames, 10) || 6));
  let done = 0;
  setStage(job, 'animate', '動きのコマを描いて、アニメに組んでいます', 70, `${targets.length} 個（1 個 3〜5 分）`);
  let idx = 0;
  const worker = async () => {
    while (idx < targets.length) {
      const st = targets[idx++];
      try { await animateOne(cfg, project, job, st, frameCount); }
      catch (e) { const t = project.stickers.find((x) => x.no === st.no); t.status = 'error'; t.issue = friendly(e); store.saveProject(cfg.dataDir, project); }
      done++; job.detail = `${done}/${targets.length} 個 できました`;
    }
  };
  await Promise.all(Array.from({ length: Math.min(cfg.parallelN, targets.length) }, worker));
}

/** 描けているコマから組み直して ZIP まで更新する（文字の動きの調整など。描き直しはしない） */
function recompose(cfg, project) {
  for (const st of project.stickers || []) {
    const n = fs.readdirSync(path.join(project.dir, 'work')).filter((f) => f.startsWith(`frame_${z2(st.no)}_`)).length;
    if (n) assembleAnimation(cfg, project, st, n);
  }
  exportSet(cfg, project);
}

// ---- 5. 書き出し ----
// 出し先は 2 つ。LINE 用（main / tab / NN.png を仕様検査して ZIP）と Messenger 用（透明 512px / 白背景 1024px / 一覧 / 使い方ページ / ZIP）。
// セットの出し先ぶんは export/ に、もう一方の出し先ぶん（exportAlso）は export-line/ か export-messenger/ に書く。
function doneStickers(project) {
  return project.stickers.filter((st) => st.status === 'done' && fs.existsSync(path.join(project.dir, st.file))).sort((x, y) => x.no - y.no);
}
/** もう一方の出し先（LINE 用のセットなら messenger、Messenger 用のセットなら line） */
function otherDest(project) { return destOf(project.kind) === 'messenger' ? 'line' : 'messenger'; }

/** 白い背景の画像（Messenger の「写真からスタンプ作成」に読ませる用）。高解像のまま残す */
function whiteTile(img, size, margin) {
  const out = image.blank(size, size);
  out.data.fill(255);
  return image.composite(out, image.fitInBox(img, size, size, margin), 0, 0);
}
/** 一覧画像（白地に 4 列）。送る前に全体を見渡す・人に見せる用 */
function contactSheet(tiles, cols, cell, gap) {
  const rows = Math.ceil(tiles.length / cols);
  const out = image.blank(gap + cols * (cell + gap), gap + rows * (cell + gap));
  out.data.fill(255);
  tiles.forEach((t, i) => {
    const im = image.fitInBox(t, cell, cell, 0, { trim: false });
    image.composite(out, im, gap + (i % cols) * (cell + gap), gap + Math.floor(i / cols) * (cell + gap));
  });
  return out;
}

/** LINE Creators Market 用の書き出し。dirName = 'export'（LINE 用のセット）/ 'export-line'（Messenger 用のセットを LINE 用にも出す） */
function exportLine(cfg, project, dirName) {
  const native = destOf(project.kind) === 'line';
  const kind = native ? project.kind : 'static';   // Messenger 用のセットは、LINE では静止画スタンプとして出す
  const s = spec(kind);
  const exportDir = path.join(project.dir, dirName);
  fs.mkdirSync(exportDir, { recursive: true });
  const files = [];
  const problems = [];
  const doneList = doneStickers(project);
  if (!doneList.length) throw new Error('完成したスタンプがありません');
  const firstDone = (no) => doneList.find((st) => st.no === no) || doneList[0];
  // 元の絵（決めポーズ。アニメは 1 コマ目 = raw）。無ければ完成したスタンプから
  const srcImage = (st) => { const raw = rawPath(project, st.no); return fs.existsSync(raw) ? image.loadAsTransparent(raw) : png.decode(fs.readFileSync(path.join(project.dir, st.file))); };
  if (s.main && s.animated) {
    // アニメのメイン画像も APNG（静止画だとアップロードでエラー）。メインに選んだスタンプのコマを 240 枠に縮める
    const src = firstDone(project.plan.mainNo);
    const fr = png.decodeAPNGFrames(fs.readFileSync(path.join(project.dir, src.file)));
    const fitted = image.fitFramesInBox(fr, s.main.w, s.main.h, 4);
    const t = png.lineTiming(fitted.length, 1, s.maxDurationMs / 1000);
    const p = path.join(exportDir, 'main.png'); fs.writeFileSync(p, png.encodeAPNG(fitted, t.delays, t.plays, 9, { indexed: true })); files.push({ name: 'main.png', path: p });
  } else if (s.main) {
    const im = image.fitInBox(srcImage(firstDone(project.plan.mainNo)), s.main.w, s.main.h, 8);
    const p = path.join(exportDir, 'main.png'); image.save(p, im); files.push({ name: 'main.png', path: p });
  }
  {
    const im = image.fitInBox(srcImage(firstDone(project.plan.tabNo)), s.tab.w, s.tab.h, 2);
    const p = path.join(exportDir, 'tab.png'); image.save(p, im); files.push({ name: 'tab.png', path: p });
  }
  for (const st of doneList) {
    let p = path.join(project.dir, st.file);
    if (!native) {
      // Messenger 用（512px）の絵を、LINE の枠（370x320・余白 10）に収め直す
      p = path.join(exportDir, s.zipName(st.no));
      image.save(p, image.fitInBox(srcImage(st), s.sticker.w, s.sticker.h, s.sticker.margin));
    }
    const buf = fs.readFileSync(p);
    const inf = png.info(buf);
    if (buf.length > MAX_FILE_BYTES) problems.push(`${z2(st.no)}: 1MB を超えています`);
    if (inf.width > s.sticker.w || inf.height > s.sticker.h) problems.push(`${z2(st.no)}: サイズ超過 ${inf.width}x${inf.height}`);
    if (inf.width % 2 || inf.height % 2) problems.push(`${z2(st.no)}: 奇数サイズ`);
    if (s.animated) {
      if (!inf.animated || inf.frames < s.frames.min || inf.frames > s.frames.max) problems.push(`${z2(st.no)}: コマ数 ${inf.frames}`);
      if (inf.durationMs * (inf.plays || 1) > s.maxDurationMs) problems.push(`${z2(st.no)}: 再生時間超過`);
      if (inf.durationMs % 1000) problems.push(`${z2(st.no)}: 1 回の再生が ${inf.durationMs}ms（LINE は 1〜4 秒ちょうどのみ）`);
    }
    files.push({ name: s.zipName(st.no), path: p });
  }
  if (!s.counts.includes(doneList.length) || (native && doneList.length !== project.count)) problems.push(`完成 ${doneList.length} 個 / 予定 ${project.count} 個（個数は ${s.counts.join('/')} のどれかに揃える必要があります）`);
  const zipPath = path.join(exportDir, native ? `${project.id}.zip` : `${project.id}_line.zip`);
  zip.writeZip(zipPath, files);
  const total = files.reduce((a, f) => a + fs.statSync(f.path).size, 0);
  // 申請メモ
  const memo = [
    `# ${project.plan.title}`, '',
    `種類: ${s.label} / 個数: ${doneList.length}`, '',
    `## 説明文（${TEXT_LIMITS.description} 文字以内）`, project.plan.description, '',
    '## 英語（LINE STORE の英語表示。必須）', `Title: ${project.plan.titleEn || '（未作成）'}`, `Description: ${project.plan.descriptionEn || '（未作成）'}`, '',
    '## 一括入力', `${dirName}/line-autofill.html を開き、緑のボタンをブックマークバーへドラッグ → LINE Creators Market の「新規登録」ページで押すと、タイプ・タイトル・説明文（英語・日本語）・コピーライト・AIの使用がまとめて入ります。`, '',
    `## クリエイター名`, cfg.creatorName || '（設定タブで登録）', '',
    `## コピーライト`, cfg.copyright || '（設定タブで登録。英数字のみ）', '',
    '## 生成 AI の申告', 'このセットは画像生成 AI を使って制作しています。LINE Creators Market の申請画面で「生成 AI を使用」にチェックしてください（販売画面に AI アイコンが付きます）。', '',
    '## セリフ一覧', ...project.plan.stickers.map((p) => `${z2(p.no)}. ${p.phrase || '（文字なし）'} — ${p.expression} / ${p.pose}`),
    '', problems.length ? '## 要確認\n' + problems.map((x) => '- ' + x).join('\n') : '## 仕様チェック: 問題なし',
  ].join('\n');
  fs.writeFileSync(path.join(exportDir, 'README.md'), memo);
  fs.writeFileSync(path.join(exportDir, 'line-autofill.html'), autofill.buildPage(cfg, native ? project : Object.assign({}, project, { kind })));
  return { dest: 'line', dir: dirName, zip: `${dirName}/${path.basename(zipPath)}`, main: s.main ? `${dirName}/main.png` : '', tab: `${dirName}/tab.png`, autofill: `${dirName}/line-autofill.html`, files: files.length, totalBytes: total, problems };
}

/** Messenger 用の書き出し。dirName = 'export'（Messenger 用のセット）/ 'export-messenger'（LINE 用のセットを Messenger 用にも出す） */
function exportMessenger(cfg, project, dirName) {
  const native = destOf(project.kind) === 'messenger';
  const s = spec('messenger');
  if (!native && spec(project.kind).animated) throw new Error('動くスタンプは LINE 専用です。Messenger 用にできるのは、動かないスタンプです');
  const exportDir = path.join(project.dir, dirName);
  for (const d of ['sticker', 'photo']) fs.mkdirSync(path.join(exportDir, d), { recursive: true });
  const files = [];
  const problems = [];
  const doneList = doneStickers(project);
  if (!doneList.length) throw new Error('完成したスタンプがありません');
  const tiles = [];
  for (const st of doneList) {
    const name = z2(st.no) + '.png';
    const p = path.join(project.dir, st.file);
    const raw = rawPath(project, st.no);
    const hasRaw = fs.existsSync(raw);
    const base = hasRaw ? raw : p;
    // 元の絵（1024px）。無ければ完成したスタンプから作る。前に書き出した画像が元の絵より新しければ、作り直さずそのまま使う（1 個直しただけで全部を作り直さない）
    let srcImg = null;
    const source = () => srcImg || (srcImg = hasRaw ? image.loadAsTransparent(raw) : png.decode(fs.readFileSync(p)));
    const fresh = (out) => { try { return fs.statSync(out).mtimeMs >= Math.max(fs.statSync(base).mtimeMs, fs.statSync(p).mtimeMs); } catch { return false; } };
    // sticker/NN.png: 透過 512px（そのまま送る用）
    const sp = path.join(exportDir, 'sticker', name);
    if (native) fs.copyFileSync(p, sp);
    else if (!fresh(sp)) image.save(sp, image.fitInBox(source(), s.sticker.w, s.sticker.h, s.sticker.margin, { allowUpscale: !hasRaw }));
    const buf = fs.readFileSync(sp);
    const inf = png.info(buf);
    if (buf.length > MAX_FILE_BYTES) problems.push(`${z2(st.no)}: 1MB を超えています`);
    if (inf.width !== s.sticker.w || inf.height !== s.sticker.h) problems.push(`${z2(st.no)}: サイズ ${inf.width}x${inf.height}`);
    files.push({ name: 'sticker/' + name, path: sp });
    // photo/NN.png: 白背景 1024px（アプリの「写真からスタンプ作成」用）
    const pp = path.join(exportDir, 'photo', name);
    if (!fresh(pp)) image.save(pp, whiteTile(source(), s.photo.size, s.photo.margin));
    files.push({ name: 'photo/' + name, path: pp });
    tiles.push(png.decode(buf));
  }
  if (doneList.length !== project.count) problems.push(`完成 ${doneList.length} 個 / 予定 ${project.count} 個`);
  const sheetPath = path.join(exportDir, 'sheet.png');
  image.save(sheetPath, contactSheet(tiles, 4, 256, 16)); files.push({ name: 'sheet.png', path: sheetPath });
  const guidePath = path.join(exportDir, 'guide.html');
  fs.writeFileSync(guidePath, guide.buildPage(project, doneList)); files.push({ name: 'guide.html', path: guidePath });
  const zipPath = path.join(exportDir, native ? `${project.id}.zip` : `${project.id}_messenger.zip`);
  zip.writeZip(zipPath, files);
  const total = files.reduce((acc, f) => acc + fs.statSync(f.path).size, 0);
  const memo = [
    `# ${project.plan.title}`, '',
    `Messenger 用スタンプ ${doneList.length} 個`, '',
    '## 中身',
    '- sticker/NN.png … 背景が透明の 512x512。トークに画像としてそのまま送る用',
    '- photo/NN.png … 白い背景の 1024x1024。Messenger アプリの「写真からスタンプ作成」に読ませる用',
    '- sheet.png … 全部を並べた一覧',
    '- guide.html … 使い方（スマホで開ける）', '',
    '## 使い方',
    'A. スタンプ一覧に入れる: photo の画像をスマホに保存 → Messenger のトークで顔マーク → スタンプ → えんぴつ（作成）→ 画像を選ぶ → 保存',
    'B. 画像のまま送る: sticker の画像をトークに送る（パソコンはドラッグ）', '',
    'Messenger には LINE のようにスタンプのセットを登録・販売する場所はありません。自分と仲間で使うためのスタンプです。', '',
    '## セリフ一覧', ...project.plan.stickers.map((p) => `${z2(p.no)}. ${p.phrase || '（文字なし）'} — ${p.expression} / ${p.pose}`),
    '', problems.length ? '## 要確認\n' + problems.map((x) => '- ' + x).join('\n') : '## チェック: 問題なし',
  ].join('\n');
  fs.writeFileSync(path.join(exportDir, 'README.md'), memo);
  return { dest: 'messenger', dir: dirName, zip: `${dirName}/${path.basename(zipPath)}`, sheet: `${dirName}/sheet.png`, guide: `${dirName}/guide.html`, files: files.length, totalBytes: total, problems };
}

/** セットの出し先ぶんを書き出す。もう一方の出し先ぶんを前に作ってあれば、そちらも作り直す（中身をそろえておく） */
function exportSet(cfg, project) {
  const hadAlso = !!(project.outputs && project.outputs.also);
  project.outputs = destOf(project.kind) === 'messenger' ? exportMessenger(cfg, project, 'export') : exportLine(cfg, project, 'export');
  if (hadAlso) { try { project.outputs.also = exportOther(cfg, project); } catch (e) { console.error('[stampmaker] ' + e.message); } }
  store.saveProject(cfg.dataDir, project);
}
function exportOther(cfg, project) {
  return otherDest(project) === 'messenger' ? exportMessenger(cfg, project, 'export-messenger') : exportLine(cfg, project, 'export-line');
}
/** 1 回作ったセットを、もう一方の出し先用にも書き出す（描き直さない・codex は使わない） */
function exportAlso(cfg, project) {
  if (!project.plan) throw new Error('まだセリフができていません');
  if (!(project.outputs && project.outputs.zip)) exportSet(cfg, project);
  project.outputs.also = exportOther(cfg, project);
  store.saveProject(cfg.dataDir, project);
  return project.outputs.also;
}

// ---- まとめて実行 ----
async function runGenerate(cfg, project, job) {
  const s = spec(project.kind);
  initStickers(project);
  let targets = pending(project).map((st) => ({ no: st.no }));
  if (targets.length) await generateBatches(cfg, project, job, targets);
  // 生成されなかったものを 1 回やり直し
  let retry = project.stickers.filter((st) => st.status === 'error').map((st) => ({ no: st.no }));
  if (retry.length) await generateBatches(cfg, project, job, retry, '作れなかった分をやり直しています');
  // 点検 → 不備は指示付きで 1 回だけ描き直し
  const drawn = project.stickers.filter((st) => st.status === 'drawn' || st.status === 'done').filter((st) => targets.some((t) => t.no === st.no));
  const bad = await checkImages(cfg, project, job, drawn);
  if (bad.length) {
    for (const b of bad) { const t = project.stickers.find((x) => x.no === b.no); t.status = s.animated ? 'pending' : 'pending'; }
    await generateBatches(cfg, project, job, bad.map((b) => ({ no: b.no, instruction: b.instruction })), '点検で見つかった不備を直しています');
  }
  if (s.animated) {
    const anim = project.stickers.filter((st) => st.status === 'drawn');
    if (anim.length) await animateAll(cfg, project, job, anim);
  }
  setStage(job, 'export', destOf(project.kind) === 'messenger' ? 'ZIP と使い方ページにまとめています' : 'LINE の決まりに合わせて検査し、ZIP にまとめています', 95, '');
  exportSet(cfg, project);
}

function submit(cfg, lic, kind, count, characterIds, brief, opts) {
  opts = opts || {};
  const chars = characterIds.map((id) => store.getCharacter(cfg.dataDir, id)).filter(Boolean);
  if (!chars.length) throw new Error('キャラクターが見つかりません');
  if (chars.length > 20) throw new Error('キャラクターは 20 人までです');
  const project = store.createProject(cfg.dataDir, kind, count, chars, brief);
  const job = newJob('create', `${project.kindLabel}: ${project.title}`, project.id);
  enqueue(async () => {
    try {
      setStatus(cfg, project, 'running', '企画中');
      await runPlan(cfg, project, job);
      if (opts.auto === false) { setStatus(cfg, project, 'planned', '企画ができました'); setStage(job, 'done', '企画ができました', 100, ''); return; }
      setStatus(cfg, project, 'running', '制作中');
      await runGenerate(cfg, project, job);
      setStatus(cfg, project, 'done', '完成');
      setStage(job, 'done', 'できました', 100, '');
    } catch (e) {
      setStatus(cfg, project, 'error', '失敗', friendly(e));
      job.error = friendly(e); setStage(job, 'error', '失敗', job.progress, '');
    }
  });
  return { project, job };
}

function generate(cfg, lic, project) {
  const job = newJob('generate', `制作: ${project.title}`, project.id);
  enqueue(async () => {
    try {
      // 企画の段階で失敗していた（429 等）ときは企画から作り直す
      if (!project.plan) { setStatus(cfg, project, 'running', '企画中'); await runPlan(cfg, project, job); }
      setStatus(cfg, project, 'running', '制作中');
      await runGenerate(cfg, project, job);
      setStatus(cfg, project, 'done', '完成');
      setStage(job, 'done', 'できました', 100, '');
    } catch (e) {
      setStatus(cfg, project, 'error', '失敗', friendly(e));
      job.error = friendly(e); setStage(job, 'error', '失敗', job.progress, '');
    }
  });
  return job;
}

/** 企画を画面で直して保存（セリフ・表情・ポーズ・タイトル等） */
function savePlan(cfg, project, patch) {
  if (!project.plan) throw new Error('まだ企画がありません');
  const p = Object.assign({}, project.plan, patch || {});
  project.plan = normalizePlan(project, Object.assign({}, p, { stickers: Array.isArray(patch.stickers) ? patch.stickers : project.plan.stickers }));
  project.title = project.plan.title || project.title;
  // セリフ等が変わったスタンプは未完成に戻す
  for (const st of project.stickers || []) {
    const before = (p.stickers || []).find((x) => x.no === st.no);
    const after = project.plan.stickers.find((x) => x.no === st.no);
    if (before && after && JSON.stringify([before.phrase, before.expression, before.pose, before.framing, before.angle, before.props, before.who, before.motion]) !== JSON.stringify([after.phrase, after.expression, after.pose, after.framing, after.angle, after.props, after.who, after.motion])) st.status = 'pending';
  }
  store.saveProject(cfg.dataDir, project);
  return project;
}

function replan(cfg, project, instruction) {
  if (!project.plan) throw new Error('まだ企画がありません');
  const job = newJob('replan', `企画の手直し: ${project.title}`, project.id);
  enqueue(async () => {
    try {
      setStatus(cfg, project, 'running', '企画を手直し中');
      setStage(job, 'plan', '指示に沿って企画を手直ししています', 20, instruction.slice(0, 120));
      const outPath = path.join(project.dir, 'work', 'plan.json');
      const before = project.plan;
      const raw = await codexJSON(cfg, prompts.replanPrompt(project, instruction, outPath), outPath, project.dir, job, refPaths(project));
      const next = normalizePlan(project, raw);
      project.history = (project.history || []).concat([{ at: Date.now(), instruction }]);
      project.plan = next; project.title = next.title || project.title;
      initStickers(project);
      for (const st of project.stickers) {
        const b = before.stickers.find((x) => x.no === st.no), a = next.stickers.find((x) => x.no === st.no);
        if (b && a && JSON.stringify([b.phrase, b.expression, b.pose, b.framing, b.angle, b.props, b.who, b.motion]) !== JSON.stringify([a.phrase, a.expression, a.pose, a.framing, a.angle, a.props, a.who, a.motion])) st.status = 'pending';
      }
      setStatus(cfg, project, 'planned', '企画を直しました');
      setStage(job, 'done', 'できました', 100, '');
    } catch (e) {
      setStatus(cfg, project, 'error', '失敗', friendly(e));
      job.error = friendly(e); setStage(job, 'error', '失敗', job.progress, '');
    }
  });
  return job;
}

/** 指定した 1 個だけ作り直す（セリフ変更・指示付き） */
function regenerate(cfg, project, no, instruction, patch) {
  if (!project.plan) throw new Error('まだ企画がありません');
  // 複数番号（[1,2,3] や "1,2,3"）もまとめて作り直せる。まとめて描いてアニメも並列で組むので 1 個ずつより速い
  const nos = (Array.isArray(no) ? no : String(no).split(',')).map((n) => parseInt(n, 10)).filter((n) => Number.isInteger(n));
  if (!nos.length) throw new Error('スタンプ番号を指定してください');
  const sts = [];
  for (const n of nos) {
    const plan = project.plan.stickers.find((p) => p.no === n);
    const st = (project.stickers || []).find((x) => x.no === n);
    if (!plan || !st) throw new Error(`${z2(n)} というスタンプ番号はありません`);
    if (patch && typeof patch === 'object') {
      for (const k of ['phrase', 'expression', 'pose', 'framing', 'angle', 'props', 'who', 'motion', 'textMotion', 'charMotion', 'textStyle', 'textPlacement']) if (patch[k] !== undefined) plan[k] = String(patch[k]).trim();
      if (plan.phrase) { if (plan.textPlacement === 'なし') plan.textPlacement = '上'; } else plan.textPlacement = 'なし';
    }
    st.history = (st.history || []).concat([{ at: Date.now(), instruction: instruction || '', phrase: plan.phrase }]);
    st.status = 'pending';
    sts.push(st);
  }
  store.saveProject(cfg.dataDir, project);
  const label = nos.map(z2).join(',');
  const job = newJob('regen', `作り直し ${label}`, project.id);
  enqueue(async () => {
    try {
      setStatus(cfg, project, 'running', `${label} を作り直し中`);
      await generateBatches(cfg, project, job, nos.map((n) => ({ no: n, instruction })), `${label} を描き直しています`);
      const drawn = sts.filter((st) => st.status === 'drawn');
      if (spec(project.kind).animated && drawn.length) await animateAll(cfg, project, job, drawn);
      const bad = sts.filter((st) => st.status !== 'done');
      setStage(job, 'export', 'ZIP を作り直しています', 95, '');
      try { exportSet(cfg, project); } catch {}
      if (bad.length) throw new Error(bad.map((st) => `${z2(st.no)}: ${st.issue || '作り直しに失敗しました'}`).join(' / '));
      setStatus(cfg, project, 'done', '完成');
      setStage(job, 'done', 'できました', 100, '');
    } catch (e) {
      setStatus(cfg, project, 'error', '失敗', friendly(e));
      job.error = friendly(e); setStage(job, 'error', '失敗', job.progress, '');
    }
  });
  return job;
}

// ---- 6. まとめる ----
/**
 * 完成済みの複数セットを 1 つのセットにまとめる（例: アシュラ 8 + モブ太 8 + 掛け合い 8 → アニメ 24 個）。
 * 個数が多いほどお得感が出て選ばれやすいので、同じ種類のセットは上限（静止画 40 / アニメ 24）までまとめて出せるようにする。
 * スタンプ・決めポーズ・アニメのコマ・文字画像を番号を振り直してコピーし、書き出しまで行う。codex は使わない
 */
function mergeSets(cfg, ids, title) {
  const srcs = ids.map((id) => { const p = store.getProject(cfg.dataDir, id); if (!p) throw new Error('セットが見つかりません: ' + id); return p; });
  if (srcs.length < 2) throw new Error('まとめるセットを 2 つ以上指定してください');
  const kind = srcs[0].kind;
  if (srcs.some((p) => p.kind !== kind)) throw new Error('種類の違うセット（静止画とアニメ、LINE 用と Messenger 用など）は 1 つにまとめられません');
  const s = spec(kind);
  const doneOf = (p) => (p.stickers || []).filter((st) => st.status === 'done' && fs.existsSync(path.join(p.dir, st.file))).sort((a, b) => a.no - b.no);
  const total = srcs.reduce((a, p) => a + doneOf(p).length, 0);
  if (!s.counts.includes(total)) throw new Error(`合計 ${total} 個です。${s.label} は ${s.counts.join(' / ')} 個のどれかにする必要があります`);
  const chars = [];
  for (const p of srcs) for (const c of p.characters) if (!chars.some((x) => x.id === c.id)) chars.push(Object.assign({}, c, { referencePath: path.join(p.dir, c.ref) }));
  const first = srcs[0];
  const project = store.createProject(cfg.dataDir, kind, total, chars, { title: title || first.plan.title, mergedFrom: ids });
  const work = path.join(project.dir, 'work');
  const plan = Object.assign({}, first.plan, { title: title || first.plan.title, stickers: [] });
  project.stickers = [];
  let no = 0;
  for (const p of srcs) {
    for (const st of doneOf(p)) {
      no++;
      const old = st.no;
      const cp = (from, to) => { if (fs.existsSync(from)) fs.copyFileSync(from, to); };
      cp(path.join(p.dir, st.file), stickerPath(project, no));
      cp(rawPath(p, old), rawPath(project, no));
      cp(textPath(p, old), textPath(project, no));
      for (const f of fs.readdirSync(path.join(p.dir, 'work'))) {
        const m = f.match(new RegExp(`^frame_${z2(old)}_(\\d+)\\.png$`));
        if (m) cp(path.join(p.dir, 'work', f), path.join(work, `frame_${z2(no)}_${m[1]}.png`));
      }
      const ps = (p.plan.stickers || []).find((x) => x.no === old) || {};
      // 元セットの "both" は、まとめた後も同じ 2 人を指すように id を書き出す
      const who = prompts.whoIds(p, ps.who).join('+');
      plan.stickers.push(Object.assign({}, ps, { no, who: chars.length === 2 && who.includes('+') ? 'both' : who }));
      project.stickers.push(Object.assign({}, st, { no, file: `stickers/${z2(no)}.png`, history: [], from: `${p.id}#${z2(old)}` }));
      if (p === first && old === first.plan.mainNo) plan.mainNo = no;
      if (p === first && old === first.plan.tabNo) plan.tabNo = no;
    }
  }
  project.plan = plan;
  project.title = plan.title;
  project.status = 'done'; project.statusLabel = '完成（まとめたセット）';
  store.saveProject(cfg.dataDir, project);
  exportSet(cfg, project);
  return project;
}

async function environment() {
  return { codex: await which('codex') };
}

module.exports = { mergeSets, submit, generate, savePlan, replan, regenerate, recompose, exportSet, exportAlso, otherDest, listJobs, waitIdle, environment };
