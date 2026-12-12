// 再読み込み・タブを閉じたあとの復元用データ（IndexedDB）。開いた PDF の中身と、ページの並び・回転・取り消しの履歴を持つ。
// 版（解凍先のフォルダ）をまたいで復元できるよう、配置 URL ではなく固定のキーで持つ。
import { isEditorState, type EditorState } from './editor';
import { isPreviewZoom, type PreviewZoom } from './preview';

export interface SessionSource {
  id: string;
  name: string;
  data: Blob;
}
export interface SessionState {
  version: 1;
  filename: string;
  editor: EditorState;
  zoom: PreviewZoom;
  sourceIds: string[];
}
function isSession(value: unknown): value is SessionState {
  return (
    !!value &&
    typeof value === 'object' &&
    'version' in value &&
    value.version === 1 &&
    'filename' in value &&
    typeof value.filename === 'string' &&
    'editor' in value &&
    isEditorState(value.editor) &&
    value.editor.pages.length > 0 &&
    'zoom' in value &&
    isPreviewZoom(value.zoom) &&
    'sourceIds' in value &&
    Array.isArray(value.sourceIds) &&
    value.sourceIds.every((id: unknown) => typeof id === 'string')
  );
}
function completed(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('復元用データを保存できませんでした。'));
  });
}

/** 旧 PDF編集（pdf-edit-session）とは別のデータベースにする。 */
export const SESSION_DATABASE = 'toolbox-pdf-edit';
export const SESSION_KEY = 'current';

/** 記録の世代。旧版の記録は持たない（undefined）。 */
function generationOf(record: unknown) {
  return record &&
    typeof record === 'object' &&
    'generation' in record &&
    typeof record.generation === 'string'
    ? record.generation
    : undefined;
}

/** 読み書きを1つのトランザクションで行う。手順の中の例外は、全体を取り消してからそのまま投げる。 */
async function transact(
  db: IDBDatabase,
  run: (transaction: IDBTransaction, guard: (step: () => void) => () => void) => void,
) {
  const transaction = db.transaction(['sessions', 'sources'], 'readwrite');
  const done = completed(transaction);
  let failure: { error: unknown } | undefined;
  const guard = (step: () => void) => () => {
    try {
      step();
    } catch (error) {
      if (failure) return;
      failure = { error };
      transaction.abort();
    }
  };
  guard(() => run(transaction, guard))();
  try {
    await done;
  } catch (error) {
    throw failure ? failure.error : error;
  }
}

/**
 * PDF本体は初回だけ保存し、その後は編集状態を小さな別レコードとして更新する。
 * 記録は全タブで1つなので、PDFを開くたびに世代を変える。別の画面がそのPDFを閉じたり別のPDFを開いたりした後は、
 * この画面から書き戻さず、消しもしない。
 */
export class SessionStore {
  private database?: Promise<IDBDatabase>;
  private queue: Promise<void> = Promise.resolve();
  /** この画面が記録を持っているか（読み込んだか保存した）。 */
  hasData = false;
  /** 持っている記録の世代。 */
  private generation?: string;
  /** 別の画面が記録を消したか置き換えたため、この画面からは保存しない。 */
  detached = false;

  constructor(
    private key: string = SESSION_KEY,
    private factory: () => IDBFactory = () => indexedDB,
  ) {}

