# スタンプメーカー 〜LINE と Messenger のスタンプを、企画から書き出しまで〜

キャラクター画像 1 枚から、**使いやすい構成のスタンプセット**を企画し、1 個ずつ描き、出し先に合わせた形で書き出すローカルツールです（LINEスタンプメーカーに、Messengerスタンプメーカーを統合しました）。

| 出し先 | できるもの |
|---|---|
| **LINE** | LINE Creators Market に**そのままアップロードできる ZIP**（仕様を自動で検査）。種類: スタンプ（静止画）/ BIG / メッセージ / アニメーション（APNG）/ LINE 絵文字 |
| **Messenger** | トークで**すぐ使える画像の束**（透過 512px・白背景 1024px・一覧・使い方ページ）の ZIP |

- 1 回作ったセットを、もう一方の出し先用にも書き出せます（描き直しません）
- 生成は codex CLI（ChatGPT サブスク）だけ。有料 API・API キーは不要
- 依存パッケージなし（Node 標準のみ）。透過・リサイズ・APNG・ZIP も自前
- データはすべて `~/StampMaker-data/` に保存。外部送信なし
- 以前の Messengerスタンプメーカーで作ったもの（`~/MessengerStamp-data/`）は、そのまま「作ったもの」に出て続きができます

## 使い方

```bash
node bin/cli.js            # 画面を開く（http://localhost:4594）
```

1. **どこで使う？**: 「LINE」か「Messenger」の札を押す
2. **キャラクター**: 「絵を入れる」を押して PNG を 1 枚選び、名前を付けて登録（見本: アシュラくん・モブ太）。**最大 20 人**まで選べ、3 人以上は全員がまんべんなく出る「オールスター」セットになる（1 個に出るのは 1 人か 2 人の掛け合い）
3. **種類と個数**: LINE は種類（スタンプ / BIG / メッセージ / 動くスタンプ / 絵文字）と個数、Messenger は個数（8〜40）を押す
4. **どんなスタンプ？**: 使う場面を入れて「セリフを考える」（または「スタンプを作る」）。ほかの項目は「こまかく決める」の中
5. できた**セリフの一覧**を確かめて（表で直す / 言葉で直す）「描き始める」。進み具合が棒で出る（1 個 1〜2 分、動くスタンプは 1 個 3〜5 分）
6. できあがったら「ZIP を保存」
   - LINE: LINE Creators Market にアップロード。「申請の入力を楽に」で、タイトル・説明文（日本語と英語）・コピーライト・作品 URL・補足事項・AI 使用の申告までまとめて入れるページが開く（`export/line-autofill.html`）。説明文と申請メモは `export/README.md`
   - Messenger: 「使い方を見る」で、Messenger での使い方のページが開く（`export/guide.html`）
7. 「Messenger 用も作る」（または「LINE 用も作る」）で、同じ絵からもう一方の出し先用の ZIP もできる

- 1 個だけ直したいときは、そのスタンプを押して「作り直す」。LINE 用は「メインにする」「タブにする」でメイン画像・タブ画像も選べる
- お試し用に保存先を分けたいときは、環境変数 `STAMPMAKER_DATA_DIR` で指定できる

## Messenger のスタンプについて

Messenger には、LINE のようにスタンプのセットを登録・販売する場所がありません。Messenger 用に作るのは、自分と仲間がトークで使うスタンプです。使い方は 2 つ。

| | やること | 使う画像 |
|---|---|---|
| A. スタンプ一覧に入れる | トークの顔マーク → スタンプ → えんぴつ（作成）→ 画像を選ぶ → 保存 | `photo/`（白背景 1024px） |
| B. 画像のまま送る | トークに画像として送る（パソコンはドラッグ） | `sticker/`（透過 512px） |

## コマンドライン

```bash
node bin/cli.js run examples/mobuta-daily-32.json        # LINE 用: 企画 → 画像 → ZIP まで一気に
node bin/cli.js run examples/messenger-ashura-8.json     # Messenger 用（"kind": "messenger"）
node bin/cli.js plan examples/pair-work-24.json          # 企画だけ
node bin/cli.js generate <setId>                         # 企画済みを描く（未完成の分だけ）
node bin/cli.js regen <setId> 03 "文字をもっと大きく"       # 1 個作り直す
node bin/cli.js export <setId>                           # ZIP を作り直す
node bin/cli.js export <setId> messenger                 # LINE 用のセットを Messenger 用にも書き出す
node bin/cli.js export <setId> line                      # Messenger 用のセットを LINE 用にも書き出す
node bin/cli.js recompose <setId>                        # アニメを描き直さずに動き（文字・キャラ）だけ組み直す
node bin/cli.js merge "タイトル" <setId> <setId>           # 同じ種類のセットを 1 つにまとめる（静止画・Messenger 40、アニメ 24 まで）
node bin/cli.js characters                               # キャラクター一覧
```

## 使いやすいセットにするために組み込んでいること

- 使用頻度が高い言葉（あいさつ・返事・状況・感情・リアクション）を優先し、テーマ色は 2〜3 割に抑える
- セリフは 2〜7 文字、表情・ポーズは全部変える、審査 NG（宣伝・URL・他社キャラ等）を避ける
- 生成後に codex が全画像を点検し、文字崩れ・キャラ崩れ・背景残りは指示付きで自動で描き直す
- 1 個ずつ「場面」として企画（顔アップ〜引き・角度・小物・マンガ記号）し、単調な企画は自動で手直し
- 文字は黒一色にせず、セリフに合う書体・グラデーション・太い白フチでカラフルに描く
- アニメは大ジャンプ・飛び込みなど大きな動き。さらに文字を 1 文字ずつ跳ねさせ、キャラ全体もジャンプ・ズームで動かす（1 秒 20 コマ × 4 回）
- LINE の仕様（サイズ・偶数・余白・1MB・コマ数・4 秒・文字数）はツール側で自動で合わせる
- Messenger 用は、アプリの自動切り抜きで文字が取り残されないよう、セリフをキャラのすぐそばに置いて「ひとかたまり」に描く

## 仕様の出典

- [スタンプ制作ガイドライン](https://creator.line.me/ja/guideline/sticker/) / [アニメーション](https://creator.line.me/ja/guideline/animationsticker/) / [BIG](https://creator.line.me/ja/guideline/bigsticker/) / [メッセージ](https://creator.line.me/ja/guideline/messagesticker/) / [絵文字](https://creator.line.me/ja/guideline/emoji/) / [審査ガイドライン](https://creator.line.me/ja/review_guideline/)
- 生成 AI で作ったスタンプは申請時に申告が必要です（販売画面に AI アイコンが付きます）

## ライセンス

アシュラ会員専用（30 日無料の期間中も会員）。会員でないときは、作る操作は断られる。これまでに作ったスタンプは、見る・保存する・消すことができる。画面の上の案内に会員のメールアドレスを入れると使えるようになる。詳細は LICENSE.md。
