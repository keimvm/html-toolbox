// OS の違いと、キー操作・貼り付けの受け取り。キーボードの表記（⌘ と Ctrl）などに使う。
export const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
// iPadOS のデスクトップ表示では Mac と同じ表記になる。
export const isIOS =
  /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
/** ⌘（Mac）または Ctrl（Windows）。 */
export const modKey = isMac ? '⌘' : 'Ctrl';
export const hasMod = (event: KeyboardEvent | MouseEvent) =>
  isMac ? event.metaKey : event.ctrlKey;
/** IME が処理するキー。変換の開始・確定時は isComposing が偽でも 229 が届くことがある。 */
export const isComposingKey = (event: KeyboardEvent) => event.isComposing || event.keyCode === 229;
/** キー操作・貼り付けの対象が入力欄・編集領域か。そうなら画面全体のショートカットや貼り付けの受け取りを譲る。 */
export const isEditable = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
export const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