  private open() {
    if (this.database) return this.database;
    /** 失敗した接続を使い回さず、次の保存・読み込みで開き直す。 */
    const forget = () => {
      if (this.database === database) this.database = undefined;
    };
    let blocked = false;
    const database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = this.factory().open(SESSION_DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore('sessions');
        request.result.createObjectStore('sources').createIndex('session', 'session');
      };
      request.onsuccess = () => {
        const db = request.result;
        // ブロックで諦めた後に開けた接続は使わない。
        if (blocked) {
          db.close();
          return;
        }
        db.onversionchange = () => {
          db.close();
          forget();
        };
        resolve(db);
      };
      request.onerror = () => {
        forget();
        reject(request.error);
      };
      request.onblocked = () => {
        blocked = true;
        forget();
        reject(new Error('別の画面が復元用データを使用しています。'));
      };
    });
    return (this.database = database);
  }

  private enqueue<T>(operation: () => Promise<T>) {
    const result = this.queue.then(operation);
    this.queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  flush() {
    return this.queue;
  }

  async load() {
    const db = await this.open();
    const transaction = db.transaction(['sessions', 'sources']);
    const done = completed(transaction);
    const stateRequest = transaction.objectStore('sessions').get(this.key);
    const sourceRequest = transaction.objectStore('sources').index('session').getAll(this.key);
    await done;
    const state: unknown = stateRequest.result;
    this.hasData = state !== undefined;
    this.generation = generationOf(state);
    this.detached = false;
    if (state === undefined) return undefined;
    // 世代は保存先の都合なので、画面へは渡さない。
    if (state && typeof state === 'object') delete (state as { generation?: unknown }).generation;
    if (!isSession(state))
      throw new Error('復元用のデータが壊れています。PDFを開き直してください。');
    const records = sourceRequest.result as unknown[];
    const sources = state.sourceIds.map((id) => {
      const source = records.find(
        (entry): entry is SessionSource =>
          !!entry &&
          typeof entry === 'object' &&
          'id' in entry &&
          entry.id === id &&
          'name' in entry &&
          typeof entry.name === 'string' &&
          'data' in entry &&
          entry.data instanceof Blob,
      );
      if (!source) throw new Error('復元に必要なPDFが見つかりません。PDFを開き直してください。');
      return source;
    });
    return { state, sources };
  }

  /** 保存できたら true。別の画面が記録を消したか置き換えていたら何もせず false。 */
  save(state: SessionState, sources: SessionSource[]) {
    const snapshot = structuredClone(state);
    const sourceCopies = sources.map((source) => ({ ...source }));
    return this.enqueue(async () => {
      if (this.detached) return false;
      const db = await this.open();
      const fresh = !this.hasData;
      const generation = fresh ? crypto.randomUUID() : this.generation;
      let replaced = false;
      await transact(db, (transaction, guard) => {
        const sessions = transaction.objectStore('sessions');
        const store = transaction.objectStore('sources');
        const write = () => {
          for (const source of sourceCopies) {
            const key = [this.key, source.id];
            const record = { ...source, session: this.key };
            if (fresh) {
              store.put(record, key);
              continue;
            }
            const existing = store.getKey(key);
            existing.onsuccess = guard(() => {
              if (existing.result === undefined) store.put(record, key);
            });
          }
          sessions.put({ ...snapshot, generation }, this.key);
        };
        const current = sessions.get(this.key);
        current.onsuccess = guard(() => {
          if (!fresh) {
            if (current.result === undefined || generationOf(current.result) !== generation)
              replaced = true;
            else write();
            return;
          }
          // 新しく開いたPDFでは、前の記録のPDF本体を残さない。
          const old = store.index('session').getAllKeys(this.key);
          old.onsuccess = guard(() => {
            for (const key of old.result) store.delete(key);
            write();
          });
        });
      });
      if (replaced) {
        this.detached = true;
        return false;
      }
      this.generation = generation;
      this.hasData = true;
      return true;
    });
  }

  /** この画面の記録を消す。別の画面が開き直した記録は消さない。 */
  clear() {
    return this.enqueue(async () => {
      if (this.hasData && !this.detached) {
        const db = await this.open();
        await transact(db, (transaction, guard) => {
          const sessions = transaction.objectStore('sessions');
          const store = transaction.objectStore('sources');
          const current = sessions.get(this.key);
          current.onsuccess = guard(() => {
            if (current.result === undefined || generationOf(current.result) !== this.generation)
              return;
            sessions.delete(this.key);
            const keys = store.index('session').getAllKeys(this.key);
            keys.onsuccess = guard(() => {
              for (const key of keys.result) store.delete(key);
            });
          });
        });
      }
      this.hasData = false;
      this.generation = undefined;
      this.detached = false;
    });
  }
}
