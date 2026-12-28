// PDF編集。ページの削除・並べ替え・回転・結合と、画像・文字の取り出し、ページの要素の削除を行う。
// 元の PDF には手を加えず、ページの並び・回転だけを持つ（Editor）。保存すると新しい PDF をダウンロードする。
// 再読み込みに備え、開いた PDF と編集の状態をブラウザーの中（IndexedDB）に残し、「閉じる」で消す。
import type { PdfDocumentObject } from '@embedpdf/models';
import { computed, signal } from '@preact/signals';
import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { openTool } from '../../app/workspace';
import { pdfEngine } from '../../engine/pdf/client';
import { MAX_PDF_BYTES } from '../../engine/pdf/limits';
import type { Inspection, PageElement, PageRef } from '../../engine/pdf/types';
import { copyText } from '../../lib/clipboard';
import { downloadBlob, safeFileName } from '../../lib/download';
import { isPdf, pickFiles } from '../../lib/files';
import { baseName, formatBytes, number } from '../../lib/format';
import { hasMod, isEditable, modKey } from '../../lib/platform';
import {
  ask,
  Button,
  confirmAction,
  Dialog,
  Field,
  IconButton,
  Menu,
  MenuItem,
  MenuSeparator,
  Segmented,
  toast,
} from '../../ui/components';
import { useDropZone } from '../../ui/drop';
import { Icon, type IconName } from '../../ui/icons';
import { usePageInput } from '../../ui/input';
import { Editor, type EditorPage } from './editor';
import {
  currentPreviewPage,
  dropTargetIndex,
  hitElement,
  isPreviewZoom,
  parsePageNumber,
  previewWidth,
  stepZoom,
  ZOOM_LEVELS,
  type PreviewZoom,
} from './preview';
import { SessionStore } from './session-store';
import { Start } from './Start';
import icon from './icon.png';
import './style.css';

/** ページ一覧の見本の長い辺（CSS px）。 */
const THUMBNAIL_SIDE = 192;

interface Source {
  doc: PdfDocumentObject;
  name: string;
  data: Blob;
}
type Kind = 'images' | 'text' | 'elements';
type ElementFilter = 'all' | PageElement['kind'];
type SaveFormat = 'PDF' | 'PNG' | 'JPEG';

interface PageHighlight {
  key: string;
  bounds: PageElement['bounds'];
  tone: 'danger' | 'hover' | 'image';
  label?: string;
}

/** ヘッダーの盾のアイコンの説明。文字で出すのは失敗したときだけ。 */
const RECOVERY_LABELS = {
  saving: '復元用データを保存しています',
  saved:
    '再読み込みやタブを閉じたあとも続きから開けます（ブラウザーの中の復元用データは「閉じる」で消します）',
  error: '復元用の保存に失敗',
  detached: '別の画面で閉じたため復元用に残していません',
} as const;

const KIND_LABELS: Record<PageElement['kind'], string> = {
  text: '文字',
  path: '図形',
  image: '画像',
  shading: 'グラデーション',
  form: 'グループ',
  other: 'その他',
};

const KIND_ICONS: Record<PageElement['kind'], IconName> = {
  text: 'type',
  path: 'square',
  image: 'image',
  shading: 'sparkle',
  form: 'layers',
  other: 'file',
};

const refOf = ({ sourceId, sourceIndex, rotation }: EditorPage): PageRef => ({
  sourceId,
  sourceIndex,
  rotation,
});
const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'PDFを処理できませんでした。';

function PageJump({
  current,
  total,
  disabled,
  onJump,
}: {
  current: number;
  total: number;
  disabled: boolean;
  onJump: (pageNumber: number) => void;
}) {
  const [draft, setDraft] = useState(String(current));
  useEffect(() => {
    setDraft(String(current));
  }, [current]);
  const commit = (value: string) => {
    const target = parsePageNumber(value, total);
    if (target !== null) {
      setDraft(String(target));
      if (target !== current) onJump(target);
    } else {
      setDraft(String(current));
    }
  };
  return (
    <span class="pe-jump">
      <input
        type="text"
        inputMode="numeric"
        class="tb-input pe-jump-input"
        aria-label="表示中のページ番号（入力してEnterで移動）"
        title="ページ番号を入力して Enter で移動"
        disabled={disabled || total <= 1}
        value={draft}
        onFocus={(event) => event.currentTarget.select()}
        onInput={(event) => setDraft(event.currentTarget.value)}
        onBlur={(event) => commit(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.isComposing) return;
          if (event.key === 'Enter' || event.key === 'Escape') {
            event.preventDefault();
            if (event.key === 'Escape') event.currentTarget.value = String(current);
            event.currentTarget.blur();
          }
        }}
      />
      <span class="pe-jump-total" aria-live="polite">
        / {total}
      </span>
    </span>
  );
}

