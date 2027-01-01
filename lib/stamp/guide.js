// 書き出しに同梱する「使い方」ページ（スマホで開いて読む前提。文字は最小限・絵で分かる）。Node 標準のみ。
'use strict';

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function z2(n) { return String(n).padStart(2, '0'); }

const ICON = {
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M10.5 18.5h3"/>',
  smile: '<circle cx="12" cy="12" r="9.5"/><path d="M8 14.5c1 1.6 2.4 2.4 4 2.4s3-.8 4-2.4"/><path d="M9 9.5h.01M15 9.5h.01"/>',
  pencil: '<path d="M4 20l1-4.5L16.5 4a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M14.5 6l3 3"/>',
  photo: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><circle cx="8.5" cy="10" r="1.8"/><path d="M4 17.5l5-4.5 3.5 3 3-2.5 4.5 4"/>',
  check: '<circle cx="12" cy="12" r="9.5"/><path d="M7.5 12.5l3 3 6-6.5"/>',
  send: '<path d="M21.5 2.5L10.5 13.5"/><path d="M21.5 2.5l-7 19-4-8.5-8.5-4z"/>',
  plus: '<circle cx="12" cy="12" r="9.5"/><path d="M12 7.5v9M7.5 12h9"/>',
};
function ic(name) { return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`; }
function step(n, icon, title, sub) {
  return `<li><span class="n">${n}</span>${ic(icon)}<div><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</div></li>`;
}

/** project: セット、done: 完成したスタンプ（no 昇順） */
function buildPage(project, done) {
  const title = (project.plan && project.plan.title) || project.title || 'Messenger スタンプ';
  const phraseOf = (no) => { const p = (project.plan.stickers || []).find((x) => x.no === no); return (p && p.phrase) || ''; };
  const cells = done.map((st) => `<a href="photo/${z2(st.no)}.png" download><img src="sticker/${z2(st.no)}.png" alt="${esc(phraseOf(st.no))}" loading="lazy"><span>${z2(st.no)}</span></a>`).join('');
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} - 使い方</title>
<style>
*{box-sizing:border-box}
html{font-size:17px}
body{margin:0;font-family:"Hiragino Sans","Yu Gothic UI","Noto Sans JP",sans-serif;line-height:1.85;letter-spacing:.04em;color:#1d2433;background:#f3f6fb}
main{max-width:34rem;margin:0 auto;padding:1.4rem 1.1rem 3rem}
h1{font-size:1.45rem;line-height:1.5;margin:.4rem 0 1.4rem;text-wrap:balance}
.hint,li small{text-wrap:pretty}
h2{font-size:1.15rem;margin:2.2rem 0 .8rem;display:flex;align-items:center;gap:.6rem}
h2 .tag{flex:none;background:#0a7cff;color:#fff;font-size:.8rem;padding:.1rem .7rem;border-radius:.4rem}
h2 .tag.b{background:#7a4dff}
ol{list-style:none;margin:0;padding:0;background:#fff;border:1px solid #d9e1ee;border-radius:.9rem}
ol li{display:flex;align-items:center;gap:.8rem;padding:.9rem 1rem;border-top:1px solid #e8edf5}
ol li:first-child{border-top:0}
.n{flex:none;width:1.9rem;height:1.9rem;border-radius:50%;background:#0a7cff;color:#fff;font-weight:700;display:grid;place-items:center;letter-spacing:0}
.b + ol .n, ol.b .n{background:#7a4dff}
.ic{flex:none;width:2rem;height:2rem;fill:none;stroke:#0a7cff;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
ol.b .ic{stroke:#7a4dff}
li div{min-width:0}
li b{display:block;font-size:1.02rem}
li small{display:block;color:#5b6679;font-size:.86rem;line-height:1.6}
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:.5rem}
.grid a{position:relative;display:block;background:#fff;border-radius:.7rem;box-shadow:0 3px 0 #c9d3e3;padding:.25rem;text-decoration:none}
.grid a:active{transform:translateY(3px);box-shadow:none}
.grid img{display:block;width:100%;height:auto;aspect-ratio:1}
.grid span{display:block;text-align:center;font-size:.75rem;line-height:1.4;color:#5b6679;letter-spacing:0}
.hint{color:#5b6679;font-size:.9rem;margin:.6rem .2rem 0}
</style></head><body><main>
<h1>${esc(title)}</h1>

<h2><span class="tag">A</span>スタンプ一覧に入れる</h2>
<ol>
${step(1, 'phone', '画像をスマホに保存', 'photo の画像（白い背景）')}
${step(2, 'smile', 'トークで顔マーク', 'スタンプのタブを開く')}
${step(3, 'pencil', 'えんぴつ（作成）を押す', '出ないときはアプリを更新')}
${step(4, 'photo', '保存した画像を選ぶ', '自動で切り抜き。指で直せる')}
${step(5, 'check', '保存', '次からスタンプ一覧に並ぶ')}
</ol>
<p class="hint">えんぴつが無い・文字が切れるときは B で送れます。</p>

<h2><span class="tag b">B</span>画像のまま送る</h2>
<ol class="b">
${step(1, 'plus', 'トークで写真マーク', 'パソコンはドラッグ')}
${step(2, 'photo', 'sticker の画像を選ぶ', '背景が透明の 512px')}
${step(3, 'send', '送信', '')}
</ol>

<h2>スタンプ ${done.length} 個</h2>
<div class="grid">${cells}</div>
<p class="hint">押すと保存用の画像が開きます。</p>
</main></body></html>
`;
}

module.exports = { buildPage };
