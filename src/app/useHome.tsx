// ホームの働き。選択・ドロップ・貼り付けで受け取ったものを対応するツールで開き、
// ドラッグ中はどのツールが受け取れるかを知らせる。見た目（Home.tsx）はここの値を並べるだけにする。
import { useSignal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import { canUseFolders, errorName, hasFiles, pickFiles } from '../lib/files';
import { isEditable } from '../lib/platform';
import { toast } from '../ui/components';
import { useDropZone } from '../ui/drop';
import { usePageInput } from '../ui/input';
import { useCards } from './cards-state';
import { toolStyle } from './colors';
import { deliver, mayAccept } from './deliver';
import { toolById } from './registry';
import type { DragHint, Incoming } from './tool';
import { instances, openTool } from './workspace';

export function useHome(active: boolean) {
  const cards = useCards();
  const settingsOpen = useSignal(false);
  const receiving = active && !settingsOpen.value;
  const hint = useSignal<DragHint | null>(null);
  const over = useSignal<string | null>(null);

  const zone = useDropZone<HTMLDivElement>({
    enabled: () => receiving,
    onDrop: (dropped, event) => {
      const target = (event.target as Element | null)?.closest<HTMLElement>('[data-tool]')?.dataset
        .tool;
      let input: Incoming | null = null;
      if (dropped.folder) input = { kind: 'folder', folder: dropped.folder };
      else if (dropped.files.length) input = { kind: 'files', files: dropped.files };
      if (input) deliver(input, { only: target });
      // フォルダのハンドルを得られない（ブラウザーが対応していない、2つ以上置いた）とき。
      else if (dropped.hasFolder)
        toast(
          canUseFolders()
            ? 'フォルダは1つずつ置いてください。'
            : 'このブラウザーではフォルダを開けません。Chrome・Edge で開いてください。',
          { tone: 'error' },
        );
      else toast('PDF・画像・テキストのファイルか、フォルダを置いてください。', { tone: 'error' });
    },
  });

  // ドラッグ中の種類を読み、受け取れるツールを知らせる。受け付けるかの判断は ui/drop.ts が行う。
  useEffect(() => {
    if (!receiving) return;
    let last = '';
    const clear = () => {
      last = '';
      hint.value = null;
      over.value = null;
    };
    const move = (event: DragEvent) => {
      if (!hasFiles(event.dataTransfer)) return;
      const items = Array.from(event.dataTransfer?.items ?? []).filter((i) => i.kind === 'file');
      const next = { types: items.map((item) => item.type), count: items.length };
      const key = `${next.count}:${next.types.join(',')}`;
      if (key !== last) {
        last = key;
        hint.value = next;
      }
      over.value =
        (event.target as Element | null)?.closest?.<HTMLElement>('[data-tool]')?.dataset.tool ??
        null;
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) clear();
    };
    addEventListener('dragover', move);
    addEventListener('dragleave', leave);
    addEventListener('drop', clear);
    addEventListener('dragend', clear);
    return () => {
      removeEventListener('dragover', move);
      removeEventListener('dragleave', leave);
      removeEventListener('drop', clear);
      removeEventListener('dragend', clear);
      clear();
    };
  }, [receiving]);

  // 貼り付けた文章・画像を、受け取れるツールへ渡す。
  usePageInput(receiving, 'paste', (event) => {
    if (isEditable(event.target)) return;
    const files = Array.from(event.clipboardData?.files ?? []);
    const text = event.clipboardData?.getData('text/plain') ?? '';
    if (files.length) deliver({ kind: 'files', files });
    else if (text.trim()) deliver({ kind: 'text', text });
    else return;
    event.preventDefault();
  });

  async function selectFiles() {
    const files = await pickFiles();
    if (files.length) deliver({ kind: 'files', files });
  }
  async function selectFolder() {
    let folder: FileSystemDirectoryHandle;
    try {
      folder = await window.showDirectoryPicker!({ id: 'home' });
    } catch (error) {
      if (errorName(error) !== 'AbortError')
        toast('フォルダを開けませんでした。', { tone: 'error' });
      return;
    }
    deliver({ kind: 'folder', folder });
  }

  const { order, hidden } = cards.arranged.value;
  const items = order
    .filter((id) => !hidden.has(id))
    .map((id) => {
      const tool = toolById(id)!;
      // ドラッグしていないときは、受け取れない場合と区別する。
      const accepts = hint.value ? mayAccept(tool, hint.value) : null;
      return {
        id,
        tool,
        // ホームが隠れている間はツールの状態を購読しない。
        status: active ? instances.value.get(id)?.status.value : undefined,
        accepts,
        cell: {
          'data-tool': id,
          'data-accept': accepts === null ? undefined : accepts ? 'yes' : 'no',
          'data-over': over.value === id ? '' : undefined,
          style: toolStyle(tool),
        },
        link: {
          href: `#/${id}`,
          onClick: (event: MouseEvent) => {
            event.preventDefault();
            openTool(id);
          },
        },
        // ツールの見出しと同じ名前で、画面を移るときにアイコンをつなぐ。
        iconStyle: { viewTransitionName: active ? `tool-${id}` : undefined },
      };
    });

  return {
    /** ホームの一番外の div に付ける ref。ここへのドロップを受け付ける。 */
    zone,
    settingsOpen,
    items,
    selectFiles,
    selectFolder,
    canUseFolders: canUseFolders(),
  };
}
