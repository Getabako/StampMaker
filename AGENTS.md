# スタンプメーカー（StampMaker）— 作業指示

LINE 用と Messenger 用のスタンプを作る道具（2027-01-01 に「Messengerスタンプメーカー」を統合。フォルダ名・id は `StampMaker` / `stamp-maker` のまま）。キャラ画像 → セリフの企画 → 1 個ずつ描く → 点検、までは共通で、最後の書き出しだけ出し先ごとに違う。**出し先は種類 `kind` で決まる**: `messenger` なら Messenger 用、それ以外（static / big / message / animation / emoji）は LINE 用。

## 使い方の案内 — 最初の返答で一言だけ添える

ユーザーの最初のメッセージへの返答に、次の案内を短く添える（毎回は不要・これ以上足さない）。「モード」という言葉は使わず、2 つから選ばせない:
「作りたいものを、そのまま言ってください（例: 『このキャラで毎日使える LINE スタンプ 32 個作って』『Messenger 用のスタンプを 16 個作って』『動くスタンプにして』『03 のセリフを変えて作り直して』『このセットを Messenger 用にも出して』）。『起動して』と言えば、画面を見ながら作れます。」
ユーザーがもうやりたいことを言っているなら、この案内は出さずにすぐ始め、できあがりの報告の最後に「『起動して』と言えば、画面を見ながら直せます」とだけ添える。

- **AIモード**: ユーザーが「スタンプを作って」「〇〇のセットを作って」「△△を直して」と言ったら、UI を起動せずに、このフォルダの仕組みでチャット上から結果を作り切る。手順:
  1. キャラクターを確認する: `node bin/cli.js characters`（同梱: `ashura`=アシュラくん、`mobuta`=モブ太）。新しいキャラなら `~/StampMaker-data/characters/<id>/` に `reference.png`（透過 PNG か単色背景）と `character.json`（name / description / speech）を置く
  2. 依頼を `examples/*.json` と同じ形の JSON にまとめる（`kind` = static / big / message / animation / emoji（ここまで LINE 用）/ **messenger（Messenger 用。個数 8 / 16 / 24 / 32 / 40）**。「LINE とも Messenger とも言われていない」ときは LINE 用（static）で作り、できあがりの報告で「Messenger 用にも出せます」と一言添える。`count` は種類ごとの選択肢、`characterIds` は 1〜20 人（3 人以上は「オールスター」: 各スタンプの who は 1 人の id か `id+id` の 2 人。企画は全キャラを満遍なく登場させ、偏りは `varietyIssues()` が検出して手直しさせる。描く・点検・コマ作りでは who のキャラの参照画像だけを codex に渡す）、`brief` は theme / audience / tone / textMode / phrases / notes / frames）
  3. `node bin/cli.js run <その JSON>` で企画 → 画像 → 点検 → （アニメ）→ ZIP まで一気に作る。企画だけ先に見せるなら `plan`、その後 `generate <setId>`。**長い（静止画 1 個 1〜2 分、アニメ 1 個 3〜5 分）ので nohup で常駐させて終了を見張る**
  4. 出力は `~/StampMaker-data/sets/<setId>/`。`export/<setId>.zip`（LINE Creators Market にそのままアップロードできる）と `export/README.md`（説明文・セリフ一覧・申請メモ）、`export/line-autofill.html`（登録画面の一括入力。「作品が確認できるURL」「その他、補足事項」は設定の既定値より project.json の `plan.workUrl` / `plan.reviewNote` が優先。既定と違うキャラのセットでは必ずこの 2 つを plan に入れて `export` し直す）、`stickers/NN.png`（各スタンプ）を報告する
     - **Messenger 用（kind: messenger）の出力**は `export/` に `sticker/NN.png`（透過 512x512）・`photo/NN.png`（白背景 1024x1024）・`sheet.png`（一覧）・`guide.html`（使い方）・`<setId>.zip`（全部入り）。LINE の申請用のファイル（main / tab / 一括入力）は作らない
     - **もう一方の出し先にも出す（描き直さない・codex を使わない）**: LINE 用のセットを Messenger 用にも → `node bin/cli.js export <setId> messenger`（`export-messenger/` にできる。動くスタンプは不可）。Messenger 用のセットを LINE 用にも → `node bin/cli.js export <setId> line`（`export-line/` に静止画スタンプとして、main / tab / 申請メモ / 一括入力つきでできる）。一度作っておくと、そのあと 1 個作り直したり `export` し直したりしたときに、もう一方のぶんも一緒に作り直される
  5. **まとめて売る**: 個数が多いほどお得感が出るので、同じ種類のセットは上限までまとめられる。`node bin/cli.js merge "<タイトル>" <setId> <setId> ...`（合計が静止画 8/16/24/32/40・アニメ 8/16/24 のどれかになること。静止画とアニメは LINE の決まりで 1 つにできない。Messenger 用どうしもまとめられる。LINE 用と Messenger 用は混ぜられない）。まとめたら project.json の plan.title / description / titleEn / descriptionEn を新しい中身に合わせて直し、`export <setId>` で書き出し直す
  6. 修正は **1 個単位**: `node bin/cli.js regen <setId> <no> "指示"`（セリフ変更は project.json の plan を直すか UI で）。企画全体の手直しは UI の「手直しする」または plan JSON を直して `generate`
  - 生成はすべて codex CLI（サブスク）の image_gen。**有料 API（OpenAI / Gemini / Claude API 等）は使わない。** codex が 429（上限）を返したら時間を置いて `generate <setId>`（未完成の分だけ描く）
  - ツール自体の改造・カスタマイズもこのモードで行う。直したら `node --check` で確認（ビルド不要・素の node）
