import { useLayoutEffect } from 'preact/hooks';

/** 画面全体のキー操作と貼り付け。表示中だけ受け付け、ダイアログには操作を譲る。 */
export function usePageInput<K extends 'keydown' | 'paste'>(
  active: boolean,
  type: K,
  handle: (event: GlobalEventHandlersEventMap[K]) => void,
  target: 'document' | 'window' = 'document',
) {
  // 画面の切り替えと同時に付け替え、直後の操作が前の画面に届くのを防ぐ。
  useLayoutEffect(() => {
    if (!active) return;
    // 要素の追加・削除にも追従する一覧を使い、キー入力ごとの全画面の検索を避ける。
    const dialogs = document.getElementsByTagName('dialog');
    const listener = (event: GlobalEventHandlersEventMap[K]) => {
      for (const dialog of dialogs) {
        if (dialog.open) return;
      }
      handle(event);
    };
    if (target === 'window') {
      window.addEventListener(type, listener);
      return () => window.removeEventListener(type, listener);
    }
    document.addEventListener(type, listener);
    return () => document.removeEventListener(type, listener);
  }, [active, type, handle, target]);
}
