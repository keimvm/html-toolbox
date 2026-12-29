// ファイルのドラッグ＆ドロップ。ページ内の要素のドラッグ（ファイル以外）には関わらない。
// 受け付ける場所（zone）を登録しておき、画面全体で1か所がドラッグを見張る。
// どの zone にも入らない場所に落としたファイルで、ブラウザーが作業中の画面から離れないようにする。
import type { RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { hasFiles, readDrop, type Dropped } from '../lib/files';

interface DropOptions {
  /** 受け付けるか。見えていない画面・処理中は偽にする。 */
  enabled: () => boolean;
  /** ドラッグ中の内容を受け付けられるか。省略時は常に真。 */
  accepts?: (event: DragEvent) => boolean;
  onDrop: (dropped: Dropped, event: DragEvent) => void;
  /** ドラッグ中に重ねる文言。null なら重ねない（zone の側で表示する）。 */
  label?: () => string | null;
}

interface DropZone {
  ref: RefObject<Element>;
  options: DropOptions;
}

const zones = new Set<DropZone>();
let active: DropZone | null = null;
let installed = false;

function zoneAt(event: DragEvent) {
  const { target } = event;
  if (!(target instanceof Node)) return null;
  let found: DropZone | null = null;
  for (const zone of zones) {
    const element = zone.ref.current;
    const { enabled, accepts } = zone.options;
    if (!element || !enabled() || !element.contains(target)) continue;
    if (accepts && !accepts(event)) continue;
    // 入れ子の zone は内側を優先する。
    if (!found || found.ref.current?.contains(element)) found = zone;
  }
  return found;
}

function mark(zone: DropZone | null) {
  if (zone === active) return;
  if (active) {
    const element = active.ref.current;
    element?.removeAttribute('data-tb-file-drag');
    element?.removeAttribute('data-tb-drop-label');
  }
  active = zone;
  if (zone) {
    const element = zone.ref.current;
    const label = zone.options.label?.();
    element?.setAttribute('data-tb-file-drag', '');
    if (label) element?.setAttribute('data-tb-drop-label', label);
  }
}

/** 独自のドロップ領域がイベントを止めたときに、外側のドラッグ表示を消す。 */
export function clearDropMark() {
  mark(null);
}

function install() {
  if (installed) return;
  installed = true;
  addEventListener('dragover', (event) => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    const zone = zoneAt(event);
    event.dataTransfer!.dropEffect = zone ? 'copy' : 'none';
    mark(zone);
  });
  addEventListener('dragleave', (event) => {
    // ウィンドウの外へ出たときだけ relatedTarget が空になる。
    if (!event.relatedTarget) mark(null);
  });
  addEventListener('drop', (event) => {
    if (!hasFiles(event.dataTransfer)) return;
    event.preventDefault();
    const zone = zoneAt(event);
    mark(null);
    if (zone)
      void readDrop(event.dataTransfer!).then((dropped) => zone.options.onDrop(dropped, event));
  });
  addEventListener('dragend', () => mark(null));
}

/** 画面の要素をドロップの受け付け場所にする。最新の引数を毎回読む。 */
export function useDropZone<T extends Element>(options: DropOptions) {
  const ref = useRef<T>(null);
  const zone = useRef({ ref, options }).current;
  zone.options = options;
  useEffect(() => {
    install();
    zones.add(zone);
    return () => {
      if (active === zone) mark(null);
      zones.delete(zone);
    };
  }, [zone]);
  return ref;
}