- **UIモード**: 「起動して」「UIモード」「画面を開いて」「立ち上げて」等と言われたら、**手順を自分で組み立てず**、次のコマンドをそのまま実行する:
  - macOS / Linux: `bash ashura-start.sh`
  - Windows: `powershell -NoProfile -ExecutionPolicy Bypass -File ashura-start.ps1`

  このスクリプトが Node 確認・サーバー起動・ブラウザ表示まで全部行う。最後に出力される `ASHURA_URL=...` の URL を「起動しました: URL」と 1 行で報告する。
  スクリプトが失敗した時だけ、その出力と `.ashura/server.log` を読んで原因を直し、もう一度 `bash ashura-start.sh` を実行する。停止は `bash ashura-start.sh stop`。

## Messenger のスタンプについて（聞かれたらこのとおり答える）

- Messenger には、LINE Creators Market のような「スタンプのセットを登録・販売する場所」が無い（2026-12 時点）。Messenger 用に作るのは **自分と仲間がトークで使うためのスタンプ**
- 使い方は 2 つ（書き出しの中の `guide.html` に絵つきで同じ内容）:
  - **A. スタンプ一覧に入れる**: `photo/` の画像をスマホに保存 → トークの顔マーク → スタンプのタブ → えんぴつ（作成）→ 画像を選ぶ（自動で切り抜かれる）→ 保存。次からスタンプ一覧に並ぶ。えんぴつが出ないときは Messenger アプリを更新する（地域・版によって出ないことがある）
  - **B. 画像のまま送る**: `sticker/` の透過画像をトークに送る（パソコンの messenger.com ならドラッグ）
- スマホへの渡し方: ZIP を AirDrop / Google ドライブ / 自分あてのトークに送る、のどれか
- 動くスタンプ（APNG）は LINE 専用。Messenger 用は動かない絵だけ

## 統合前の Messengerスタンプメーカーのデータ

