# タイマーの作業ガイド

直下の [AGENTS.md](../../../AGENTS.md) に加える、このツール固有の約束です。最初に [README](README.md)、[企画書](docs/requirements.md)、[要件](docs/software-requirements.md)、[技術構成](docs/software-stack.md)、[検証記録](docs/verification.md) を読む。

- 時間は刻みの回数を数えず、`Date.now()` の時刻の差で求める（`clock.ts`）。Mac の Chrome の `performance.now()` はスリープ中に進まないため使わない。状態を変える関数は時刻を引数に取り、`Date.now()` や `performance.now()` を中で読まない。振る舞いを変えたら `clock.test.ts` に例を足す。
- 表示は、画面が見えている間だけ `requestAnimationFrame` で進め、ほかのツール・タブにいる間は間をあけた `setTimeout` でホームのタイルとタブの題名だけを書き直す。タイマーの終わりは表示の刻みとは別の1回の `setTimeout` で待つ（裏のタブの間引きで遅れないように、つなげた刻みにしない）。スリープ復帰に備えて、表示の刻みでも時間を過ぎていないか確かめる。
- 動き続けるのは、ほかのツールに移っている間も同じ。`active` が偽の間はキー操作に反応しないが、計測は止めない。
- 音は Web Audio API の発振器で作り、音のファイルや外部の読み込みを入れない。ブラウザーの自動再生の制限があるため、`AudioContext` はスタートの操作の中（`alarm.prepare()`）で作る・再開する。音を出せない環境でも計測と表示は止めない。
- 計った時間・ラップ・決めた時間・音の設定は保存しない（`localStorage`・IndexedDB に入れない）。計っている途中（動いている・一時停止中・鳴っている）は `status` に `guard: true` を返す。
- 点滅などの動きは CSS で付け、`prefers-reduced-motion` で止める。
- 要件の「今は扱わない」（複数のタイマーを同時に動かす、OS の通知、音の種類・音量の選択、ラップのファイルへの書き出し、設定や記録の保存、時刻を指定するアラーム）を実装しない。
- 自動テストは偽の時刻で確かめる。実際の音、裏のタブ・スリープ復帰での時間の正しさ、`file://` での確認は [検証記録](docs/verification.md) に分けて記録する。
