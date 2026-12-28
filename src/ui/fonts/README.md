# 画面用の書体

どちらも SIL Open Font License 1.1 です。書体と一緒に著作権表示とライセンス全文を置き、[配布時の処理](../../../vite/toolbox.ts)で「このアプリについて」にも入れます。

| ファイル | 元の書体と加工内容 |
| --- | --- |
| `console-latin.woff2` | [Quicksand](OFL-Quicksand.txt) の可変フォント（300〜700）から U+0020〜007E を取り出し、フォント名を Console Latin に変えたもの。予約名を加工版の名前に使いません。 |
| `ZenMaruGothic-Medium.woff2`、`ZenMaruGothic-Bold.woff2` | [Zen Maru Gothic](OFL-ZenMaruGothic.txt) の Medium（500）と Bold（700）から、案内やボタンなどに使う文字を取り出したもの。 |

新しい文言で不足する字があれば、[文字一覧](characters.txt)に加えます。元の [Zen Maru Gothic の TTF](https://github.com/googlefonts/zen-marugothic/tree/553c872b216d1290e2902a466edcdc9682f0df6a/fonts/ttf) とこのフォルダのファイルを使い、両方の太さを更新します。以下は Medium の例です。書体を更新するときだけ FontTools と Brotli を使います。

```sh
uv run --no-project --with 'fonttools[woff]' fonttools subset ZenMaruGothic-Medium.ttf \
  --text-file=characters.txt --unicodes=U+3000 --layout-features=kern,palt,halt,locl \
  --flavor=woff2 --no-hinting --output-file=ZenMaruGothic-Medium.woff2
```

アプリ本体は [fonts.ts](../fonts.ts) で同梱の書体を登録します。収録外の文字は端末の書体で表示します。入力欄や文書の本文には、字によって書体が混在しないように端末の書体を使います。
