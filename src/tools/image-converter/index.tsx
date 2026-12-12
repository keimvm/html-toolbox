// 画像変換。写真・スクリーンショットの大きさ・容量・形式を、仕上がりを確かめながら変える。矢印・枠・文字などを書き込める。
// 画面は1つ：画像の編集（editor.tsx）と仕上がり。複数枚のときだけ編集の下に一覧を出す。
// PDF は、ページを画像にする・一覧の画像をまとめて1つの PDF にする（共有の PDF エンジン）。
// 元のファイルは読むだけで、結果はすべてダウンロードで別のファイルとして保存する。作業内容はブラウザーに残さない。
import { computed, signal } from '@preact/signals';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { openTool } from '../../app/workspace';
import { pdfEngine } from '../../engine/pdf/client';
import { MAX_PDF_BYTES, renderPixels } from '../../engine/pdf/limits';
import type { Rotation } from '../../engine/pdf/types';
import { downloadBlob } from '../../lib/download';
import { errorText, isImage, isPdf, pickFiles } from '../../lib/files';
import { baseName, formatBytes } from '../../lib/format';
import { hasMod, isEditable, modKey } from '../../lib/platform';
import {
  Button,
  confirmAction,
  Dialog,
  IconButton,
  Menu,
  MenuItem,
  toast,
} from '../../ui/components';
import { useDropZone } from '../../ui/drop';
import { Icon } from '../../ui/icons';
import { usePageInput } from '../../ui/input';
import { createEditor } from './editor';
import { createItems, isPending, type Item } from './items';
import { mimeType } from './settings';
import icon from './icon.png';
import sample from './lake.svg?inline';
import './style.css';

/** PDF のページを画像にするときの細かさ。サイズの設定で、ここから縮める。 */
const PAGE_DPI = 200;
/**
 * 1つの PDF から画像にするページ数と、合計の画素数（200 dpi の A4 で約100ページ分）の上限。
 * 画像にしたページはすべて一覧に持つため、大きな PDF でメモリーを使い切らないようにする。
 */
const MAX_PDF_PAGES = 100;
const MAX_PDF_PIXELS = 400_000_000;
/** 「すべて保存」で、ダウンロードを始める間隔（ミリ秒）。 */
const SAVE_INTERVAL = 300;
const COMBINED_NAME = '画像まとめ.pdf';
/** 一覧の中で画像を並べ替えるドラッグの印。ファイルのドロップとは区別する。 */
const DRAG_TYPE = 'application/x-toolbox-image';
/** 画像の一覧で前後の画像へ移るキー。 */
const RAIL_STEPS: Record<string, number> = {
  ArrowUp: -1,
  ArrowLeft: -1,
  ArrowDown: 1,
  ArrowRight: 1,
};

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Made {
  blob: Blob;
  saved: boolean;
}
interface Combine {
  busy: boolean;
  message: string;
  result: (Made & { pages: number }) | null;
}

