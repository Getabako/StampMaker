#!/usr/bin/env node
/*
 * スタンプメーカー 〜LINE と Messenger のスタンプを、企画から書き出しまで〜 — ローカル起動サーバ / コマンドライン制作
 * （LINEスタンプメーカーに Messengerスタンプメーカーを統合。出し先は種類 kind で決まる: messenger なら Messenger 用、ほかは LINE 用）
 * 依存パッケージなし（Node 標準のみ）。静的ファイルを配信し、空きポートで起動してブラウザを自動で開く。
 * 生成はすべて codex CLI（サブスク）。有料 API は使わない。データはすべて ~/StampMaker-data/ に保存（外部送信なし）。
 * 統合前の Messenger 用の保存先（~/MessengerStamp-data/）にあるセットとキャラクターも、そのまま一覧に出て続きができる。
 *
 *   node bin/cli.js                              … サーバー起動（UI モード）
 *   node bin/cli.js run <brief.json>             … 画面なしで 1 セット作り切る（企画→画像→ZIP）
 *   node bin/cli.js plan <brief.json>            … 企画（セリフ一覧）だけ作る
 *   node bin/cli.js generate <setId>             … 企画済みのセットを描いて ZIP まで
 *   node bin/cli.js recompose <setId>            … アニメを描いたコマから組み直す（文字の動きの調整後など・codex 不要）
 *   node bin/cli.js regen <setId> <no> [指示]    … 作り直す（<no> は 3 や 1,2,5 のように複数可）
 *   node bin/cli.js export <setId>               … ZIP を作り直す
 *   node bin/cli.js export <setId> messenger     … LINE 用に作ったセットを Messenger 用にも書き出す（描き直さない）
 *   node bin/cli.js export <setId> line          … Messenger 用に作ったセットを LINE 用にも書き出す（描き直さない）
 *   node bin/cli.js merge "<タイトル>" <setId> <setId> ...  … 同じ種類のセットを 1 つにまとめる（静止画 40 / アニメ 24 まで）
 *   node bin/cli.js characters                   … 登録済みキャラクター一覧
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const { resolveLicense, activateByEmail, LOCK_MESSAGE, JOIN_URL } = require('../lib/ashura/license.js');
const configMod = require('../lib/stamp/config.js');
const store = require('../lib/stamp/store.js');
const pipeline = require('../lib/stamp/pipeline.js');
const { SPECS, TEXT_LIMITS, destOf } = require('../lib/stamp/specs.js');

const ROOT = path.resolve(__dirname, '..');
const START_PORT = parseInt(process.env.PORT || '4594', 10);

// --- アシュラ会員ライセンス ---
let licensePromise = null;
// 判定は license.js が覚えて裏で確かめ直す（2026-11-11）。起動時の判定を持ち続けず、毎回そこに聞く
function getLicense() {
  licensePromise = resolveLicense().catch(() => ({ mode: 'free', message: LOCK_MESSAGE }));
  return licensePromise;
}

// --- 共通ヘルパ ---
function sendJSON(res, obj, status) {
  res.writeHead(status || 200, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req, limit) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > (limit || 5e6)) req.destroy(); });
    req.on('end', () => resolve(body));
    req.on('error', () => resolve(body));
  });
}
async function readJSONBody(req, limit) { try { return JSON.parse(await readBody(req, limit)) || {}; } catch { return {}; } }
// 画面に出す場所は、自分の名前が入った部分を ~ に置きかえる（画面を人に見せても名前が出ないように）
function tilde(p) { const h = require('os').homedir(); const s = String(p || ''); return s === h || s.startsWith(h + path.sep) ? '~' + s.slice(h.length) : s; }
function openPath(p) {
  const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  exec(`${opener} "${p}"`, () => {});
}
function specsForClient() {
  const out = {};
  for (const [k, s] of Object.entries(SPECS)) out[k] = { dest: s.dest, label: s.label, short: s.short, counts: s.counts, animated: s.animated, hint: s.hint, size: s.sticker };
  return out;
}

// 画面に出すエラーは日本語の案内だけ（英語の文や、自分の名前が入った場所は出さない）
function friendlyError(e) {
  const m = String((e && e.message) || '');
  if (/[ぁ-んァ-ヶ一-龠]/.test(m) && !m.includes(require('os').homedir())) return m;
  console.error('[stampmaker] ' + m);
  return 'うまくいきませんでした。少し待ってから、もう一度やり直してください。';
}

// --- API ---
async function handleActivate(req, res) {
  const { email } = await readJSONBody(req);
  try {
    const r = await activateByEmail(String(email || ''));
    if (r.activated) { licensePromise = null; await getLicense(); }
    sendJSON(res, r);
  } catch (e) { sendJSON(res, { activated: false, message: e.message }, 500); }
}
function handleLicense(req, res) {
  getLicense().then((lic) => sendJSON(res, { mode: lic.mode, message: lic.message, joinUrl: JOIN_URL }));
}
async function handleConfigGet(req, res) {
  const cfg = configMod.loadConfig();
  sendJSON(res, { config: Object.assign({}, cfg, { dataDir: tilde(cfg.dataDir) }), configPath: tilde(configMod.CONFIG_PATH), specs: specsForClient(), textLimits: TEXT_LIMITS, characters: store.listCharacters(cfg.dataDir).map(publicChar), env: await pipeline.environment() });
}
async function handleConfigPost(req, res) {
  const body = await readJSONBody(req);
  try { const cfg = configMod.saveConfig(body); sendJSON(res, { ok: true, config: Object.assign({}, cfg, { dataDir: tilde(cfg.dataDir) }), env: await pipeline.environment() }); }
  catch (e) { sendJSON(res, { error: friendlyError(e) }, 400); }
}
function publicChar(c) { return { id: c.id, name: c.name, description: c.description, speech: c.speech, bundled: !!c.bundled, image: `/characters/${encodeURIComponent(c.id)}/reference.png` }; }
function handleCharacters(req, res) {
  const cfg = configMod.loadConfig();
  sendJSON(res, { characters: store.listCharacters(cfg.dataDir).map(publicChar) });
}
async function handleCharacterAdd(req, res) {
  const body = await readJSONBody(req, 40e6);
  const cfg = configMod.loadConfig();
  let tmp = '';
  try {
    let imagePath = String(body.imagePath || '').trim().replace(/^~(?=$|\/)/, require('os').homedir());
    // 画面で選んだ画像（PNG）は中身がそのまま届く。いったんファイルに置いてから登録する
    const m = /^data:image\/png;base64,(.+)$/.exec(String(body.imageData || ''));
    if (body.imageData && !m) throw new Error('PNG の画像を選んでください');
    if (m) {
      tmp = path.join(cfg.dataDir, 'characters', `.upload_${Date.now()}.png`);
      fs.mkdirSync(path.dirname(tmp), { recursive: true });
      fs.writeFileSync(tmp, Buffer.from(m[1], 'base64'));
      imagePath = tmp;
    }
    if (!imagePath) throw new Error('キャラクターの画像を選んでください');
    const c = store.addCharacter(cfg.dataDir, body, imagePath);
    sendJSON(res, { ok: true, character: publicChar(c) });
  } catch (e) { sendJSON(res, { error: String(e.message || '').replace(tmp || '\u0000', '選んだ画像') }, 400); }
  finally { if (tmp) try { fs.rmSync(tmp, { force: true }); } catch {} }
}
function handleCharacterDelete(req, res, id) {
  const cfg = configMod.loadConfig();
  sendJSON(res, { ok: store.deleteCharacter(cfg.dataDir, id) });
}
function serveCharacterImage(req, res, id) {
  const cfg = configMod.loadConfig();
  const c = store.getCharacter(cfg.dataDir, id);
  if (!c) { res.writeHead(404); return res.end('Not Found'); }
  serveFile(res, c.referencePath, { 'Cache-Control': 'no-store' });
}

function parseCreate(body) {
  let kind = String(body.kind || 'static');
  // 出し先を target（または dest）で書いてもよい: { "kind": "static", "target": "messenger" } は Messenger 用
  if (String(body.target || body.dest || '') === 'messenger' && kind === 'static') kind = 'messenger';
  const count = parseInt(body.count, 10);
  const characterIds = Array.isArray(body.characterIds) ? body.characterIds.map(String) : String(body.characterId || '').split(',').map((s) => s.trim()).filter(Boolean);
  const brief = Object.assign({}, body.brief || {});
  for (const k of ['title', 'theme', 'audience', 'tone', 'language', 'phrases', 'notes', 'textMode', 'frames']) if (brief[k] != null) brief[k] = String(brief[k]).trim();
  return { kind, count, characterIds, brief };
}
async function handleCreate(req, res) {
  const body = await readJSONBody(req);
  const cfg = configMod.loadConfig();
  const lic = await getLicense();
  try {
    const { kind, count, characterIds, brief } = parseCreate(body);
    const { project, job } = pipeline.submit(cfg, lic, kind, count, characterIds, brief, { auto: body.auto !== false });
    sendJSON(res, { ok: true, projectId: project.id, jobId: job.id });
  } catch (e) { sendJSON(res, { error: friendlyError(e) }, 400); }
}
function handleSets(req, res) {
  const cfg = configMod.loadConfig();
  sendJSON(res, { sets: store.listProjects(cfg.dataDir), dataDir: tilde(cfg.dataDir) });
}
function getSet(res, id) {
  const cfg = configMod.loadConfig();
  const p = store.getProject(cfg.dataDir, id);
  if (!p) { sendJSON(res, { error: 'not found' }, 404); return null; }
  return { cfg, p };
}
function handleSetGet(req, res, id) {
  const g = getSet(res, id); if (!g) return;
  const { cfg, p } = g;
  const out = Object.assign({}, p, { dir: tilde(p.dir), dest: destOf(p.kind), otherDest: pipeline.otherDest(p) });
  sendJSON(res, out);
}
async function handleSetAction(req, res, id, action, no) {
  const g = getSet(res, id); if (!g) return;
  const { cfg, p } = g;
  const body = await readJSONBody(req);
  const lic = await getLicense();
  try {
    if (action === 'plan') return sendJSON(res, { ok: true, plan: pipeline.savePlan(cfg, p, body).plan });
    if (action === 'replan') { const job = pipeline.replan(cfg, p, String(body.instruction || '').trim() || '全体をより使いやすく'); return sendJSON(res, { ok: true, jobId: job.id }); }
    if (action === 'generate') { const job = pipeline.generate(cfg, lic, p); return sendJSON(res, { ok: true, jobId: job.id }); }
    if (action === 'regen') { const job = pipeline.regenerate(cfg, p, parseInt(no, 10), String(body.instruction || '').trim(), body.patch || null); return sendJSON(res, { ok: true, jobId: job.id }); }
    if (action === 'export') { pipeline.exportSet(cfg, p); return sendJSON(res, { ok: true, outputs: p.outputs }); }
    // もう一方の出し先用にも書き出す（LINE 用のセット → Messenger 用、Messenger 用のセット → LINE 用）
    if (action === 'export-also') { pipeline.exportAlso(cfg, p); return sendJSON(res, { ok: true, outputs: p.outputs }); }
    if (action === 'open') { openPath(body.what === 'zip' && p.outputs && p.outputs.zip ? path.join(p.dir, 'export') : p.dir); return sendJSON(res, { ok: true }); }
    sendJSON(res, { error: 'unknown action' }, 404);
  } catch (e) { sendJSON(res, { error: friendlyError(e) }, 400); }
}
function handleDelete(req, res, id) {
  const cfg = configMod.loadConfig();
  sendJSON(res, { ok: store.deleteProject(cfg.dataDir, id) });
}
function serveProjectFile(req, res, id, rel) {
  const cfg = configMod.loadConfig();
  const dir = store.projectDir(cfg.dataDir, id);
  if (!dir) { res.writeHead(404); return res.end('Not Found'); }
  const fp = path.normalize(path.join(dir, rel));
  if (!fp.startsWith(dir)) { res.writeHead(403); return res.end('Forbidden'); }
  // 保存するときの名前（英数字だけの予備の名前）。Messenger 用の ZIP かどうかで分ける
  const p = store.getProject(cfg.dataDir, id);
  const top = rel.split('/')[0];
  const messenger = top === 'export-messenger' || (top === 'export' && p && destOf(p.kind) === 'messenger');
  serveFile(res, fp, { 'Cache-Control': 'no-store' }, messenger ? 'messenger-stamp.zip' : 'line-stamp.zip');
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.md': 'text/markdown; charset=utf-8', '.zip': 'application/zip',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};
function serveFile(res, filePath, extraHeaders, zipName) {
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not Found'); }
    const ext = path.extname(filePath).toLowerCase();
    const h = Object.assign({ 'Content-Type': MIME[ext] || 'application/octet-stream' }, extraHeaders || {});
    // ファイル名に日本語が入るので、決まった書き方（filename*）で渡す（そのまま入れるとサーバーが止まる）
    if (ext === '.zip') h['Content-Disposition'] = `attachment; filename="${zipName || 'line-stamp.zip'}"; filename*=UTF-8''${encodeURIComponent(path.basename(filePath))}`;
    res.writeHead(200, h);
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = (req.url || '/').split('?')[0];
    const m = req.method;
    const seg = url.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });

    if (seg[0] === 'api') {
      const a = seg[1];
      // 会員でないときは、作る・変える操作を受けない。通すのは 見る・保存する（GET）、消す、フォルダを開く、会員認証 だけ
      const openOp = m === 'GET' || m === 'DELETE' || a === 'activate' || a === 'open-data-dir' || (a === 'sets' && seg[3] === 'open' && !seg[4]);
      if (!openOp && (await getLicense()).mode !== 'full') return sendJSON(res, { error: LOCK_MESSAGE, needMember: true, locked: true }, 403);
      if (m === 'GET' && a === 'license') return handleLicense(req, res);
      if (m === 'POST' && a === 'activate') return handleActivate(req, res);
      if (m === 'GET' && a === 'config') return handleConfigGet(req, res);
      if (m === 'POST' && a === 'config') return handleConfigPost(req, res);
      if (a === 'characters') {
        if (m === 'GET') return handleCharacters(req, res);
        if (m === 'POST' && !seg[2]) return handleCharacterAdd(req, res);
        if (m === 'DELETE' && seg[2]) return handleCharacterDelete(req, res, seg[2]);
      }
      if (m === 'POST' && a === 'create') return handleCreate(req, res);
      if (m === 'GET' && a === 'jobs') return sendJSON(res, { jobs: pipeline.listJobs() });
      if (a === 'sets') {
        if (m === 'GET' && !seg[2]) return handleSets(req, res);
        if (m === 'GET' && seg[2] && !seg[3]) return handleSetGet(req, res, seg[2]);
        if (m === 'DELETE' && seg[2]) return handleDelete(req, res, seg[2]);
        if (m === 'POST' && seg[2] && seg[3] === 'stickers' && seg[4] && seg[5] === 'regen') return handleSetAction(req, res, seg[2], 'regen', seg[4]);
        if (m === 'POST' && seg[2] && seg[3]) return handleSetAction(req, res, seg[2], seg[3]);
      }
      if (m === 'POST' && a === 'open-data-dir') { openPath(configMod.loadConfig().dataDir); return sendJSON(res, { ok: true }); }
      return sendJSON(res, { error: 'not found' }, 404);
    }
    if (seg[0] === 'files' && seg[1]) return serveProjectFile(req, res, seg[1], seg.slice(2).join('/'));
    if (seg[0] === 'characters' && seg[1] && seg[2] === 'reference.png') return serveCharacterImage(req, res, seg[1]);

    let urlPath = decodeURIComponent(url);
    if (urlPath === '/') urlPath = '/index.html';
    const filePath = path.normalize(path.join(ROOT, urlPath));
    if (!filePath.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
    serveFile(res, filePath);
  } catch (e) {
    res.writeHead(500); res.end('Server Error');
  }
});

function listen(port, triesLeft) {
  server.once('error', (e) => {
    if (e.code === 'EADDRINUSE' && triesLeft > 0) listen(port + 1, triesLeft - 1);
    else { console.error('起動に失敗しました:', e.message); process.exit(1); }
  });
  // このパソコンの中（127.0.0.1）だけで待ち受ける。同じ Wi-Fi のほかの機器からは開けない
  server.listen(port, '127.0.0.1', () => {
    const url = `http://localhost:${port}`;
    console.log('');
    console.log('  スタンプメーカー 〜LINE と Messenger のスタンプを、企画から書き出しまで〜');
    console.log('  ' + url);
    console.log('  データ保存先: ' + configMod.loadConfig().dataDir);
    console.log('  終了するには Ctrl+C を押してください。');
    console.log('');
    try { fs.mkdirSync(configMod.loadConfig().dataDir, { recursive: true }); } catch {}
    getLicense().catch(() => {});
    if (process.env.STAMPMAKER_NO_OPEN) return;
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start ""' : 'xdg-open';
    exec(`${opener} ${url}`, () => {});
  });
}

// --- コマンドライン ---
function progressTimer(job, tag) {
  return setInterval(() => { process.stdout.write(`\r[stampmaker] ${job.stageLabel} ${job.progress}% ${job.detail ? '- ' + job.detail.slice(0, 70) : ''}   `); }, 2000);
}
function printOutputs(cfg, id) {
  const p = store.getProject(cfg.dataDir, id);
  console.log('');
  if (p.status !== 'done' && p.status !== 'planned') { console.error('[stampmaker] 失敗: ' + p.error); process.exit(1); }
  console.log(`[stampmaker] ${p.statusLabel}: ${p.dir}`);
  if (p.plan) console.log(`  タイトル: ${p.plan.title}`);
  if (p.outputs && p.outputs.zip) {
    console.log(`  ZIP: ${path.join(p.dir, p.outputs.zip)}`);
    if (p.outputs.problems && p.outputs.problems.length) console.log('  要確認: ' + p.outputs.problems.join(' / '));
    if (p.outputs.guide) console.log(`  使い方ページ: ${path.join(p.dir, p.outputs.guide)}`);
    const also = p.outputs.also;
    if (also && also.zip) {
      console.log(`  ${also.dest === 'messenger' ? 'Messenger' : 'LINE'} 用の ZIP: ${path.join(p.dir, also.zip)}`);
      if (also.problems && also.problems.length) console.log('  要確認: ' + also.problems.join(' / '));
    }
  }
  const bad = (p.stickers || []).filter((s) => s.status !== 'done');
  if (bad.length) console.log('  未完成: ' + bad.map((s) => String(s.no).padStart(2, '0') + (s.issue ? '(' + s.issue + ')' : '')).join(', '));
  process.exit(0);
}
async function cliCreate(briefPath, auto) {
  const cfg = configMod.loadConfig();
  fs.mkdirSync(cfg.dataDir, { recursive: true });
  const spec = JSON.parse(fs.readFileSync(briefPath, 'utf8'));
  const { kind, count, characterIds, brief } = parseCreate(spec);
  const lic = await getLicense();
  const { project, job } = pipeline.submit(cfg, lic, kind, count, characterIds, brief, { auto });
  console.log(`[stampmaker] ${project.kindLabel} ${project.count} 個 を開始します: ${project.id}`);
  const t = progressTimer(job);
  await pipeline.waitIdle(); clearInterval(t);
  printOutputs(cfg, project.id);
}
async function cliGenerate(id) {
  const cfg = configMod.loadConfig();
  const p = store.getProject(cfg.dataDir, id);
  if (!p) { console.error('セットが見つかりません: ' + id); process.exit(1); }
  const lic = await getLicense();
  const job = pipeline.generate(cfg, lic, p);
  const t = progressTimer(job);
  await pipeline.waitIdle(); clearInterval(t);
  printOutputs(cfg, id);
}
async function cliRegen(id, no, instruction) {
  const cfg = configMod.loadConfig();
  const p = store.getProject(cfg.dataDir, id);
  if (!p) { console.error('セットが見つかりません: ' + id); process.exit(1); }
  const job = pipeline.regenerate(cfg, p, no, instruction || '', null);
  const t = progressTimer(job);
  await pipeline.waitIdle(); clearInterval(t);
  printOutputs(cfg, id);
}
function cliExport(id, dest) {
  const cfg = configMod.loadConfig();
  const p = store.getProject(cfg.dataDir, id);
  if (!p) { console.error('セットが見つかりません: ' + id); process.exit(1); }
  if (dest && dest !== 'line' && dest !== 'messenger') throw new Error('出し先は line か messenger です');
  // 出し先を書いたとき: セットの出し先と違えば「もう一方の出し先用にも書き出す」
  if (dest && dest !== destOf(p.kind)) pipeline.exportAlso(cfg, p);
  else pipeline.exportSet(cfg, p);
  printOutputs(cfg, id);
}

const [, , cmd, arg, arg2, ...rest] = process.argv;
const fail = (e) => { console.error(e.message); process.exit(1); };
// 終わったら明示的に抜ける（残ったタイマー等で CLI が終了しないのを防ぐ）
const finish = () => process.exit(0);
// 作るコマンドは会員だけ（キャラクター一覧を見る・起動は通す）
const MAKE_CMDS = ['run', 'plan', 'generate', 'regen', 'recompose', 'export', 'merge'];
function main() {
if (cmd === 'run' && arg) cliCreate(arg, true).then(finish, fail);
else if (cmd === 'plan' && arg) cliCreate(arg, false).then(finish, fail);
else if (cmd === 'generate' && arg) cliGenerate(arg).then(finish, fail);
else if (cmd === 'regen' && arg && arg2) cliRegen(arg, arg2, rest.join(' ')).then(finish, fail);
else if (cmd === 'recompose' && arg) { try { const cfg = configMod.loadConfig(); const p = store.getProject(cfg.dataDir, arg); if (!p) throw new Error('セットが見つかりません: ' + arg); pipeline.recompose(cfg, p); printOutputs(cfg, arg); } catch (e) { fail(e); } }
else if (cmd === 'export' && arg) { try { cliExport(arg, arg2); } catch (e) { fail(e); } }
else if (cmd === 'merge' && arg && arg2) { try { const cfg = configMod.loadConfig(); const p = pipeline.mergeSets(cfg, [arg2, ...rest], arg); printOutputs(cfg, p.id); } catch (e) { fail(e); } }
else if (cmd === 'characters') { for (const c of store.listCharacters(configMod.loadConfig().dataDir)) console.log(`${c.id}\t${c.name}\t${c.referencePath}`); }
else listen(START_PORT, 20);
}
if (MAKE_CMDS.includes(cmd)) getLicense().then((lic) => { if (lic.mode !== 'full') { console.error('[stampmaker] ' + LOCK_MESSAGE); process.exit(1); } main(); });
else main();