function create() {
  const editor = new Editor();
  /** ページの並び・選択を変えたら増やす。画面はこれを読んで描き直す。 */
  const revision = signal(0);
  const sources = new Map<string, Source>();
  const session = new SessionStore();
  const filename = signal('');
  const zoom = signal<PreviewZoom>('fit');
  const layout = signal<'preview' | 'organize'>('preview');
  const stageWidth = signal(0);
  const busy = signal(false);
  const recovery = signal<'none' | 'saving' | 'saved' | 'error' | 'detached'>('none');
  const inspecting = signal(false);
  /** 「ページの中身」パネルのタブ。閉じても残し、次に開くと前回のタブを出す。 */
  const kind = signal<Kind>('images');
  /** 選んでいるページの画像・文字・要素。 */
  const inspection = signal<
    | { pageId: string; state: 'loading' }
    | { pageId: string; state: 'error' }
    | { pageId: string; state: 'done'; result: Inspection }
    | null
  >(null);
  /** ⌘/Ctrl・Shift を押して一覧で選び足したページ。2ページ以上のときだけ持ち、選択中のページを含む。 */
  const picked = signal<ReadonlySet<string>>(new Set());
  /** 要素の一覧で選んだ要素（取り除く対象）。 */
  const chosen = signal<ReadonlySet<number>>(new Set());
  /** プレビューまたは一覧でホバー中の要素番号。 */
  const hoveredElement = signal<number | undefined>(undefined);
  /** 要素の一覧の種類フィルター。 */
  const elementFilter = signal<ElementFilter>('all');
  /** 画像の欄で選んだ画像の要素番号。 */
  const imageIndex = signal<number | undefined>(undefined);
  /** ドラッグ中のページ ID とドロップ位置。 */
  const draggingId = signal<string | null>(null);
  const dropHint = signal<{ id: string; position: 'before' | 'after' } | null>(null);
  const saving = signal<{ format: SaveFormat; name: string; error?: string } | null>(null);
  /** 選んだページへプレビューを動かす求め。 */
  const scrollRequest = signal(0);
  let restoring = true;
  let recoveryRevision = 0;
  let inspectVersion = 0;
  const thumbnails = new Map<string, string>();
  const thumbnailJobs = new Map<string, Promise<string>>();
  const stage: { element: HTMLDivElement | null; selectedScrollTop?: number } = { element: null };
  let zoomAnchor: { id: string; x: number; y: number } | null = null;

  const pages = () => {
    void revision.value;
    return editor.pages;
  };
  const base = () => baseName(filename.value) || 'PDF';
  const size = (page: EditorPage) => {
    const original = sources.get(page.sourceId)!.doc.pages[page.sourceIndex]!;
    // 読み込み時に回転を正規化し、表示には元の回転と追加分を使う。
    return page.rotation % 180
      ? { width: original.size.height, height: original.size.width }
      : original.size;
  };

  const status = computed(() => {
    void revision.value;
    const count = editor.pages.length;
    return {
      title: count ? filename.value : undefined,
      summary: count ? `${filename.value}・${count}ページ` : undefined,
      unsaved: count > 0 && editor.changed,
      // 復元用の保存が済むまでは、閉じると失う。
      guard: busy.value || (count > 0 && recovery.value !== 'saved'),
    };
  });

  // ── 復元用データ ──

  function rememberSession() {
    if (restoring || !editor.pages.length) return;
    const current = ++recoveryRevision;
    if (recovery.value !== 'detached') recovery.value = 'saving';
    session
      .save(
        {
          version: 1,
          filename: filename.value,
          editor: editor.snapshot(),
          zoom: zoom.value,
          sourceIds: [...sources.keys()],
        },
        [...sources].map(([id, source]) => ({ id, name: source.name, data: source.data })),
      )
      .then((saved) => {
        if (current !== recoveryRevision) return;
        if (saved) {
          recovery.value = 'saved';
          return;
        }
        if (recovery.value !== 'detached')
          toast(
            '別の画面でこのPDFを閉じたか、別のPDFを開いたため、この画面の作業は復元用データに残しません。続きが必要なら「保存」で残してください。',
            { tone: 'error' },
          );
        recovery.value = 'detached';
      })
      .catch(() => {
        if (current !== recoveryRevision) return;
        recovery.value = 'error';
        toast(
          '復元用データをブラウザーに保存できません。画面を再読み込みする前に「保存」で残してください。',
          { tone: 'error' },
        );
      });
  }

  /** ページの並び・選択を変えたあとに呼ぶ。 */
  function changed({ scroll = true } = {}) {
    revision.value++;
    if (scroll) scrollRequest.value++;
    rememberSession();
    if (inspecting.value) void loadInspection();
  }

  /** 最後まで済んだら true。実行中の操作があるときや失敗したときは false。 */
  async function task(operation: () => Promise<void>) {
    if (busy.value) return false;
    busy.value = true;
    try {
      await operation();
      return true;
    } catch (error) {
      toast(errorMessage(error), { tone: 'error' });
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function restoreSession() {
    await task(async () => {
      try {
        const saved = await session.load();
        if (!saved) return;
        for (const source of saved.sources) {
          const content = await source.data.arrayBuffer();
          const doc = await pdfEngine().call('open', { id: source.id, content }, [content]);
          sources.set(source.id, { doc, name: source.name, data: source.data });
        }
        const state = saved.state.editor;
        const all = [
          ...state.pages,
          ...state.initialPages,
          ...state.history.flatMap((entry) => entry.pages),
        ];
        if (all.some((page) => !sources.get(page.sourceId)?.doc.pages[page.sourceIndex]))
          throw new Error('復元用データのページが一致しません。');
        editor.restore(state);
        filename.value = saved.state.filename;
        zoom.value = saved.state.zoom;
        recovery.value = 'saved';
        revision.value++;
        scrollRequest.value++;
        toast(`前回の「${saved.state.filename}」を開き直しました。`);
      } catch (error) {
        for (const id of sources.keys())
          await pdfEngine()
            .call('close', { id })
            .catch(() => {});
        sources.clear();
        editor.open([]);
        revision.value++;
        recovery.value = 'error';
        toast(
          `前回のPDFを復元できませんでした。PDFを開き直してください。${error instanceof Error ? error.message : ''}`,
          { tone: 'error' },
        );
      } finally {
        restoring = false;
      }
    });
  }

  // ── 開く・閉じる ──

  async function openBuffer(content: ArrayBuffer, name: string) {
    const id = crypto.randomUUID();
    // Blob が中身を写し取るため、元の配列は複製せずに Worker へ転送する（大きな PDF の複製を増やさない）。
    const data = new Blob([content], { type: 'application/pdf' });
    const doc = await pdfEngine().call('open', { id, content }, [content]);
    sources.set(id, { doc, name, data });
    const added: EditorPage[] = doc.pages.map((page) => ({
      id: `${id}-${page.index}`,
      sourceId: id,
      sourceIndex: page.index,
      rotation: ((page.rotation * 90) % 360) as EditorPage['rotation'],
    }));
    if (editor.pages.length) {
      editor.append(added);
      clearPageSelectionState();
    } else {
      editor.open(added);
      filename.value = name;
    }
    changed();
    return added.length;
  }

  async function openFiles(files: File[]) {
    await task(async () => {
      for (const file of files) {
        if (!isPdf(file)) {
          toast(`${file.name} はPDFではありません。`, { tone: 'error' });
          continue;
        }
        if (file.size > MAX_PDF_BYTES)
          throw new Error(`${formatBytes(MAX_PDF_BYTES)}を超えるPDFは読み込めません。`);
        const appending = editor.pages.length > 0;
        const count = await openBuffer(await file.arrayBuffer(), file.name);
        if (appending) toast(`「${file.name}」の ${count} ページを末尾に加えました。`);
      }
    });
  }

  async function chooseFiles() {
    const files = await pickFiles({ accept: 'application/pdf,.pdf' });
    if (files.length) await openFiles(files);
  }

  async function closeDocument({ confirm = true } = {}) {
    if (
      confirm &&
      editor.changed &&
      !(await confirmAction(
        '保存せずに閉じますか？',
        '並べ替え・回転・削除はまだ保存していません。閉じると、ブラウザーに残した復元用データも消します。',
        { ok: '閉じる', danger: true },
      ))
    )
      return false;
    // 復元用データを消せなかったら閉じない。閉じたつもりで別のPDFを開くと、前の文書に加えてしまう。
    return task(async () => {
      await session.flush();
      if (session.hasData) await session.clear();
      recoveryRevision++;
      inspectVersion++;
      for (const id of sources.keys())
        await pdfEngine()
          .call('close', { id })
          .catch(() => {});
      sources.clear();
      editor.open([]);
      filename.value = '';
      zoom.value = 'fit';
      layout.value = 'preview';
      recovery.value = 'none';
      inspection.value = null;
      inspecting.value = false;
      clearPageSelectionState();
      thumbnails.forEach((url) => URL.revokeObjectURL(url));
      thumbnails.clear();
      thumbnailJobs.clear();
      revision.value++;
    });
  }

  // ── ページの操作 ──

  /** 回転・削除の対象。複数選択していればそのページ（並び順）、なければ選択中のページ。 */
  function targets() {
    const set = picked.value;
    return set.size > 1
      ? editor.pages.filter((page) => set.has(page.id)).map((page) => page.id)
      : [editor.selectedId];
  }

  function clearPageSelectionState(samePage = false) {
    picked.value = new Set();
    chosen.value = new Set();
    hoveredElement.value = undefined;
    if (samePage) return;
    elementFilter.value = 'all';
    imageIndex.value = undefined;
  }

  function select(id: string, { scroll = true } = {}) {
    picked.value = new Set();
    if (id === editor.selectedId) {
      if (scroll) scrollRequest.value++;
      return;
    }
    editor.select(id);
    clearPageSelectionState();
    changed({ scroll });
  }

  /** 一覧で ⌘/Ctrl を押して1ページずつ、Shift を押して選択中のページからの範囲を選ぶ。 */
  function pick(id: string, { range = false } = {}) {
    const ids = editor.pages.map((page) => page.id);
    let next: Set<string>;
    let current = id;
    if (range) {
      const [start, end] = [editor.selectedIndex, ids.indexOf(id)].sort((a, b) => a - b);
      next = new Set(ids.slice(start, end! + 1));
      // 範囲の起点を保ち、続けて Shift で選び直せるようにする。
      current = editor.selectedId;
    } else {
      next = new Set(picked.value.size ? picked.value : [editor.selectedId]);
      if (!next.has(id)) next.add(id);
      else if (next.size > 1) {
        next.delete(id);
        if (id === editor.selectedId) current = ids.find((item) => next.has(item))!;
        else current = editor.selectedId;
      }
    }
    select(current);
    picked.value = next.size > 1 ? next : new Set();
  }

  /** 前後のページを選ぶ。一覧にフォーカスがあれば、選んだページへ移す。 */
  function selectAdjacent(step: number) {
    const page = editor.pages[editor.selectedIndex + step];
    if (!page) return;
    const focused = document.activeElement?.closest('.pe-rail-list');
    select(page.id);
    if (focused)
      queueMicrotask(() =>
        document
          .querySelector<HTMLElement>(`[data-page="${page.id}"]`)
          ?.focus({ preventScroll: true }),
      );
  }

  function jumpToPage(pageNumber: number) {
    const page = editor.pages[pageNumber - 1];
    if (page) select(page.id);
  }

  const edit = (operation: () => boolean, { scroll = true } = {}) => {
    const previousId = editor.selectedId;
    if (busy.value || !operation()) return false;
    clearPageSelectionState(previousId === editor.selectedId);
    changed({ scroll });
    return true;
  };
  /** 回転してもページの並びは変わらないため、複数選択を残す。 */
  const rotate = (direction: 90 | -90, ids = targets()) => {
    const kept = picked.value;
    const done = edit(() => editor.rotate(direction, ids), { scroll: false });
    if (done) picked.value = kept;
    return done;
  };
  const rotateLeft = (ids?: string[]) => rotate(-90, ids);
  const rotateRight = (ids?: string[]) => rotate(90, ids);
  const removePages = (ids = targets()) => {
    const pageIndex = editor.pages.findIndex((item) => ids.includes(item.id));
    if (pageIndex < 0) return false;
    if (!edit(() => editor.remove(ids), { scroll: false })) return false;
    const removed = JSON.stringify(editor.pages);
    toast(
      ids.length > 1
        ? `${ids.length}ページを削除しました。`
        : `${pageIndex + 1}ページ目を削除しました。`,
      {
        action: {
          label: '元に戻す',
          run: () => {
            if (JSON.stringify(editor.pages) === removed) undo();
            else
              toast(
                `削除した後にページを変えたため、ここからは戻せません。「元に戻す」（${modKey}+Z）で戻してください。`,
              );
          },
        },
      },
    );
    return true;
  };
  const undo = () => edit(() => editor.undo());
  const move = (id: string, target: number) => edit(() => editor.move(id, target));

  // ── 倍率 ──

  function effectiveZoom() {
    const page = editor.selected;
    if (zoom.value !== 'fit') return zoom.value;
    return page
      ? (stageWidth.value / previewWidth(size(page).width, stageWidth.value, 100)) * 100
      : 100;
  }

  function rememberPreviewPosition() {
    const paper = stage.element?.querySelector<HTMLElement>(
      `[data-preview-page="${editor.selectedId}"]`,
    );
    if (paper && stage.element) {
      const bounds = paper.getBoundingClientRect();
      const viewport = stage.element.getBoundingClientRect();
      const centerX = viewport.left + stage.element.clientWidth / 2;
      zoomAnchor = {
        id: editor.selectedId,
        y: (viewport.top - bounds.top) / bounds.height,
        x: (centerX - bounds.left) / bounds.width,
      };
    }
  }

  function setZoom(value: PreviewZoom) {
    if (busy.value || !editor.pages.length || value === zoom.value) return;
    rememberPreviewPosition();
    zoom.value = value;
    rememberSession();
  }

  // ── ページの中身（画像・文字・要素の削除） ──

  async function loadInspection() {
    const page = editor.selected;
    if (!page) return;
    const version = ++inspectVersion;
    inspection.value = { pageId: page.id, state: 'loading' };
    try {
      const result = await pdfEngine().call('inspect', { page: refOf(page) });
      if (version !== inspectVersion) return;
      inspection.value = { pageId: page.id, state: 'done', result };
    } catch (error) {
      if (version !== inspectVersion) return;
      inspection.value = { pageId: page.id, state: 'error' };
      toast(errorMessage(error), { tone: 'error' });
    }
  }

  function setPanelKind(next: Kind) {
    kind.value = next;
    hoveredElement.value = undefined;
  }

  function toggleInspector(open = !inspecting.value) {
    if (open) layout.value = 'preview';
    inspecting.value = open;
    hoveredElement.value = undefined;
    if (open) void loadInspection();
    else inspectVersion++;
  }

  function toggleElement(index: number) {
    const next = new Set(chosen.value);
    if (!next.delete(index)) next.add(index);
    chosen.value = next;
  }

  /** 選んだ要素を取り除いたページを、新しい元ファイルとして開いて差し替える。 */
  async function removeChosen() {
    const page = editor.selected;
    const indices = [...chosen.value];
    if (!page || !indices.length) return;
    await task(async () => {
      const id = crypto.randomUUID();
      const { doc, content } = await pdfEngine().call('removeElements', {
        page: refOf(page),
        indices,
        id,
      });
      const source = sources.get(page.sourceId)!;
      sources.set(id, {
        doc,
        name: source.name,
        data: new Blob([content], { type: 'application/pdf' }),
      });
      editor.replace(page.id, {
        id: `${id}-0`,
        sourceId: id,
        sourceIndex: 0,
        rotation: page.rotation,
      });
      clearPageSelectionState();
      changed({ scroll: false });
      // 知らせを出している間にほかの編集をしたら、その編集を取り消さない。
      const removed = JSON.stringify(editor.pages);
      toast(`${indices.length}個の要素を取り除きました。`, {
        tone: 'success',
        action: {
          label: '元に戻す',
          run: () => {
            if (JSON.stringify(editor.pages) === removed) undo();
            else
              toast(
                `取り除いた後にページを変えたため、ここからは戻せません。「元に戻す」（${modKey}+Z）で1つずつ戻してください。`,
              );
          },
        },
      });
    });
  }

  // ── 保存 ──

  function openSave() {
    saving.value = { format: 'PDF', name: `${base()}_編集.pdf` };
  }

  function setSaveFormat(format: SaveFormat) {
    const state = saving.value;
    if (!state) return;
    const stem = state.name.replace(/\.(pdf|png|jpe?g)$/i, '');
    saving.value = { format, name: `${stem}.${format.toLowerCase()}` };
  }

  async function save() {
    const state = saving.value;
    if (!state) return;
    const stem = safeFileName(state.name, '').replace(/\.(pdf|png|jpe?g)$/i, '');
    if (!stem) {
      saving.value = { ...state, error: 'ファイル名を入力してください。' };
      return;
    }
    saving.value = null;
    await task(async () => {
      const blob =
        state.format === 'PDF'
          ? new Blob([await pdfEngine().call('export', { pages: editor.pages.map(refOf) })], {
              type: 'application/pdf',
            })
          : await pdfEngine().call('render', {
              page: refOf(editor.selected!),
              scale: 2,
              type: state.format === 'PNG' ? 'image/png' : 'image/jpeg',
            });
      const name = `${stem}.${state.format.toLowerCase()}`;
      downloadBlob(blob, name);
      // ダウンロードの完了・キャンセルは確かめられないため、変更ありの状態は保つ。
      toast(`「${name}」の保存を始めました。`, { tone: 'success' });
    });
  }

  /** 今のページの並びで書き出した PDF。 */
  async function exportFile() {
    const content = await pdfEngine().call('export', { pages: editor.pages.map(refOf) });
    return new File([content], `${base()}.pdf`, { type: 'application/pdf' });
  }

  /** 今のページの並びで書き出した PDF を、画像変換へ渡してページを画像にする。 */
  async function handOff() {
    await task(async () => {
      openTool('image-converter', {
        intent: 'add',
        input: { kind: 'files', files: [await exportFile()] },
      });
    });
  }

  // ── キーボード ──

  function onKeyDown(event: KeyboardEvent) {
    if (busy.value || event.isComposing || !editor.pages.length) return;
    if (event.key === 'Escape' && inspecting.value && !event.defaultPrevented) {
      toggleInspector(false);
      return;
    }
    if (event.key === 'Escape' && picked.value.size && !event.defaultPrevented) {
      picked.value = new Set();
      return;
    }
    const choice =
      event.target instanceof HTMLInputElement && ['radio', 'checkbox'].includes(event.target.type);
    if (!choice && isEditable(event.target)) return;
    if (hasMod(event) && event.key.toLowerCase() === 'z' && !event.shiftKey && !event.altKey) {
      event.preventDefault();
      undo();
      return;
    }
    const rail = (event.target as Element).closest?.('.pe-rail-list');
    if (!rail) return;
    if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
    // 一覧では上下で同じ列へ移動する。列数は画面幅に合わせたグリッドの実測値を使う。
    const columns =
      layout.value === 'organize'
        ? getComputedStyle(rail).gridTemplateColumns.split(' ').length
        : 1;
    const step = { ArrowUp: -columns, ArrowLeft: -1, ArrowDown: columns, ArrowRight: 1 }[event.key];
    if (step) {
      event.preventDefault();
      selectAdjacent(step);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      removePages();
      queueMicrotask(() =>
        document
          .querySelector<HTMLElement>(`[data-page="${editor.selectedId}"]`)
          ?.focus({ preventScroll: true }),
      );
    }
  }

  /** 前回の復元が済むまで、受け取った PDF を開かない（復元と重ならないように）。 */
  const restored = restoreSession();

  // ── 画面 ──

  function thumbnailKey(page: EditorPage) {
    return `${page.sourceId}:${page.sourceIndex}:${page.rotation}`;
  }
  function loadThumbnail(page: EditorPage) {
    const key = thumbnailKey(page);
    const cached = thumbnails.get(key);
    if (cached) return Promise.resolve(cached);
    let job = thumbnailJobs.get(key);
    if (!job) {
      const dims = size(page);
      job = pdfEngine()
        .call('render', {
          page: refOf(page),
          scale:
            (THUMBNAIL_SIDE * Math.min(devicePixelRatio, 2)) / Math.max(dims.width, dims.height),
        })
        .then((blob) => {
          const url = URL.createObjectURL(blob);
          thumbnails.set(key, url);
          return url;
        })
        .finally(() => thumbnailJobs.delete(key));
      thumbnailJobs.set(key, job);
    }
    return job;
  }

  /** 選択中ページの解析済み要素（フィルター適用後）。 */
  const filteredElements = computed(() => {
    void revision.value;
    const result = inspection.value;
    if (result?.state !== 'done' || result.pageId !== editor.selectedId) return [];
    const filter = elementFilter.value;
    if (filter === 'all') return result.result.elements;
    const matched = result.result.elements.filter((item) => item.kind === filter);
    return matched.length ? matched : result.result.elements;
  });

  const highlights = computed<PageHighlight[]>(() => {
    void revision.value;
    const result = inspection.value;
    if (!inspecting.value || result?.state !== 'done' || result.pageId !== editor.selectedId)
      return [];
    const elements = result.result.elements;
    const hovered = hoveredElement.value;
    if (kind.value === 'elements') {
      const items: PageHighlight[] = [];
      for (const item of elements) {
        if (chosen.value.has(item.index)) {
          items.push({
            key: `chosen-${item.index}`,
            bounds: item.bounds,
            tone: 'danger',
            label: `#${item.index + 1}`,
          });
        }
      }
      if (hovered !== undefined) {
        const target = elements.find((item) => item.index === hovered);
        if (target) {
          items.push({
            key: `hover-${target.index}`,
            bounds: target.bounds,
            tone: 'hover',
            label: `#${target.index + 1} ${KIND_LABELS[target.kind]}`,
          });
        }
      }
      return items;
    }
    if (kind.value === 'images') {
      const images = elements.filter((item) => item.image);
      const selectedImage = images.find((item) => item.index === imageIndex.value) ?? images[0];
      const items: PageHighlight[] = [];
      if (selectedImage) {
        items.push({
          key: `img-${selectedImage.index}`,
          bounds: selectedImage.bounds,
          tone: 'image',
          label: `画像 ${images.indexOf(selectedImage) + 1}`,
        });
      }
      if (hovered !== undefined && hovered !== selectedImage?.index) {
        const hoveredImage = images.find((item) => item.index === hovered);
        if (hoveredImage) {
          items.push({
            key: `img-hover-${hoveredImage.index}`,
            bounds: hoveredImage.bounds,
            tone: 'hover',
            label: `画像 ${images.indexOf(hoveredImage) + 1}`,
          });
        }
      }
      return items;
    }
    return [];
  });

  // Editor はページを直接書き換えるため、props が同じでも revision を読んで描き直す
  // （@preact/signals は props の変わらない部品の描き直しを省く）。
  function Thumbnail({
    page,
    index,
    total,
    multiSource,
  }: {
    page: EditorPage;
    index: number;
    total: number;
    multiSource: boolean;
  }) {
    void revision.value;
    const ref = useRef<HTMLDivElement>(null);
    const [url, setUrl] = useState(() => thumbnails.get(thumbnailKey(page)));
    const key = thumbnailKey(page);
    useEffect(() => {
      const cached = thumbnails.get(key);
      if (cached) {
        setUrl(cached);
        return;
      }
      setUrl(undefined);
      let alive = true;
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer.disconnect();
          loadThumbnail(page)
            .then((next) => alive && setUrl(next))
            .catch(() => {});
        },
        { rootMargin: '120px' },
      );
      if (ref.current) observer.observe(ref.current);
      return () => {
        alive = false;
        observer.disconnect();
      };
    }, [key]);
    const dims = size(page);
    const selected = picked.value.size ? picked.value.has(page.id) : page.id === editor.selectedId;
    const source = sources.get(page.sourceId)!;
    const off = busy.value;
    const isDragging = draggingId.value === page.id;
    const dropPos = dropHint.value?.id === page.id ? dropHint.value.position : undefined;

    const computeDropPosition = (event: DragEvent): 'before' | 'after' => {
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      const before =
        layout.value === 'organize'
          ? event.clientX < rect.left + rect.width / 2
          : event.clientY < rect.top + rect.height / 2;
      return before ? 'before' : 'after';
    };

    return (
      <div
        ref={ref}
        class="pe-thumb-card"
        data-selected={selected ? '' : undefined}
        data-dragging={isDragging ? '' : undefined}
        data-drop-position={dropPos}
        draggable={!off}
        onDragStart={(event) => {
          draggingId.value = page.id;
          event.dataTransfer?.setData('application/x-toolbox-page', page.id);
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => {
          draggingId.value = null;
          dropHint.value = null;
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer?.types.includes('application/x-toolbox-page')) return;
          event.preventDefault();
          if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
          const position = computeDropPosition(event);
          if (dropHint.value?.id !== page.id || dropHint.value.position !== position) {
            dropHint.value = { id: page.id, position };
          }
        }}
        onDragLeave={(event) => {
          const related = event.relatedTarget as Node | null;
          if (related && (event.currentTarget as HTMLElement).contains(related)) return;
          if (dropHint.value?.id === page.id) dropHint.value = null;
        }}
        onDrop={(event) => {
          const id = event.dataTransfer?.getData('application/x-toolbox-page');
          const position = computeDropPosition(event);
          draggingId.value = null;
          dropHint.value = null;
          if (!id) return;
          event.preventDefault();
          const fromIndex = editor.pages.findIndex((item) => item.id === id);
          const target = dropTargetIndex(fromIndex, index, position, editor.pages.length);
          if (target !== null) move(id, target);
        }}
      >
        <button
          type="button"
          class="pe-thumb"
          data-page={page.id}
          aria-pressed={selected}
          aria-label={`${index + 1}ページ目`}
          title={`${source.name} の ${page.sourceIndex + 1}ページ目（ドラッグで並べ替え、${modKey}・Shift を押しながらクリックで複数選択）`}
          onDblClick={() => (layout.value = 'preview')}
          disabled={off}
          onClick={(event) => {
            if (event.shiftKey) pick(page.id, { range: true });
            else if (hasMod(event)) pick(page.id);
            else select(page.id);
            (event.currentTarget as HTMLButtonElement).focus({ preventScroll: true });
          }}
        >
          <span class="pe-thumb-grip" aria-hidden="true">
            <Icon name="grip" />
          </span>
          <span
            class="pe-mini"
            style={
              {
                '--pe-w': dims.width / Math.max(dims.width, dims.height),
                '--pe-h': dims.height / Math.max(dims.width, dims.height),
              } as JSX.CSSProperties
            }
            aria-hidden="true"
          >
            {url && <img src={url} alt="" draggable={false} />}
          </span>
        </button>
        <div class="pe-thumb-foot">
          <span class="pe-thumb-number">{index + 1}</span>
          {multiSource && (
            <span class="pe-thumb-source" title={source.name}>
              {baseName(source.name)}
            </span>
          )}
          <div class="pe-thumb-actions">
            <IconButton
              size="small"
              icon="rotate-cw"
              label={`${index + 1}ページ目を右に90度回転`}
              disabled={off}
              onClick={() => rotateRight([page.id])}
            />
            <IconButton
              size="small"
              icon="trash"
              variant="danger"
              label={`${index + 1}ページ目を削除`}
              title={total < 2 ? '最後の1ページは削除できません' : 'このページを削除'}
              disabled={off || total < 2}
              onClick={() => removePages([page.id])}
            />
          </div>
        </div>
      </div>
    );
  }

  function Rail() {
    const list = pages();
    const index = editor.selectedIndex;
    const off = busy.value;
    const multiSource = new Set(list.map((item) => item.sourceId)).size > 1;
    const organizing = layout.value === 'organize';
    const selectedRef = useRef<HTMLDivElement>(null);
    // 選んだページが一覧の外にあれば、一覧の中だけを動かして見せる（画面全体は動かさない）。
    useLayoutEffect(() => {
      const rail = selectedRef.current;
      const button = rail?.querySelector<HTMLElement>(`[data-page="${editor.selectedId}"]`);
      if (!rail || !button) return;
      const card = button.closest<HTMLElement>('.pe-thumb-card') ?? button;
      const bounds = card.getBoundingClientRect();
      const box = rail.getBoundingClientRect();
      if (bounds.top < box.top) rail.scrollTop += bounds.top - box.top - 8;
      else if (bounds.bottom > box.bottom) rail.scrollTop += bounds.bottom - box.bottom + 8;
      if (bounds.left < box.left) rail.scrollLeft += bounds.left - box.left - 8;
      else if (bounds.right > box.right) rail.scrollLeft += bounds.right - box.right + 8;
    }, [editor.selectedId, revision.value, organizing, inspecting.value]);
    return (
      <nav class="pe-rail" aria-label="ページ一覧">
        <div class="pe-rail-head">
          <div class="pe-rail-title">
            {organizing ? 'すべてのページ' : 'ページ'}
            <span class="tb-badge">{list.length}</span>
          </div>
          {organizing && (
            <span class="pe-rail-hint">
              {picked.value.size
                ? `${picked.value.size}ページを選択中 · Esc で解除`
                : `ドラッグで並べ替え · ${modKey}・Shift+クリックで複数選択 · ダブルクリックでプレビュー`}
            </span>
          )}
          <div class="pe-rail-reorder" role="group" aria-label="選択中ページの順番を変更">
            {organizing && <span>{index + 1}ページ目を移動</span>}
            <IconButton
              icon={organizing ? 'arrow-left' : 'arrow-up'}
              size="small"
              label="選択中ページを1つ前へ並べ替え"
              disabled={off || index <= 0}
              onClick={() => move(editor.selectedId, index - 1)}
            />
            <IconButton
              icon={organizing ? 'arrow-right' : 'arrow-down'}
              size="small"
              label="選択中ページを1つ後ろへ並べ替え"
              disabled={off || index >= list.length - 1}
              onClick={() => move(editor.selectedId, index + 1)}
            />
          </div>
        </div>
        <div class="pe-rail-list tb-scroll" ref={selectedRef}>
          {list.map((page, at) => (
            <Thumbnail
              key={page.id}
              page={page}
              index={at}
              total={list.length}
              multiSource={multiSource}
            />
          ))}
        </div>
      </nav>
    );
  }

  function PreviewPage({
    page,
    index,
    total,
    width,
    highlights: pageHighlights,
    multiSource,
  }: {
    page: EditorPage;
    index: number;
    total: number;
    width: number;
    highlights: PageHighlight[];
    multiSource: boolean;
  }) {
    void revision.value;
    const ref = useRef<HTMLElement>(null);
    const [visible, setVisible] = useState(false);
    const [image, setImage] = useState<{ url: string; key: string } | null>(null);
    const [failed, setFailed] = useState(false);
    const dims = size(page);
    const key = `${thumbnailKey(page)}@${Math.round(width)}`;
    useEffect(() => {
      const element = ref.current;
      if (!element) return;
      const observer = new IntersectionObserver(
        (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
        { root: stage.element, rootMargin: '600px 0px' },
      );
      observer.observe(element);
      return () => observer.disconnect();
    }, []);
    useEffect(() => {
      if (!visible) {
        setImage(null);
        return;
      }
      let alive = true;
      let url: string | undefined;
      setFailed(false);
      pdfEngine()
        .call('render', {
          page: refOf(page),
          scale: Math.min(4, (width / dims.width) * Math.min(devicePixelRatio, 2)),
        })
        .then((blob) => {
          if (!alive) return;
          url = URL.createObjectURL(blob);
          setImage({ url, key });
        })
        .catch(() => alive && setFailed(true));
      return () => {
        alive = false;
        if (url) URL.revokeObjectURL(url);
      };
    }, [visible, key]);
    const selected = page.id === editor.selectedId;
    const off = busy.value;
    const source = sources.get(page.sourceId)!;
    const inspected =
      selected &&
      inspecting.value &&
      inspection.value?.state === 'done' &&
      inspection.value.pageId === page.id
        ? inspection.value.result
        : null;
    const pickMode: 'elements' | 'images' | undefined =
      inspected && !off
        ? kind.value === 'elements'
          ? 'elements'
          : kind.value === 'images'
            ? 'images'
            : undefined
        : undefined;

    const findAtPointer = (event: MouseEvent) => {
      if (!pickMode || !inspected) return undefined;
      const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
      if (!rect.width || !rect.height) return undefined;
      const rx = (event.clientX - rect.left) / rect.width;
      const ry = (event.clientY - rect.top) / rect.height;
      const targets =
        pickMode === 'elements'
          ? filteredElements.value
          : inspected.elements.filter((item) => item.image);
      return hitElement(targets, rx, ry);
    };

    return (
      <section
        ref={ref}
        class="pe-page"
        data-preview-page={page.id}
        aria-label={`${index + 1}ページ目`}
        aria-current={selected ? 'page' : undefined}
        style={{ width: `${width}px` }}
        onClick={() => !off && select(page.id, { scroll: false })}
      >
        <div class="pe-page-meta">
          <div class="pe-page-info">
            <span class="pe-page-label">{index + 1}ページ目</span>
            <span class="pe-page-dims">
              {Math.round((dims.width * 25.4) / 72)} × {Math.round((dims.height * 25.4) / 72)} mm
            </span>
            {page.rotation !== 0 && <span class="pe-page-rot">{page.rotation}°</span>}
            {multiSource && (
              <span class="pe-page-source" title={source.name}>
                {source.name}
              </span>
            )}
          </div>
          <div
            class="pe-page-actions"
            onClick={(event) => event.stopPropagation()}
            aria-label={`${index + 1}ページ目の操作`}
          >
            <IconButton
              icon="rotate-ccw"
              size="small"
              label={`${index + 1}ページ目を左に90度回転`}
              disabled={off}
              onClick={() => rotateLeft([page.id])}
            />
            <IconButton
              icon="rotate-cw"
              size="small"
              label={`${index + 1}ページ目を右に90度回転`}
              disabled={off}
              onClick={() => rotateRight([page.id])}
            />
            <IconButton
              icon="trash"
              size="small"
              variant="danger"
              label={`${index + 1}ページ目を削除`}
              disabled={off || total < 2}
              onClick={() => removePages([page.id])}
            />
          </div>
        </div>
        <div
          class="pe-paper"
          data-pick-mode={pickMode}
          style={{ aspectRatio: `${dims.width} / ${dims.height}` }}
          onMouseMove={(event) => {
            if (!pickMode) return;
            const hit = findAtPointer(event);
            if (hoveredElement.value !== hit?.index) hoveredElement.value = hit?.index;
          }}
          onMouseLeave={() => {
            if (pickMode && hoveredElement.value !== undefined) hoveredElement.value = undefined;
          }}
          onClick={(event) => {
            if (!pickMode) return;
            const hit = findAtPointer(event);
            if (!hit) return;
            event.stopPropagation();
            if (pickMode === 'elements') toggleElement(hit.index);
            else if (pickMode === 'images') imageIndex.value = hit.index;
          }}
        >
          {image ? (
            <img class="pe-rendered" src={image.url} alt={`${index + 1}ページ目のプレビュー`} />
          ) : (
            <span class="pe-loading">
              {failed ? 'ページを表示できませんでした。' : 'ページを表示しています…'}
            </span>
          )}
          {image &&
            pageHighlights.map((mark) => (
              <div
                key={mark.key}
                class="pe-highlight"
                data-tone={mark.tone}
                data-tag-above={mark.tone !== 'image' && mark.bounds.y > 0.03 ? '' : undefined}
                aria-hidden="true"
                style={{
                  left: `${mark.bounds.x * 100}%`,
                  top: `${mark.bounds.y * 100}%`,
                  width: `${mark.bounds.width * 100}%`,
                  height: `${mark.bounds.height * 100}%`,
                }}
              >
                {mark.label && <span class="pe-highlight-tag">{mark.label}</span>}
              </div>
            ))}
        </div>
      </section>
    );
  }

  function Stage() {
    const list = pages();
    const multiSource = new Set(list.map((item) => item.sourceId)).size > 1;
    const ref = useRef<HTMLDivElement>(null);
    const available = stageWidth.value;
    const frame = useRef(0);
    useLayoutEffect(() => {
      stage.element = ref.current;
      const element = ref.current;
      if (!element) return;
      const measure = () => {
        if (!element.clientWidth) return;
        const style = getComputedStyle(element);
        const width =
          element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        if (width <= 0 || width === stageWidth.value) return;
        if (zoom.value === 'fit' && stageWidth.value > 0) rememberPreviewPosition();
        stageWidth.value = width;
      };
      measure();
      // スクロールバーの出入りで領域が変わるため、同じ通知内で寸法を変えない。
      let pending = 0;
      const observer = new ResizeObserver(() => {
        cancelAnimationFrame(pending);
        pending = requestAnimationFrame(measure);
      });
      observer.observe(element);
      return () => {
        observer.disconnect();
        cancelAnimationFrame(pending);
        cancelAnimationFrame(frame.current);
        if (stage.element === element) {
          stage.element = null;
          stageWidth.value = 0;
          zoomAnchor = null;
        }
      };
    }, []);
    // 選んだページの上端へ動かす。
    useLayoutEffect(() => {
      const element = ref.current;
      const target = element?.querySelector<HTMLElement>(
        `[data-preview-page="${editor.selectedId}"]`,
      );
      if (!element || !target) return;
      element.scrollTop +=
        target.getBoundingClientRect().top -
        element.getBoundingClientRect().top -
        parseFloat(getComputedStyle(element).paddingTop);
      // 末尾で位置が制限されても、一覧や送りボタンで選んだページを保つ。
      stage.selectedScrollTop = element.scrollTop;
    }, [scrollRequest.value, available > 0]);
    // 倍率を変えたら、選んだページの同じ場所を表示し続ける。
    useLayoutEffect(() => {
      const element = ref.current;
      const anchor = zoomAnchor;
      zoomAnchor = null;
      const paper = anchor
        ? element?.querySelector<HTMLElement>(`[data-preview-page="${anchor.id}"]`)
        : null;
      if (!element || !anchor || !paper) return;
      const bounds = paper.getBoundingClientRect();
      const viewport = element.getBoundingClientRect();
      const centerX = viewport.left + element.clientWidth / 2;
      element.scrollTop += bounds.top + bounds.height * anchor.y - viewport.top;
      element.scrollLeft += bounds.left + bounds.width * anchor.x - centerX;
      stage.selectedScrollTop = element.scrollTop;
    }, [zoom.value, available]);

    function syncSelection() {
      const element = ref.current;
      if (busy.value || !element || !editor.pages.length) return;
      if (element.scrollTop === stage.selectedScrollTop) return;
      stage.selectedScrollTop = undefined;
      const items = [...element.querySelectorAll<HTMLElement>('[data-preview-page]')];
      const index = currentPreviewPage(
        items.map((item) => item.getBoundingClientRect()),
        element.getBoundingClientRect(),
        element.scrollTop > 0 &&
          element.scrollTop + element.clientHeight >= element.scrollHeight - 1,
      );
      const id = items[index]?.dataset.previewPage;
      if (id && id !== editor.selectedId) select(id, { scroll: false });
    }

    const marks = highlights.value;
    return (
      <div
        class="pe-stage tb-scroll"
        ref={ref}
        onScroll={() => {
          if (frame.current) return;
          frame.current = requestAnimationFrame(() => {
            frame.current = 0;
            syncSelection();
          });
        }}
      >
        {available > 0 &&
          list.map((page, index) => (
            <PreviewPage
              key={page.id}
              page={page}
              index={index}
              total={list.length}
              width={previewWidth(size(page).width, available, zoom.value)}
              highlights={page.id === editor.selectedId ? marks : []}
              multiSource={multiSource}
            />
          ))}
      </div>
    );
  }

  function Toolbar() {
    void revision.value;
    const index = editor.selectedIndex;
    const count = editor.pages.length;
    const off = busy.value;
    const organizing = layout.value === 'organize';
    const percent = effectiveZoom();
    const several = picked.value.size;
    return (
      <div class="pe-toolbar" role="group" aria-label="ページの操作">
        <Segmented<'preview' | 'organize'>
          label="表示の切り替え"
          value={layout.value}
          options={[
            {
              value: 'preview',
              label: (
                <>
                  <Icon name="sidebar" />
                  プレビュー
                </>
              ),
            },
            {
              value: 'organize',
              label: (
                <>
                  <Icon name="files" />
                  ページ整理
                </>
              ),
            },
          ]}
          disabled={off}
          onChange={(next) => {
            if (next === 'organize') toggleInspector(false);
            layout.value = next;
          }}
        />
        <div
          class="pe-edit"
          role="group"
          aria-label={several ? `選んだ${several}ページの編集` : `${index + 1}ページ目の編集`}
        >
          <Button
            size="small"
            variant="quiet"
            icon="rotate-ccw"
            aria-label="左回転"
            disabled={off}
            onClick={() => rotateLeft()}
            title="選択中のページを左に90度回す"
          >
            <span>左回転</span>
          </Button>
          <Button
            size="small"
            variant="quiet"
            icon="rotate-cw"
            aria-label="右回転"
            disabled={off}
            onClick={() => rotateRight()}
            title="選択中のページを右に90度回す"
          >
            <span>右回転</span>
          </Button>
          <Button
            size="small"
            variant="danger"
            icon="trash"
            aria-label={several ? `${several}ページを削除` : 'ページを削除'}
            disabled={off || count < 2 || several >= count}
            onClick={() => removePages()}
            title={
              count < 2
                ? '最後の1ページは削除できません'
                : several >= count
                  ? 'すべてのページは削除できません'
                  : '選択中のページを削除（一覧で Delete キー）'
            }
          >
            <span>{several ? `${several}ページを削除` : '削除'}</span>
          </Button>
        </div>
        <Button
          variant="quiet"
          size="small"
          icon="undo"
          class="pe-undo"
          disabled={off || !editor.canUndo}
          onClick={undo}
          aria-label="元に戻す"
          title={`直前の操作を取り消す（${modKey}+Z）・残り${editor.undoCount}回`}
        >
          <span>元に戻す</span>
        </Button>
        <div class="pe-navigation">
          <div class="pe-pager" role="group" aria-label="ページ移動">
            <IconButton
              icon="chevron-left"
              size="small"
              label="前のページへ移動"
              disabled={off || index <= 0}
              onClick={() => selectAdjacent(-1)}
            />
            <PageJump current={index + 1} total={count} disabled={off} onJump={jumpToPage} />
            <IconButton
              icon="chevron-right"
              size="small"
              label="次のページへ移動"
              disabled={off || index >= count - 1}
              onClick={() => selectAdjacent(1)}
            />
          </div>

          {!organizing && (
            <div class="pe-zoom-box" role="group" aria-label="表示倍率">
              <IconButton
                icon="minus"
                size="small"
                label="縮小"
                disabled={off || percent <= 25}
                onClick={() => setZoom(stepZoom(effectiveZoom(), -1))}
              />
              <select
                class="tb-input pe-zoom-select"
                aria-label="表示倍率"
                disabled={off}
                value={String(zoom.value)}
                onChange={(event) => {
                  const value = (event.target as HTMLSelectElement).value;
                  const next = value === 'fit' ? value : Number(value);
                  if (isPreviewZoom(next)) setZoom(next);
                }}
              >
                <option value="fit">幅合わせ</option>
                {ZOOM_LEVELS.map((level) => (
                  <option key={level} value={String(level)}>
                    {level}%
                  </option>
                ))}
              </select>
              <IconButton
                icon="plus"
                size="small"
                label="拡大"
                disabled={off || percent >= 300}
                onClick={() => setZoom(stepZoom(effectiveZoom(), 1))}
              />
              <IconButton
                icon="fit"
                size="small"
                label={zoom.value === 'fit' ? '100%で表示' : '幅に合わせる'}
                aria-pressed={zoom.value === 'fit'}
                disabled={off}
                onClick={() => setZoom(zoom.value === 'fit' ? 100 : 'fit')}
              />
            </div>
          )}
        </div>
        <Button
          size="small"
          variant="quiet"
          icon="layers"
          class="pe-inspect-button"
          aria-expanded={inspecting.value}
          aria-pressed={inspecting.value}
          disabled={off}
          onClick={() => toggleInspector()}
          title="選択中ページの画像・文字の取り出しと、要素の削除"
        >
          ページの中身
        </Button>
      </div>
    );
  }

  function Inspector() {
    void revision.value;
    const result = inspection.value;
    const loading = !result || result.state === 'loading' || result.pageId !== editor.selectedId;
    const content = result?.state === 'done' && !loading ? result.result : null;
    const position = editor.selectedIndex + 1;
    const imageCount = content ? content.elements.filter((item) => item.image).length : 0;
    const elementCount = content ? content.elements.length : 0;
    return (
      <aside class="pe-inspector" aria-labelledby="pe-inspector-title">
        <div class="pe-inspector-top">
          <div class="pe-inspector-head">
            <h2 id="pe-inspector-title">ページの中身</h2>
            <span class="tb-badge pe-inspector-page">{position}ページ目</span>
            <IconButton
              icon="x"
              label="パネルを閉じる（Esc）"
              size="small"
              onClick={() => toggleInspector(false)}
            />
          </div>
          <Segmented<Kind>
            label="表示する内容"
            value={kind.value}
            onChange={setPanelKind}
            options={[
              {
                value: 'images',
                label: (
                  <>
                    画像
                    {content && imageCount > 0 ? (
                      <span class="pe-tab-count">{imageCount}</span>
                    ) : null}
                  </>
                ),
              },
              { value: 'text', label: '文字' },
              {
                value: 'elements',
                label: (
                  <>
                    要素を削除
                    {content && elementCount > 0 ? (
                      <span class="pe-tab-count">{elementCount}</span>
                    ) : null}
                  </>
                ),
              },
            ]}
          />
        </div>
        <div class="pe-inspector-body tb-scroll">
          {loading ? (
            <p class="pe-caption">
              <span class="tb-spinner" /> ページの中身を確認しています…
            </p>
          ) : !content ? (
            <p class="pe-caption" role="alert">
              このページの情報を取得できませんでした。
            </p>
          ) : kind.value === 'text' ? (
            <TextPanel text={content.text} position={position} />
          ) : kind.value === 'images' ? (
            <ImagePanel elements={content.elements} position={position} />
          ) : (
            <ElementPanel elements={content.elements} />
          )}
        </div>
      </aside>
    );
  }

  function TextPanel({ text, position }: { text: string; position: number }) {
    if (!text.trim())
      return (
        <div class="pe-empty-box">
          <Icon name="file-text" />
          <p>取り出せる文字がありません。</p>
          <p class="tb-hint">スキャン画像の文字認識（OCR）には対応していません。</p>
        </div>
      );
    const charCount = [...text.replace(/\s+/g, '')].length;
    return (
      <>
        <div class="pe-sub-head">
          <span class="pe-caption">取り出した文字（{number(charCount)}文字）</span>
        </div>
        <div class="pe-panel-actions">
          <Button
            variant="primary"
            size="small"
            icon="copy"
            onClick={async () => {
              if (await copyText(text)) toast('文字をコピーしました。', { tone: 'success' });
              else
                toast('コピーできませんでした。欄を選択してコピーしてください。', {
                  tone: 'error',
                });
            }}
          >
            コピー
          </Button>
          <Button
            size="small"
            icon="download"
            onClick={() =>
              downloadBlob(
                new Blob([text], { type: 'text/plain;charset=utf-8' }),
                `${base()}_${position}.txt`,
              )
            }
          >
            テキストを保存
          </Button>
        </div>
        <textarea
          class="tb-input pe-text"
          aria-label="取り出した文字"
          readOnly
          value={text}
          onFocus={(event) => event.currentTarget.select()}
        />
      </>
    );
  }

  function ImagePanel({ elements, position }: { elements: PageElement[]; position: number }) {
    const images = elements.filter((item) => item.image);
    const element = images.find((item) => item.index === imageIndex.value) ?? images[0];
    const [preview, setPreview] = useState<{ url: string; index: number } | string | null>(null);
    const page = editor.selected;
    useEffect(() => {
      if (!element || !page) return;
      let alive = true;
      let url: string | undefined;
      setPreview(null);
      pdfEngine()
        .call('image', { page: refOf(page), index: element.index })
        .then((blob) => {
          if (!alive) return;
          url = URL.createObjectURL(blob);
          setPreview({ url, index: element.index });
        })
        .catch((error) => alive && setPreview(errorMessage(error)));
      return () => {
        alive = false;
        if (url) URL.revokeObjectURL(url);
      };
    }, [element?.index, page?.id]);
    if (!element?.image)
      return (
        <div class="pe-empty-box">
          <Icon name="image" />
          <p>取り出せる画像がありません。</p>
          <p class="tb-hint">グループ内の画像は個別には扱えません。</p>
        </div>
      );
    const info = element.image;
    const selectedOrder = images.indexOf(element) + 1;
    return (
      <>
        <p class="pe-caption">
          画像 {selectedOrder} / {images.length}
          {images.length > 1 && '　紙面上でも選択できます。'}
        </p>
        {images.length > 1 && (
          <div class="pe-image-chips" role="listbox" aria-label="画像の選択">
            {images.map((item, at) => {
              const activeChip = item.index === element.index;
              return (
                <button
                  key={item.index}
                  type="button"
                  role="option"
                  aria-selected={activeChip}
                  class="tb-chip pe-image-chip"
                  aria-pressed={activeChip}
                  onMouseEnter={() => (hoveredElement.value = item.index)}
                  onMouseLeave={() => {
                    if (hoveredElement.value === item.index) hoveredElement.value = undefined;
                  }}
                  onClick={() => (imageIndex.value = item.index)}
                >
                  <span>画像 {at + 1}</span>
                  <span class="pe-image-chip-size">
                    {number(item.image!.width)}×{number(item.image!.height)}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        <div class="pe-image-preview">
          {typeof preview === 'string' ? (
            preview
          ) : preview ? (
            <img src={preview.url} alt={`画像 ${selectedOrder}`} />
          ) : (
            <span class="tb-spinner" />
          )}
        </div>
        <dl class="pe-details">
          <div>
            <dt>画素数</dt>
            <dd>
              {number(info.width)} × {number(info.height)} px
            </dd>
          </div>
          <div>
            <dt>配置の大きさ</dt>
            <dd>
              {number(info.widthMm, 1)} × {number(info.heightMm, 1)} mm
            </dd>
          </div>
          <div>
            <dt>実効解像度</dt>
            <dd>
              {number(info.dpiX, 1)} × {number(info.dpiY, 1)} dpi
            </dd>
          </div>
        </dl>
        <Button
          variant="primary"
          icon="download"
          class="pe-full-button"
          disabled={busy.value}
          onClick={() =>
            void task(async () => {
              const blob = await pdfEngine().call('image', {
                page: refOf(editor.selected!),
                index: element.index,
              });
              downloadBlob(blob, `${base()}_${position}_画像${selectedOrder}.png`);
            })
          }
        >
          この画像を保存（PNG）
        </Button>
      </>
    );
  }

  function ElementPanel({ elements }: { elements: PageElement[] }) {
    const count = chosen.value.size;
    const counts = new Map<PageElement['kind'], number>();
    for (const item of elements) counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
    const filter: ElementFilter =
      elementFilter.value !== 'all' && counts.has(elementFilter.value)
        ? elementFilter.value
        : 'all';
    const activeKinds = (Object.keys(KIND_LABELS) as PageElement['kind'][]).filter((k) =>
      counts.has(k),
    );
    const visibleList = filteredElements.value;
    return (
      <>
        <p class="pe-caption">紙面か一覧で選択。グループは中身ごと削除されます。</p>
        {activeKinds.length > 1 && (
          <div class="pe-filter-chips" role="group" aria-label="要素の種類で絞り込む">
            <button
              type="button"
              class="tb-chip pe-filter-chip"
              aria-pressed={filter === 'all'}
              onClick={() => (elementFilter.value = 'all')}
            >
              すべて {elements.length}
            </button>
            {activeKinds.map((itemKind) => (
              <button
                key={itemKind}
                type="button"
                class="tb-chip pe-filter-chip"
                aria-pressed={filter === itemKind}
                onClick={() => (elementFilter.value = itemKind)}
              >
                {KIND_LABELS[itemKind]} {counts.get(itemKind)}
              </button>
            ))}
          </div>
        )}
        {visibleList.length ? (
          <ul class="pe-elements">
            {visibleList.map((element) => {
              const isChosen = chosen.value.has(element.index);
              const isHovered = hoveredElement.value === element.index;
              return (
                <li key={element.index}>
                  <label
                    class="pe-element"
                    data-chosen={isChosen ? '' : undefined}
                    data-hovered={isHovered ? '' : undefined}
                    onMouseEnter={() => (hoveredElement.value = element.index)}
                    onMouseLeave={() => {
                      if (hoveredElement.value === element.index) hoveredElement.value = undefined;
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isChosen}
                      onChange={() => toggleElement(element.index)}
                    />
                    <Icon name={KIND_ICONS[element.kind]} class="pe-element-icon" />
                    <span class="pe-element-number">#{element.index + 1}</span>
                    <span class="pe-element-kind">{KIND_LABELS[element.kind]}</span>
                    <span class="pe-element-note">
                      {element.image
                        ? `${number(element.image.width)}×${number(element.image.height)} px`
                        : `${Math.max(1, Math.round(element.bounds.width * 100))}%×${Math.max(1, Math.round(element.bounds.height * 100))}%`}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        ) : (
          <div class="pe-empty-box">
            <Icon name="layers" />
            <p>要素が見つかりませんでした。</p>
          </div>
        )}
        <div class="pe-sticky-actions">
          <Button
            variant="primary-danger"
            icon="trash"
            class="pe-full-button"
            disabled={!count || busy.value}
            onClick={() => void removeChosen()}
          >
            {count ? `選んだ${count}個を取り除く` : '取り除く要素を選んでください'}
          </Button>
          {count > 0 && (
            <Button
              variant="quiet"
              size="small"
              class="pe-full-button"
              onClick={() => (chosen.value = new Set())}
            >
              選択を解除
            </Button>
          )}
        </div>
      </>
    );
  }

  function SaveDialog({ open }: { open: boolean }) {
    const state = saving.value;
    void revision.value;
    const total = editor.pages.length;
    const current = editor.selectedIndex + 1;
    const formatOptions: {
      value: SaveFormat;
      title: string;
      scope: string;
      desc: string;
      icon: IconName;
    }[] = [
      {
        value: 'PDF',
        title: 'PDF',
        scope: `全${total}ページ`,
        desc: '編集した順番で1つのPDFにまとめます。',
        icon: 'pdf',
      },
      {
        value: 'PNG',
        title: 'PNG 画像',
        scope: `${current}ページ目のみ`,
        desc: '文字や図表をくっきり残す（約144 dpi）',
        icon: 'image',
      },
      {
        value: 'JPEG',
        title: 'JPEG 画像',
        scope: `${current}ページ目のみ`,
        desc: 'ファイルサイズを抑える（約144 dpi）',
        icon: 'image',
      },
    ];
    return (
      <Dialog
        open={open && Boolean(state)}
        onClose={() => (saving.value = null)}
        title="別ファイルとして保存"
        initialFocus="#pe-save-name"
        actions={
          <>
            <Button onClick={() => (saving.value = null)}>キャンセル</Button>
            <Button variant="primary" icon="download" type="submit" form="pe-save-form">
              保存する
            </Button>
          </>
        }
      >
        {state && (
          <form
            id="pe-save-form"
            class="pe-save-form"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div class="tb-field">
              <span class="tb-label">保存する形式と範囲</span>
              <div class="pe-format-cards" role="radiogroup" aria-label="保存形式">
                {formatOptions.map((option) => (
                  <label
                    key={option.value}
                    class="pe-format-card"
                    data-checked={state.format === option.value ? '' : undefined}
                  >
                    <input
                      type="radio"
                      name="pe-save-format"
                      value={option.value}
                      checked={state.format === option.value}
                      onChange={() => setSaveFormat(option.value)}
                    />
                    <Icon name={option.icon} class="pe-format-icon" />
                    <span class="pe-format-body">
                      <span class="pe-format-top">
                        <strong>{option.title}</strong>
                        <span class="pe-format-scope">{option.scope}</span>
                      </span>
                      <span class="pe-format-desc">{option.desc}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            <Field label="ファイル名" error={state.error}>
              <input
                id="pe-save-name"
                class="tb-input"
                autocomplete="off"
                value={state.name}
                onFocus={(event) => {
                  const input = event.currentTarget;
                  const dot = input.value.lastIndexOf('.');
                  input.setSelectionRange(0, dot > 0 ? dot : input.value.length);
                }}
                onInput={(event) =>
                  (saving.value = {
                    ...state,
                    name: (event.target as HTMLInputElement).value,
                    error: undefined,
                  })
                }
              />
            </Field>
            <p class="tb-hint">元の PDF は変更せず、新しいファイルとしてダウンロードします。</p>
          </form>
        )}
      </Dialog>
    );
  }

  function Header() {
    void revision.value;
    const count = editor.pages.length;
    const state = recovery.value;
    return (
      <div class="pe-file">
        <Icon name="pdf" class="pe-file-icon" />
        <span class="pe-file-name" title={filename.value}>
          {filename.value}
        </span>
        <span class="pe-file-meta">{count}ページ</span>
        {editor.changed && (
          <span class="tb-badge" data-tone="accent">
            未保存の変更
          </span>
        )}
        {state !== 'none' && (
          <span
            class="pe-recovery"
            data-state={state}
            role="img"
            aria-label={RECOVERY_LABELS[state]}
            title={RECOVERY_LABELS[state]}
          >
            <Icon name={state === 'error' || state === 'detached' ? 'info' : 'shield'} />
            {(state === 'error' || state === 'detached') && RECOVERY_LABELS[state]}
          </span>
        )}
      </div>
    );
  }

  function View({ active }: { active: boolean }) {
    usePageInput(active, 'keydown', onKeyDown);
    const count = pages().length;
    const zone = useDropZone<HTMLDivElement>({
      enabled: () => active && !busy.value && !document.querySelector('dialog[open]'),
      label: () =>
        editor.pages.length ? 'ここにドロップして末尾に加える' : 'ここにドロップして開く',
      onDrop: (dropped) => {
        if (dropped.files.length) void openFiles(dropped.files);
        else if (dropped.hasFolder)
          toast('フォルダは開けません。PDFファイルをドロップしてください。');
      },
    });
    const body = count ? (
      <div class="pe-editor" aria-busy={busy.value}>
        <Toolbar />
        <div
          class="pe-workbench"
          data-layout={layout.value}
          data-inspecting={inspecting.value ? '' : undefined}
        >
          {busy.value && <div class="tb-progress pe-progress" />}
          <Rail />
          {layout.value === 'preview' && <Stage />}
          {inspecting.value && <Inspector />}
        </div>
      </div>
    ) : (
      <Start
        busy={busy.value}
        choose={() => void chooseFiles()}
        maxSize={formatBytes(MAX_PDF_BYTES)}
      />
    );
    return (
      <ToolFrame
        class="pe-frame"
        welcome={active && !count}
        center={count ? <Header /> : undefined}
        actions={
          count > 0 && (
            <>
              <Button
                icon="plus"
                class="pe-add"
                disabled={busy.value}
                onClick={() => void chooseFiles()}
                title="別の PDF を末尾に結合する"
              >
                PDFを追加
              </Button>
              <Button
                variant="primary"
                icon="download"
                aria-label="保存"
                disabled={busy.value}
                onClick={openSave}
              >
                <span>保存</span>
              </Button>
              <Menu label="ほかの操作" disabled={busy.value}>
                <MenuItem icon="plus" onClick={() => void chooseFiles()}>
                  PDFを追加（末尾に結合）
                </MenuItem>
                <MenuItem icon="images" onClick={() => void handOff()}>
                  画像変換で全ページを画像にする
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon="x" class="pe-menu-danger" onClick={() => void closeDocument()}>
                  閉じる（復元用データも消す）
                </MenuItem>
              </Menu>
            </>
          )
        }
      >
        <div class="pe" ref={zone}>
          {body}
        </div>
        <SaveDialog open={active} />
      </ToolFrame>
    );
  }

  return {
    View,
    status,
    async receive(intent: string, input: Incoming) {
      if (intent !== 'open' || input.kind !== 'files') return;
      await restored;
      if (editor.pages.length) {
        const { value } = await ask(
          `${input.files.length === 1 ? `「${input.files[0]!.name}」` : `${input.files.length}個のPDF`}をどう開きますか？`,
          `いま「${filename.value}」（${editor.pages.length}ページ）を開いています。`,
          [
            { value: 'append', label: '末尾に加える（結合）', variant: 'primary' },
            { value: 'replace', label: '今のPDFを閉じて開く' },
            { value: 'cancel', label: 'キャンセル' },
          ],
          { stack: true },
        );
        if (value === 'cancel') return;
        if (value === 'replace' && !(await closeDocument())) return;
      }
      await openFiles(input.files);
    },
  };
}

export const pdfEdit: ToolDefinition = {
  id: 'pdf-edit',
  name: 'PDF編集',
  description: 'ページの整理・結合や文字と画像の抽出',
  icon,
  colors: ['#e11d3f', '#ff6478'],
  intents: [
    {
      id: 'open',
      label: 'ページを編集する',
      detail: 'PDF編集：ページの整理・結合、画像や文字の抽出',
      icon: 'pdf',
      accepts: (input) =>
        input.kind === 'files' && input.files.length > 0 && input.files.every(isPdf),
      mayAccept: (hint) => hint.count > 0 && hint.types.every((type) => type === 'application/pdf'),
    },
  ],
  create,
};