function create() {
  const store = createItems();
  const notice = signal('');
  const combine = signal<Combine | null>(null);
  let pasted = 0;
  const editor = createEditor(store, {
    onSave: (item) => {
      if (store.save(item)) toast(`「${item.name}」の保存を始めました。`, { tone: 'success' });
      else if (item.error) toast(item.error, { tone: 'error' });
      else toast('変換が終わってから保存してください。');
    },
  });

  const status = computed(() => {
    void store.revision.value;
    const items = store.items.value;
    const writing = editor.pendingText.value ? editor.current.value : null;
    const unsaved = items.filter((item) => !item.error && (!item.saved || item === writing)).length;
    const made = Boolean(combine.value?.result && !combine.value.result.saved);
    return {
      title: editor.current.value?.name,
      summary: items.length
        ? `${items.length}枚${unsaved ? `・未保存 ${unsaved}枚` : '・すべて保存済み'}`
        : undefined,
      unsaved: unsaved > 0 || made,
      // 作業内容はブラウザーに残さないため、閉じると失う。
      guard: unsaved > 0 || made,
    };
  });

  // ── 一覧に加える・外す ──

  async function addPdf(file: File, reveal: (item: Item) => void) {
    const id = `image-converter-${crypto.randomUUID()}`;
    const label = `「${file.name}」`;
    const added: Item[] = [];
    notice.value = `${label}を読み込んでいます…`;
    try {
      if (file.size > MAX_PDF_BYTES)
        throw new Error(`${formatBytes(MAX_PDF_BYTES)}を超えるPDFは読み込めません。`);
      const engine = pdfEngine();
      const content = await file.arrayBuffer();
      const doc = await engine.call('open', { id, content }, [content]);
      const count = doc.pages.length;
      try {
        const pixels = doc.pages.reduce(
          (sum, page) => sum + renderPixels(page.size, PAGE_DPI / 72),
          0,
        );
        if (count > MAX_PDF_PAGES || pixels > MAX_PDF_PIXELS)
          throw new Error(
            `画像にできるのは1つのPDFで${MAX_PDF_PAGES}ページ（200 dpi の A4 相当）までです。PDF編集で必要なページだけを保存してから開いてください。`,
          );
        const digits = Math.max(2, String(count).length);
        for (const [index, page] of doc.pages.entries()) {
          notice.value = `${label}を画像化しています（${index + 1} / ${count}）`;
          const blob = await engine.call('render', {
            page: {
              sourceId: id,
              sourceIndex: index,
              rotation: ((page.rotation * 90) % 360) as Rotation,
            },
            scale: PAGE_DPI / 72,
          });
          const base = `${baseName(file.name)}-p${String(index + 1).padStart(digits, '0')}`;
          const item = store.add(blob, `${base}.png`, `${file.name} の ${index + 1} ページ`, base);
          added.push(item);
          reveal(item);
        }
      } finally {
        await engine.call('close', { id }).catch(() => false);
      }
      notice.value = '';
      toast(`${label}の ${count} ページを追加しました。`, { tone: 'success' });
    } catch (error) {
      notice.value = `${label}を開けません。${errorText(error)}`;
    }
    return added;
  }

  let adding: Promise<void> = Promise.resolve();
  /** 順番に一覧へ加え、加えた画像を返す。最初に加えた画像を開く。 */
  function addFiles(files: File[]) {
    const added = adding.then(async () => {
      const items: Item[] = [];
      let revealed = false;
      const reveal = (item: Item) => {
        if (revealed) return;
        revealed = true;
        void editor.open(item);
      };
      for (const file of files) {
        if (isPdf(file)) items.push(...(await addPdf(file, reveal)));
        else {
          notice.value = '';
          const item = store.add(file, file.name, file.name, `${baseName(file.name)}-変換`);
          items.push(item);
          reveal(item);
        }
      }
      return items;
    });
    // 順番待ちには完了だけを残し、一覧から消した画像を戻り値で保持し続けない。
    adding = added.then(() => {});
    return added;
  }

  async function chooseFiles() {
    const files = await pickFiles({ accept: 'image/*,.heic,.heif,application/pdf,.pdf' });
    if (files.length) void addFiles(files);
  }

  function remove(item: Item) {
    const items = store.items.value;
    if (editor.current.value === item) {
      const index = items.indexOf(item);
      void editor.open(items[index + 1] ?? items[index - 1] ?? null);
    }
    store.remove(item);
  }

  async function saveAll() {
    notice.value = '変換完了を待っています…';
    editor.finishText();
    await store.idle();
    const ready = store.ready();
    for (const [index, item] of ready.entries()) {
      store.save(item);
      if (index < ready.length - 1) await wait(SAVE_INTERVAL);
    }
    notice.value = '';
    toast(
      ready.length
        ? `${ready.length} 枚の保存を始めました。複数ダウンロードの許可が出たら許可してください。`
        : '保存できる画像がありません。',
      { tone: ready.length ? 'success' : 'info' },
    );
  }

  async function clearAll() {
    editor.finishText();
    const unsaved = store.items.value.some((item) => !item.error && !item.saved);
    const single = store.items.value.length === 1;
    if (
      unsaved &&
      !(await confirmAction(
        single ? 'この画像を外しますか？' : '一覧の画像をすべて消しますか？',
        '保存していない変換結果と書き込みは失われます。元のファイルは消えません。',
        { ok: single ? '外す' : 'すべて消す', danger: true },
      ))
    )
      return;
    await editor.open(null);
    store.clear();
    notice.value = '';
  }

  // ── PDF にまとめる ──

  /** 一覧の画像（only を渡したらその画像だけ）を、一覧の順に1枚1ページの PDF にする。 */
  async function makePdf(only?: readonly Item[]) {
    editor.finishText();
    combine.value = { busy: true, message: '変換が終わるのを待っています…', result: null };
    const update = (next: Partial<Combine>) => {
      if (combine.value) combine.value = { ...combine.value, ...next };
    };
    try {
      await store.idle();
      const ready = store.ready().filter((item) => !only || only.includes(item));
      if (!ready.length) {
        update({ busy: false, message: 'PDFにできる画像がありません。' });
        return;
      }
      update({ message: `${ready.length} ページの PDF を作っています…` });
      const images = await Promise.all(
        ready.map(async (item) => ({
          data: await item.result!.blob.arrayBuffer(),
          type: mimeType(item.result!.format),
          width: item.result!.width,
          height: item.result!.height,
        })),
      );
      const content = await pdfEngine().call(
        'create',
        { images },
        images.map((image) => image.data),
      );
      if (!combine.value) return;
      combine.value = {
        busy: false,
        message: `${ready.length} ページ・${formatBytes(content.byteLength)} の PDF ができました。`,
        result: {
          blob: new Blob([content], { type: 'application/pdf' }),
          saved: false,
          pages: ready.length,
        },
      };
    } catch (error) {
      if (combine.value)
        combine.value = {
          busy: false,
          message: `PDFを作れませんでした。${errorText(error)}`,
          result: null,
        };
    }
  }

  async function closeCombine() {
    const state = combine.value;
    if (!state || state.busy) return;
    if (
      state.result &&
      !state.result.saved &&
      !(await confirmAction('保存せずに閉じますか？', 'まとめた PDF はまだ保存していません。', {
        ok: '閉じる',
      }))
    )
      return;
    combine.value = null;
  }

  // 画面を見ている間に貼り付けた画像を、一覧に加えて開く。
  function onPaste(event: ClipboardEvent) {
    if (combine.value || isEditable(event.target)) return;
    const files = Array.from(event.clipboardData?.files ?? []).filter(
      (file) => isImage(file) || isPdf(file),
    );
    if (!files.length) return;
    event.preventDefault();
    void addFiles(
      files.map((file) =>
        // スクリーンショットの貼り付けは、どれも image.png という名前になる。
        file.name === 'image.png'
          ? new File([file], `貼り付けた画像-${++pasted}.png`, { type: file.type })
          : file,
      ),
    );
  }

  // 編集のキー操作（道具の切り替え・取り消し・コピーなど）。入力欄では文字の入力を優先する。
  // 画像の一覧は自分で矢印キーを扱うため、⌘・Ctrl のショートカットだけを渡す。
  function onKeyDown(event: KeyboardEvent) {
    if (combine.value || !store.items.value.length) return;
    const target = event.target as Element | null;
    const toggle =
      target instanceof HTMLInputElement && (target.type === 'radio' || target.type === 'checkbox');
    if ((isEditable(target) && !toggle) || document.querySelector('.tb-popover:popover-open'))
      return;
    if (target?.closest?.('.ic-rail') && !hasMod(event)) return;
    editor.handleKey(event);
  }

  // ── 画面 ──

  const draggedItem = (event: DragEvent) => {
    const id = Number(event.dataTransfer?.getData(DRAG_TYPE));
    return store.items.value.find((other) => other.id === id);
  };

  /** 一覧の1枚。押すと開き、ドラッグで並べ替える。 */
  function RailItem({ item, index }: { item: Item; index: number }) {
    // signal を読む部品は、props が同じなら親が描き直しても省かれる。item は直接書き換えるため、revision を読んで変換の済んだ画像を描き直す。
    void store.revision.value;
    const pending = isPending(item);
    const result = item.result;
    const current = editor.current.value === item;
    return (
      <li
        class="ic-rail-item"
        data-pending={pending ? '' : undefined}
        data-error={item.error ? '' : undefined}
        draggable
        onDragStart={(event) => {
          event.dataTransfer?.setData(DRAG_TYPE, String(item.id));
          if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer?.types.includes(DRAG_TYPE)) return;
          event.preventDefault();
          const target = event.currentTarget;
          const box = target.getBoundingClientRect();
          target.dataset.dropTarget = event.clientX < box.left + box.width / 2 ? 'before' : 'after';
        }}
        onDragLeave={(event) => delete event.currentTarget.dataset.dropTarget}
        onDrop={(event) => {
          const after = event.currentTarget.dataset.dropTarget === 'after';
          delete event.currentTarget.dataset.dropTarget;
          const dragged = draggedItem(event);
          if (!dragged) return;
          event.preventDefault();
          if (dragged === item) return;
          const others = store.items.value.filter((other) => other !== dragged);
          store.move(dragged, others.indexOf(item) + Number(after));
        }}
      >
        <button
          type="button"
          class="ic-rail-thumb"
          data-item={item.id}
          aria-current={current ? 'true' : undefined}
          aria-label={`${index + 1}枚目「${item.name}」を開く`}
          aria-keyshortcuts="Shift+ArrowLeft Shift+ArrowRight"
          title={`${item.source}\nドラッグか Shift＋← → で並べ替え`}
          onClick={() => void editor.open(item)}
        >
          <span class="ic-rail-image">
            {item.thumbnailUrl ? (
              <img src={item.thumbnailUrl} alt="" draggable={false} />
            ) : item.error ? (
              <Icon name="image" />
            ) : (
              <span class="tb-spinner" />
            )}
            {pending && item.thumbnailUrl && <span class="tb-spinner ic-rail-spinner" />}
          </span>
          <span class="ic-rail-name">{item.name}</span>
          <span class="ic-rail-size">
            {item.error ? (
              '開けません'
            ) : pending || !result ? (
              '計算中…'
            ) : (
              <>
                <span>{formatBytes(result.blob.size)}</span>
                {item.saved && !(current && editor.pendingText.value) && (
                  <Icon name="check" class="ic-rail-saved" label="保存済み" />
                )}
              </>
            )}
          </span>
        </button>
        <IconButton
          icon="x"
          label={`「${item.name}」を外す`}
          class="ic-rail-remove tb-small"
          onClick={() => remove(item)}
        />
      </li>
    );
  }

  function Rail() {
    void store.revision.value;
    const items = store.items.value;
    const usable = items.filter((item) => !item.error);
    const ready = store.ready();
    const waiting = items.filter(isPending).length;
    const errors = items.length - usable.length;
    const total = ready.reduce((sum, item) => sum + item.result!.blob.size, 0);
    const original = usable.reduce((sum, item) => sum + item.file.size, 0);
    const list = useRef<HTMLOListElement>(null);
    const current = editor.current.value;
    // ページ全体を動かさず、開いた画像と並べ替えた画像を一覧内に収める。
    useLayoutEffect(() => {
      const rail = list.current;
      const element = rail?.querySelector<HTMLElement>(`[data-item="${current?.id}"]`);
      if (!rail || !element) return;
      const bounds = element.getBoundingClientRect();
      const box = rail.getBoundingClientRect();
      if (bounds.left < box.left) rail.scrollLeft += bounds.left - box.left - 8;
      else if (bounds.right > box.right) rail.scrollLeft += bounds.right - box.right + 8;
    }, [current, items]);
    if (items.length < 2) return null;
    return (
      <nav class="ic-rail" aria-label="画像の一覧">
        <div class="ic-rail-summary" aria-live="polite">
          <strong>{items.length} 枚</strong>
          {waiting ? (
            <span>
              <span class="tb-spinner" /> {waiting} 枚を変換中
            </span>
          ) : (
            <span>合計 {formatBytes(total)}</span>
          )}
          {errors > 0 ? (
            <span class="ic-warning">エラー {errors} 件</span>
          ) : (
            <small>元 {formatBytes(original)}</small>
          )}
        </div>
        <ol
          class="ic-rail-list tb-scroll"
          ref={list}
          onKeyDown={(event) => {
            const step = RAIL_STEPS[event.key];
            if (!step || hasMod(event) || event.altKey) return;
            const focused = (event.target as Element).closest<HTMLElement>('[data-item]');
            if (!focused) return;
            event.preventDefault();
            event.stopPropagation();
            const index = items.findIndex((item) => item.id === Number(focused.dataset.item));
            const from = items[index];
            const next = items[index + step];
            if (!from || !next) return;
            const destination = event.shiftKey ? from : next;
            if (event.shiftKey) store.move(from, index + step);
            void editor.open(destination);
            queueMicrotask(() =>
              list.current?.querySelector<HTMLElement>(`[data-item="${destination.id}"]`)?.focus(),
            );
          }}
        >
          {items.map((item, index) => (
            <RailItem key={item.id} item={item} index={index} />
          ))}
          <li
            class="ic-rail-add-item"
            onDragOver={(event) => {
              if (!event.dataTransfer?.types.includes(DRAG_TYPE)) return;
              event.preventDefault();
              event.currentTarget.dataset.dropTarget = '';
            }}
            onDragLeave={(event) => delete event.currentTarget.dataset.dropTarget}
            onDrop={(event) => {
              delete event.currentTarget.dataset.dropTarget;
              const dragged = draggedItem(event);
              if (!dragged) return;
              event.preventDefault();
              // 「追加」の上に落としたら、最後に動かす。
              store.move(dragged, items.length);
            }}
          >
            <Button
              class="ic-rail-add"
              variant="quiet"
              icon="plus"
              onClick={() => void chooseFiles()}
            >
              追加
            </Button>
          </li>
        </ol>
      </nav>
    );
  }

  /** ヘッダーの中央：開いている画像の名前と位置。 */
  function Current() {
    const item = editor.current.value;
    const items = store.items.value;
    if (!item) return null;
    return (
      <div class="ic-current">
        <Icon name="image" />
        <span class="ic-current-name" title={item.source}>
          {item.name}
        </span>
        {items.length > 1 && (
          <span class="ic-current-position">
            {items.indexOf(item) + 1} / {items.length}
          </span>
        )}
      </div>
    );
  }

  function CombineDialog({ open }: { open: boolean }) {
    const state = combine.value;
    return (
      <Dialog
        open={open && Boolean(state)}
        onClose={() => void closeCombine()}
        title="PDFにする"
        busy={state?.busy}
        actions={
          state && (
            <>
              {state.result && (
                <Button
                  icon="external-link"
                  onClick={() => {
                    const result = state.result!;
                    combine.value = null;
                    openTool('pdf-edit', {
                      intent: 'open',
                      input: {
                        kind: 'files',
                        files: [
                          new File([result.blob], COMBINED_NAME, { type: 'application/pdf' }),
                        ],
                      },
                    });
                  }}
                >
                  PDF編集で開く
                </Button>
              )}
              <Button disabled={state.busy} onClick={() => void closeCombine()}>
                閉じる
              </Button>
              <Button
                variant="primary"
                icon="download"
                disabled={!state.result}
                onClick={() => {
                  if (!state.result) return;
                  downloadBlob(state.result.blob, COMBINED_NAME);
                  combine.value = { ...state, result: { ...state.result, saved: true } };
                }}
              >
                {state.result?.saved ? 'もう一度保存' : '保存'}
              </Button>
            </>
          )
        }
      >
        {state && (
          <div class="ic-dialog-body">
            {state.busy && <div class="tb-progress" />}
            <p class="tb-dialog-text" role="status">
              {state.message}
            </p>
            {state.result?.saved && (
              <p class="tb-dialog-text">「{COMBINED_NAME}」の保存を始めました。</p>
            )}
          </div>
        )}
      </Dialog>
    );
  }

  function Empty() {
    const photo = useRef<HTMLImageElement>(null);
    const [opening, setOpening] = useState(false);
    // 画面の見本を原寸の PNG にして、通常の画像と同じ経路に渡す。
    async function openSample() {
      const image = photo.current;
      if (!image || opening) return;
      setOpening(true);
      try {
        await image.decode();
        const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('画像を作成できません。');
        context.drawImage(image, 0, 0);
        const blob = await canvas.convertToBlob({ type: 'image/png' });
        if (photo.current === image) {
          await addFiles([new File([blob], '見本・湖の風景.png', { type: blob.type })]);
        }
      } catch (error) {
        toast(`見本を開けませんでした。${errorText(error)}`, { tone: 'error' });
      } finally {
        setOpening(false);
      }
    }

    return (
      <div class="ic-empty tb-scroll">
        <div class="tb-empty">
          <div class="ic-welcome">
            <div class="ic-prints" aria-hidden="true">
              <img ref={photo} src={sample} alt="" draggable={false} />
            </div>
            <h2 class="tb-empty-title">画像やPDFをドロップ</h2>
            <p class="tb-empty-text">
              サイズや画質を調整して、<span>JPEG・PNG・PDFで保存できます。</span>
            </p>
            <div class="tb-empty-actions">
              <Button
                variant="primary"
                size="large"
                icon="folder-open"
                onClick={() => void chooseFiles()}
              >
                ファイルを選ぶ
              </Button>
              <Button
                size="large"
                icon="image"
                onClick={() => void openSample()}
                disabled={opening}
              >
                見本で試す
              </Button>
            </div>
            <p class="tb-empty-note">
              複数選択できます。<kbd>{modKey}</kbd> <kbd>V</kbd> で画像を貼り付け
            </p>
            {notice.value && (
              <p class="ic-notice" role="status">
                {notice.value}
              </p>
            )}
          </div>
          <p class="ic-privacy">
            <Icon name="shield" /> このPC内で処理し、元のファイルは変更しません
          </p>
        </div>
      </div>
    );
  }

  function View({ active }: { active: boolean }) {
    usePageInput(active, 'keydown', onKeyDown);
    usePageInput(active, 'paste', onPaste);
    void store.revision.value;
    const items = store.items.value;
    const usable = items.filter((item) => !item.error);
    const current = editor.current.value;
    const unreadable = current?.error && !current.size;
    const zone = useDropZone<HTMLDivElement>({
      enabled: () => active && !combine.value && !document.querySelector('dialog[open]'),
      label: () => 'ドロップして追加',
      onDrop: (dropped) => {
        if (dropped.files.length) void addFiles(dropped.files);
        else if (dropped.hasFolder)
          notice.value = 'フォルダは加えられません。中の画像を選んでください。';
      },
    });
    // 見えなくなるときは、書いている途中の文字を確定しておく。
    useEffect(() => {
      if (!active) editor.finishText();
    }, [active]);
    return (
      <ToolFrame
        class="ic-tool-view"
        center={items.length ? <Current /> : undefined}
        actions={
          items.length > 0 ? (
            <>
              <Button
                icon="plus"
                title="画像・PDFを追加"
                aria-label="画像・PDFを追加"
                onClick={() => void chooseFiles()}
              >
                <span>追加</span>
              </Button>
              <Button
                icon="pdf"
                disabled={!usable.length}
                title="一覧の画像を1つの PDF にまとめる"
                aria-label="PDFにする"
                onClick={() => void makePdf()}
              >
                <span>PDFにする</span>
              </Button>
              {usable.length > 1 && (
                <Button
                  icon="download"
                  aria-label="すべて保存"
                  title="すべて保存"
                  onClick={() => void saveAll()}
                >
                  <span>すべて保存</span>
                </Button>
              )}
              {items.length === 1 ? (
                <IconButton icon="x" label="この画像を外す" onClick={() => void clearAll()} />
              ) : (
                <Menu label="その他の操作">
                  {current && (
                    <MenuItem icon="x" onClick={() => remove(current)}>
                      この画像を外す
                    </MenuItem>
                  )}
                  <MenuItem icon="trash" onClick={() => void clearAll()}>
                    一覧をすべて消す
                  </MenuItem>
                </Menu>
              )}
            </>
          ) : undefined
        }
      >
        <div class="ic" ref={zone}>
          {items.length ? (
            <div class="ic-bench" data-unreadable={unreadable ? '' : undefined}>
              <editor.Stage />
              <div class="ic-collection">
                {notice.value && (
                  <p role="status" class="ic-notice">
                    {notice.value}
                  </p>
                )}
                <Rail />
              </div>
              {!unreadable && (
                <aside class="ic-panel tb-scroll" aria-label="仕上がり">
                  <editor.ResultCard />
                  <editor.ItemSettings />
                  <editor.ItemActions />
                </aside>
              )}
            </div>
          ) : (
            <Empty />
          )}
        </div>
        <CombineDialog open={active} />
      </ToolFrame>
    );
  }

  return {
    View,
    status,
    async receive(intent: string, input: Incoming) {
      if (input.kind !== 'files') return;
      if (intent === 'combine') {
        // 一覧にすでにある画像は入れず、渡された画像だけをまとめる。
        await makePdf(await addFiles(input.files));
        return;
      }
      void addFiles(input.files);
    },
  };
}

const imageOrPdf = (file: File) => isImage(file) || isPdf(file);

export const imageConverter: ToolDefinition = {
  id: 'image-converter',
  name: '画像変換',
  description: '画像の圧縮・リサイズ・注釈・PDF 変換',
  icon,
  intents: [
    {
      id: 'add',
      label: '整える・容量を変える',
      detail: '画像変換：リサイズ・圧縮・注釈入れ（PDF は各ページを画像化）',
      icon: 'images',
      accepts: (input) =>
        input.kind === 'files' && input.files.length > 0 && input.files.every(imageOrPdf),
      mayAccept: (hint) =>
        hint.count > 0 &&
        hint.types.every((type) => type.startsWith('image/') || type === 'application/pdf'),
    },
    {
      id: 'combine',
      label: 'まとめて1つのPDFにする',
      detail: '画像変換：画像を1枚1ページの PDF に結合',
      icon: 'combine',
      accepts: (input) =>
        input.kind === 'files' && input.files.length >= 2 && input.files.every(isImage),
      mayAccept: (hint) => hint.count >= 2 && hint.types.every((type) => type.startsWith('image/')),
    },
  ],
  create,
};