- 以前の保存先 `~/MessengerStamp-data/`（そこの config.json で保存先を変えていたら、その場所）にあるセットとキャラクターは、**移さずにその場所のまま**「作ったもの」「キャラ」に出て、続き（作り直し・書き出し・もう一方の出し先にも出す・消す）ができる。新しく作るセットは `~/StampMaker-data/` に入る
- そこのセットは project.json の種類が `static` のまま（512px）。読むときに Messenger 用として扱い、書くときも `static` のまま書く（`lib/stamp/store.js` の `adoptLegacy` / `saveProject`）。古いツールで開いても壊れない
- お試し用に保存先を分けているとき（`STAMPMAKER_DATA_DIR`）は、`MESSENGERSTAMP_DATA_DIR` を指定したときだけ以前の保存先を読む

## 起動の作法（手動フォールバック。通常は上記 ashura-start.sh を実行する）

1. Node.js 24 以上があるか確認する（`node --version`）。無ければ `brew install node`
2. 依存パッケージのインストールは不要（Node 標準モジュールのみ。PNG / APNG / ZIP も自前）
3. `node bin/cli.js` で起動（ポート 4594 を起点に空きポートを自動選択）。ブラウザが自動で開く
4. 生成には codex CLI（ChatGPT サブスク）が必要。`codex --version`（0.150 以上）、無ければ `brew install codex`、未ログインなら `codex login`
5. 会員認証について: アシュラ会員専用（30 日無料の期間中も会員）。会員でないときは、作る操作（企画・制作・作り直し・書き出し・キャラクターの登録・`run` などのコマンド）はすべて断られ、画面の上に「会員専用です」の案内が出る。そこに会員のメールアドレスを入れると使えるようになる。これまでに作ったスタンプは、会員でなくなっても見る・保存する・消すことができる

## 仕組み（直すときに読む）

