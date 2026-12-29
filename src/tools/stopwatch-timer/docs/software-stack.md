# タイマー 技術構成

元の企画書：[requirements.md](requirements.md)。満たす要件は [software-requirements.md](software-requirements.md) を参照。

## 選定に関わる制約

- toolbox 共通の制約（[toolbox の要求](../../../../docs/requirements.md#制約)）と [実装方針](../../../../docs/development.md#実装方針) に従う。
- 計った時間・設定は保存しない。

## 採用する技術

| 担当 | 技術 | 役割・採用理由 |
| --- | --- | --- |
| 画面・状態 | Preact ＋ `@preact/signals` ＋ toolbox 共通部品（`ToolFrame`・`Button`・`Segmented`・`Icon`・`toast`・`dismissToast`・`usePageInput`、`.tb-input`・`kbd`）、ツールの状態の `ongoing`（ほかの画面でもタブの題名に出す） | 他ツールと同じ部品で作る。毎フレーム変わる数字と円弧の属性は `computed` を JSX に直接渡し、画面全体の描き直しを避ける |
| クリップボード書き込み | 共通部品 `src/lib/clipboard.ts`（`copyText`） | 取ったラップをタブ区切りテキストとしてクリップボードへ書き込む |
| 文字盤 | インライン SVG・CSS・`role="timer"` | 外周の線・円弧・針を同じ座標で拡大縮小する。数字は 1 字ずつ同じ幅の枠に置き、動いても揺れないようにする。残り時間の割合・ストップウォッチの秒針の位置は数字と同じ時刻から求める。SVG は読み上げから除外し、時間はテキストで伝える。動きを減らす設定では円弧と針を隠す |
| 時刻 | `Date.now()` | PC のスリープ中も進む。Mac の Chrome の `performance.now()` はスリープ中に止まり、スリープした分だけタイマーが遅れるため使わない（PC の時計の変更でずれることは受け入れる）。刻みを数えず時刻の差で求めるため、間引かれても時間がずれない |
| 表示の刻み | `requestAnimationFrame`（見えている間）・`setTimeout`（500ms、見えていない間） | 見えている間は画面の更新に合わせて描き、見えていない間はツール一覧のタイルとタブの題名だけを書き直す。`visibilitychange` で切り替える |
| タイマーの終わり | 1回の `setTimeout`（終わる時刻まで）と、表示の刻みでの確かめ | 裏のタブで5分を超えると、Chrome はつなげた刻みのタイマーを1分ごとにまとめる（intensive throttling）。つなげない1回のタイマーは対象外のため、表示の刻みとは分けて待つ。`setTimeout` の待ち時間はスリープ中に進まない場合があるため、表示の刻みでも時間を過ぎていないか確かめる |
| 音 | Web Audio API（`AudioContext`・`OscillatorNode`・`GainNode`） | 1つの発振器の音量を時間で上げ下げしてピピピッを作る。音のファイルを埋め込まず、外部の読み込みもない |
| 点滅 | CSS アニメーション | `prefers-reduced-motion: reduce` で止める |
| 自動テスト | Vitest（node・jsdom）と偽のタイマー（`Date`・`requestAnimationFrame`・`setTimeout` など） | 状態（`clock.test.ts`）と画面操作（`index.test.tsx`）を、実時間を待たずに確かめる |

### 自前実装の範囲

- `clock.ts`（ストップウォッチ・タイマーの状態、時・分・秒の範囲、表示の切り捨て・切り上げ）、`alarm.ts`（発振器の音量の並び）、`index.tsx` の文字盤を固有要件として実装する。タイピングゲームの `time.ts` は秒・0.1 秒までの切り捨てだけを持ち、0.01 秒の表示とタイマーの切り上げがないため共用しない。

## 実装時に委ねること

- 最初のタイマーの時間（5分）、よく使う時間のボタン（1・3・5・10・15・30分）、音の高さ（880 Hz）・音量・鳴らす長さ（30 秒）、見えていない間の書き直しの間隔（500ms）。

## 未検証事項

- 実際のブラウザー（Windows の Edge、Mac の Chrome）、`file://`・CSP のある配布物での音（スタートの操作の後に裏のタブで鳴るか）、裏のタブ・長時間（5分超）・PC のスリープ復帰での時間の正しさと、時間になったときの遅れ。
- 読み上げ（`role="timer"`・「時間です」の `role="alert"`）。幅 375px・ライト／ダークの開発画面と配布物での確認状況は [検証記録](verification.md) を参照。
