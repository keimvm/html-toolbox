<h1 align="center"><img src="src/app/toolbox-icon.png" width="36" alt="" align="absmiddle"> toolbox</h1>

<p align="center">
  <strong>画像の圧縮も、PDF の整理も、文章の比較も。</strong><br>
  1つの HTML を開くだけで、9つのツールをオフラインで使えます。<br>
  インストールは不要です。ファイルや入力内容は PC の外に送りません。
</p>

<p align="center">
  <strong><a href="https://github.com/keimvm/html-toolbox/releases/latest">最新版を入手</a></strong> ·
  <a href="#使い始める">始め方</a> ·
  <a href="#画面で見る使い方">操作例</a> ·
  <a href="#使えるツール">ツール一覧</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/home-dark.webp">
  <img src="docs/screenshots/home-light.webp" alt="toolbox のツール一覧。中央のタイトルの下にファイルとフォルダの選択ボタン、9つのツールが並ぶ" width="100%">
</picture>

## 使い始める

Windows または Mac で、**Chrome か Edge（いずれも 129 以降）** を使います。Safari は対象外です。

1. [最新版の配布ページ](https://github.com/keimvm/html-toolbox/releases/latest) の **Assets** から、`toolbox-` で始まる ZIP をダウンロードします。
2. ZIP を解凍し、できたフォルダの **`index.html`** を Chrome か Edge で開きます。
3. ツール一覧から使いたいツールを選びます。次回からは同じ `index.html` を開くだけです。

配布用 ZIP の名前には `toolbox-2026.12.12.zip` のように日付が入ります。すでに受け取っている方は手順2から始めてください。「Source code (zip)」と「Code → Download ZIP」は開発用です。

## 画面で見る使い方

最初の2つは、手元にファイルがなくても付属の見本で試せます。

### メールに添付する画像を軽くする

1. ツール一覧で **「画像変換」→「見本で試す」** を押します。
2. 「変換設定」でサイズを **50%** にします。下の例では画像が **1600 × 1000 から 800 × 500 ピクセル** になり、容量は 69% 減りました。
3. 「比較」で元画像と見比べてから「保存」を押します。チャットに貼るときは「コピー」が便利です。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/image-converter-dark.webp">
  <img src="docs/screenshots/image-converter-light.webp" alt="画像変換で湖の風景を 1600 × 1000 から 800 × 500 ピクセルに縮小し、仕上がりの容量を確認している画面" width="100%">
</picture>

### 契約書の金額や支払日の変更を見つける

1. ツール一覧で **「文章比較」→「サンプルで試す」** を押します。
2. 赤い取り消し線が削除、緑の下線が追加です。「最初の違いへ」を押し、「確認して次へ」で順に進みます。
3. **支払日の変更** を確認します。3か所目で「翌月20日」が「翌月末日」に変わっています。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/text-compare-dark.webp">
  <img src="docs/screenshots/text-compare-light.webp" alt="文章比較で契約書の旧版と新版を左右に並べ、8か所の違いのうち3か所目の支払日を選択した画面" width="100%">
</picture>

### スクリーンショットを1つの PDF にまとめる

1. ツール一覧の余白に画像を2枚以上ドロップし、**「まとめて1つのPDFにする」** を選びます。
2. PDF ができたら、保存せずに **「PDF編集で開く」→「ページ整理」** と進みます。
3. ページをドラッグして順番を整え、「保存」を押します。下の例は、このページの画像3枚をまとめたものです。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/pdf-edit-dark.webp">
  <img src="docs/screenshots/pdf-edit-light.webp" alt="PDF編集の「ページ整理」に、ツール一覧、画像変換、文章比較の画面が1ページずつ並んでいる様子" width="100%">
</picture>

## 使えるツール

ツール名を押すと、詳しい使い方が開きます。

<table>
  <tr><th width="184">ツール</th><th>できること</th></tr>
  <tr>
    <td><a href="src/tools/prompt-library/README.md#使い方"><img src="src/tools/prompt-library/icon.png" width="24" align="absmiddle" alt=""> プロンプト集</a></td>
    <td>よく使う AI への指示文をタグで整理し、数字キーでコピーする</td>
  </tr>
  <tr>
    <td><a href="src/tools/image-converter/README.md#使い方"><img src="src/tools/image-converter/icon.png" width="24" align="absmiddle" alt=""> 画像変換</a></td>
    <td>写真を圧縮する。画像に矢印や番号を入れ、不要な部分を黒塗りにする</td>
  </tr>
  <tr>
    <td><a href="src/tools/pdf-edit/README.md#使い方"><img src="src/tools/pdf-edit/icon.png" width="24" align="absmiddle" alt=""> PDF編集</a></td>
    <td>PDF を結合する。ページを並べ替えたり、画像や文字を取り出したりする</td>
  </tr>
  <tr>
    <td><a href="src/tools/text-compare/README.md#使い方"><img src="src/tools/text-compare/icon.png" width="24" align="absmiddle" alt=""> 文章比較</a></td>
    <td>手順書の新旧や、AI が書き直した文章と原文を見比べる</td>
  </tr>
  <tr>
    <td><a href="src/tools/table-maker/README.md#使い方"><img src="src/tools/table-maker/icon.png" width="24" align="absmiddle" alt=""> 表作成</a></td>
    <td>Excel の表を Markdown に変換する。CSV の行と列を入れ替える</td>
  </tr>
  <tr>
    <td><a href="src/tools/note-html/README.md#使い方"><img src="src/tools/note-html/icon.png" width="24" align="absmiddle" alt=""> ローカルノート</a></td>
    <td>Markdown のノートに画像を添え、HTML や PDF に書き出す</td>
  </tr>
  <tr>
    <td><a href="src/tools/mojicode-converter/README.md#使い方"><img src="src/tools/mojicode-converter/icon.png" width="24" align="absmiddle" alt=""> 文字コード変換</a></td>
    <td>「高」と「髙」の字形や、Unicode・Shift_JIS の値を調べる</td>
  </tr>
  <tr>
    <td><a href="src/tools/typing-game/README.md#使い方"><img src="src/tools/typing-game/icon.png" width="24" align="absmiddle" alt=""> タイピングゲーム</a></td>
    <td>好きな文章で日本語入力を練習し、かかった時間と打ち間違いを確認する</td>
  </tr>
  <tr>
    <td><a href="src/tools/stopwatch-timer/README.md#使い方"><img src="src/tools/stopwatch-timer/icon.png" width="24" align="absmiddle" alt=""> タイマー</a></td>
    <td>ほかのツールで作業しながら時間を計る。ラップタイムを記録する</td>
  </tr>
</table>

## ファイルや文章から始める

ツール一覧にファイルをドロップしたり、文章を貼り付けたりすると、内容に合ったツールを選べます。候補が1つならそのまま開きます。

- **ファイルを選ぶ**　PDF ならページの編集か画像への変換を選べます。テキストファイルを2つ選ぶと、文章比較で開きます。使うツールが決まっていれば、そのカードに直接ドロップできます。
- **貼り付ける**　Windows は <kbd>Ctrl</kbd> + <kbd>V</kbd>、Mac は <kbd>⌘</kbd> + <kbd>V</kbd>。スクリーンショットなら画像変換が開き、Excel の表なら「表として開く」を選べます。
- **フォルダを選ぶ**　ローカルノートやプロンプト集の保存先を指定できます。ブラウザーがアクセスの許可を求めたら、選んだフォルダを確認して許可します。

<details>
<summary>ツールを切り替える・ツール一覧を自分用に並べ替える</summary>

- 左上のツール名を押し、メニューの一番上にある「ツール一覧」で最初の画面に戻れます。その下から別のツールに直接移れます。移動しても作業中の内容は残り、ツール一覧のカードで進み具合を確認できます。
- ツール一覧の右上にある箱のボタン（本人用サイトではスライダーのボタン）で「設定」を開きます。ツール名をドラッグするか、上下の矢印で並べ替えます。右端のスイッチでツール一覧から隠したツールも、ツール切り替えメニューから開けます。
- 「設定」でライト・ダーク・自動を選べます。自動では PC の配色に従います。各ツールの月・太陽のマークでも切り替えられます。本人用サイトで共通の配色を使う場合、変更やリセットはほかのサイトにも反映されます。印刷とローカルノートの書き出しは常にライト表示です。
- 背景の矢印を止めたいときは「設定」の「背景の動き」をオフにします。「リセット」を押すと、配色・背景の動き・ツールの並びと表示がまとめて初期状態に戻ります。

</details>

## データの扱い

ツール一覧やほかのツールへ移っても作業中の内容は残ります。**別のサイトへ移る前、タブを閉じる前、再読み込みの前に、必要な結果を保存またはコピーしてください。**

- **画像変換・PDF編集**　「保存」で別ファイルをダウンロードします。元のファイルは変わりません。画像への書き込みや変換設定はタブを閉じると消えます。
- **プロンプト集**　配布版は、追加・編集・削除を確定すると、選んだフォルダの `prompt-library.json` に書き込みます。本人用サイトで「サーバー保存」と出る場合は、同じアカウントで開くほかの端末にも反映されます。手元のファイルは自動では送信しません。
- **ローカルノート**　「保存」（Windows は `Ctrl+S`、Mac は `⌘S`）で元の Markdown ファイルに書き込みます。未保存の本文はブラウザーに残りません。
- **そのほかの5ツール**　入力内容や結果、計測時間はタブを閉じると消えます。タイピングゲームの開始・終了キーの設定は残ります。

> **PDF の復元用データ**
>
> 作業を再開できるように、開いた PDF と編集状態がブラウザーにも残ります。記録を消すには、PDF編集の「⋯」から「閉じる（復元用データも消す）」を選びます。

## よくある質問

<details>
<summary>新しい版に切り替えるには？</summary>

自動更新はありません。作業を保存し、[最新版の ZIP](https://github.com/keimvm/html-toolbox/releases/latest) を別のフォルダに解凍して、新しい `index.html` を開きます。以前の版は残しておけます。アプリ本体を移動するときは `index.html` だけで動きます。

同じブラウザーの同じプロファイルなら、ツール一覧の並び順・表示設定、配色、背景の動き、保存先フォルダの記録、PDF編集の復元用データ、タイピングゲームのキー設定を引き継げます。

2026.10.18 より前の版から移る場合は、先に編集中の PDF を保存してください。旧版の PDF の復元用データは引き継がれません。ローカルノートのフォルダも初回だけ選び直してください。ノート本体はフォルダに残っています。

</details>

<details>
<summary>PDF の日本語が表示されないのはなぜ？</summary>

日本語フォントが埋め込まれていない PDF は、PDF編集のプレビューや画像変換で作った画像に日本語が表示されません。文字の取り出しや PDF の保存・結合には影響しません。

</details>

<details>
<summary>開けない・うまく動かないときは？</summary>

- ZIP を解凍し、フォルダ内の `index.html` を最新版の Chrome か Edge で開いてください。会社支給の PC での動作は未確認です。
- ツールに「もう一度表示する」が出たら押してください。ほかのツールはそのまま使えます。
- 解決しないときは、版番号、OS とブラウザー、行った操作、表示されたメッセージを配布元に伝えてください。版番号は設定の「このアプリについて」で確認できます。配布版ではツール一覧と各ツールの右下にも表示されます。

</details>

---

[開発・リリース手順](docs/development.md) · [MIT License](LICENSE)

同梱ライブラリと書体のライセンスは、ツール一覧の右上にある設定から「このアプリについて」を開くと確認できます。配布版では右下の版番号からも開けます。
