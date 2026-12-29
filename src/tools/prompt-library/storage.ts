import type { SitePromptStore } from '../../lib/site-prompts';
import {
  emptyLibrary,
  LIBRARY_FILE,
  parseLibrary,
  serializeLibrary,
  type Library,
} from './library';

/** テストで模擬できるよう、使う File System Access API だけを型にする。 */
export type FileHandle = Pick<FileSystemFileHandle, 'getFile' | 'createWritable'>;
export type FolderHandle = Pick<FileSystemDirectoryHandle, 'name'> & {
  getFileHandle(name: string, options?: FileSystemGetFileOptions): Promise<FileHandle>;
};

export type LibraryStore = FileHandle | SitePromptStore;

async function readSite(store: SitePromptStore) {
  const { text, revision } = await store.read();
  // 作成直後のローカルファイルと違い、空の応答は通信失敗として扱う。
  if (!revision || !text.trim()) throw new Error('サーバーから保存内容を確認できませんでした。');
  return { library: parseLibrary(text), revision };
}

export async function readLibrary(file: LibraryStore): Promise<Library> {
  if ('read' in file) return (await readSite(file)).library;
  return parseLibrary(await (await file.getFile()).text());
}

/**
 * 保存ファイルを丸ごと書き込む。createWritable() は一時ファイルに書き、close() で置き換えるため、
 * 途中で失敗しても元の内容は残る。
 */
export async function writeLibrary(file: FileHandle, library: Library): Promise<void> {
  const writable = await file.createWritable();
  try {
    await writable.write(serializeLibrary(library));
    await writable.close();
  } catch (error) {
    await writable.abort().catch(() => {});
    throw error;
  }
}

/** フォルダの保存ファイルを開く。なければ作る。読めない保存ファイルは上書きせず例外にする。 */
export async function openLibraryFile(
  folder: FolderHandle,
): Promise<{ file: FileHandle; library: Library }> {
  const file = await folder.getFileHandle(LIBRARY_FILE, { create: true });
  const text = await (await file.getFile()).text();
  const library = parseLibrary(text);
  if (text.trim() === '') await writeLibrary(file, emptyLibrary());
  return { file, library };
}

/** 読み直しから書き込みまでを、ほかのタブと重ねないための Web Locks の名前。 */
export const LIBRARY_LOCK = 'toolbox-prompt-library';

/**
 * 書き込む直前に保存ファイルを読み直し、変更を当てて書き込む。
 * ほかのタブでの変更を消さないよう、画面に持っている一覧ではなくファイルの最新の内容に当てる。
 * 読み直してから書き終えるまでは Web Locks でほかのタブの書き込みを待たせ、間に入った変更を上書きしない。
 * 既に反映済みなら change は読み取った一覧をそのまま返し、再度の書き込みを省く。
 */
export async function changeLibrary(
  file: LibraryStore,
  change: (library: Library) => Library,
): Promise<Library> {
  const run = async () => {
    if ('read' in file) {
      const { library, revision } = await readSite(file);
      const next = change(library);
      if (next !== library) await file.write(serializeLibrary(next), revision);
      return next;
    }
    const library = await readLibrary(file);
    const next = change(library);
    if (next !== library) await writeLibrary(file, next);
    return next;
  };
  // jsdom の navigator は Web Locks を持たない。対象の Chrome・Edge は file:// でも使える。
  const locks = (navigator as Partial<Navigator>).locks;
  return locks ? locks.request(LIBRARY_LOCK, run) : run();
}