- `lib/stamp/specs.js` — 種類ごとの仕様。LINE Creators Market の仕様（サイズ・個数・コマ数・文字数。公式ガイドラインが変わったらここだけ直す）と、Messenger 用（`messenger`: 512x512・余白 16、白背景 1024、個数）。各種類の `dest`（`line` / `messenger`）が出し先で、`destOf(kind)` で引く
- `lib/stamp/prompts.js` — codex への指示文。企画（売れる構成ルール）／画像（マゼンタ背景・文字の描き方）／アニメのコマ／点検／企画の手直し。Messenger 用のときだけ言い回しが変わり（販売しない・よく使われる構成）、「セリフをキャラのすぐそばに置き、ひとかたまりに描く」が足される（アプリの自動切り抜きで文字が取り残されないように）
- **絵の豊かさ（2026-10-15 方針）**: 各スタンプは「場面」として企画する（pose は 25〜60 文字の具体的な場面、framing=顔アップ/上半身/全身/引き、angle=正面/斜め/横/後ろ/見上げ/見下ろし、props=小物・場面要素）。正面は 4 割まで、7 割以上に小物・場面要素、マンガ記号は積極的に。企画後に `varietyIssues()` が機械判定し、単調なら codex に 1 回手直しさせる。参照画像の正面立ちポーズをなぞらせない
- `lib/stamp/pipeline.js` — 企画 → 画像（バッチ・並列）→ 点検（文字崩れ・キャラ崩れを codex に見せて不備は指示付きで描き直し）→ アニメ（コマ生成 → 共通枠で切り出し → APNG）→ 書き出し。書き出しは出し先ごとに `exportLine`（main / tab / NN.png を仕様検査して ZIP・申請メモ・一括入力）と `exportMessenger`（sticker / photo / sheet.png / guide.html / ZIP）。`exportSet` がセットの出し先ぶんを `export/` に、`exportAlso` がもう一方の出し先ぶんを `export-line/` か `export-messenger/` に書く（元の絵 work/raw_NN.png から枠に収め直すだけ。結果は project.json の `outputs.also`）
- `lib/stamp/guide.js` — Messenger 用の書き出しに同梱する使い方ページ（スマホ向け・文字は最小限・アイコン付き）
- `lib/stamp/image.js` `png.js` `zip.js` — 透過キー（#FF00FF）・トリム・面積平均縮小・合成、PNG/APNG エンコード、ZIP
- 画像は常に「1024 正方形（BIG は縦長）・マゼンタ背景」で描かせ、ツール側でマゼンタだけ透過して枠に収める（白をキャラに残すため。AnimeMaker と同じ方式）
- 文字は image_gen に描かせる。崩れは点検で拾って描き直す。どうしても直らないときは「文字なし」にして逃がす
- **文字のデザイン（2026-10-15 方針）**: 黒一色の単調な文字は NG。企画で 1 個ずつ `textStyle`（セリフの内容に合う書体・グラデや色分けの配色・内フチ/ツヤ/立体影の飾り）を決め、画像・文字画像はそのとおりに描かせる。全スタンプ共通で「いちばん外側は太い白フチ」、ピンク・マゼンタ・紫は抜き色に近いので使わない。アニメの文字画像は 1 文字ずつ切り分けるので、文字から離れた飾りは描かせない
- **アニメの動き（2026-10-15 方針）**: ゆらゆら・小さな傾きは NG。企画の `motion` は大ジャンプ・飛び込み・一回転など大きな動き、コマは「ため → 勢い → 決め → 余韻」で描かせる。さらにツール側（`lib/stamp/textanim.js`）でキャラ全体を `charMotion`（ジャンプ / ぴょんぴょん / ズーム / 左右に揺れる / ぶるぶる / なし。つぶし・伸ばし付き）で動かし、文字は `textMotion`（跳ねる / ぐっと拡大 / 波 / ぶるぶる / くるっと回転 / ポンポン出てくる / びよーん）で 1 文字ずつ動かす。1 秒 20 コマ × 4 ループ、256 色に減色して 1MB 以内に収める（`png.encodeAPNG(..., { indexed: true })`）。文字の切り分け（`textanim.splitGlyphs` / `glyphImages`）は、列の切れ目の塊と文字を「見込み幅（小さい ゃ・っ や ！ は狭い）」で対応づけ、白フチでつながった塊は外側の白を除いた中身で文字ごとに分け、各文字に白フチを丸ごと持たせる（白い切れ目・細い白線を出さない）
- アニメの 1 コマ目は静止画と同じ決めポーズ（一覧に出る静止画になる）。LINE は 1 回の再生が 1〜4 秒ちょうど（端数はアップロードでエラー）なので、コマを 1 回 1 秒に割り振ってループ 4 回（計 4 秒）にする。アニメのメイン画像（main.png）も APNG で書き出す（静止画だとエラー）
- 保存先は `~/StampMaker-data`。お試し用に分けるときは環境変数 `STAMPMAKER_DATA_DIR`（このときは以前の Messenger 用の保存先も読まない。読ませるなら `MESSENGERSTAMP_DATA_DIR` も指定）
- ZIP を保存するときの名前は日本語入り。`Content-Disposition` は `filename="line-stamp.zip"`（Messenger 用は `messenger-stamp.zip`）に加えて `filename*=UTF-8''...` で渡す（日本語をそのまま入れるとサーバーが止まる。`bin/cli.js` の `serveFile`。消さない）
- 画面の決まり: 最初に「どこで使う？」を絵つきの札（LINE / Messenger）で選ぶ。上に段階（絵を入れる → 作る → 保存して使う）。入力は「使う場面」だけで作れる（ほかは「こまかく決める」の中）。LINE の種類（スタンプ / BIG / メッセージ / 動くスタンプ / 絵文字）は LINE を選んだときだけ出す。できあがりの下に「もう一方でも使う」の札。alert / confirm は使わず、下のお知らせ（toast）と 2 回押しで消すボタン。画面に出すエラーは日本語の案内だけ（`friendly()` / `friendlyError()`）。画面に出す場所は `~` に置きかえる（`tilde()`）
