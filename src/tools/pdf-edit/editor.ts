// PDF編集のページの並び・回転と、取り消しの履歴。元の PDF には手を加えず、どの元ファイルの何ページ目かだけを持つ。
import type { PageRef, Rotation } from '../../engine/pdf/types';

/** 並べたページ。id は並びの中で一意（同じ元のページを2回並べても区別する）。 */
export interface EditorPage extends PageRef {
  id: string;
}

interface Snapshot {
  pages: EditorPage[];
  selectedId: string;
}

export interface EditorState extends Snapshot {
  history: Snapshot[];
  initialPages: EditorPage[];
}

function isPages(value: unknown): value is EditorPage[] {
  return (
    Array.isArray(value) &&
    value.every((page: unknown) => {
      if (!page || typeof page !== 'object') return false;
      return (
        'id' in page &&
        typeof page.id === 'string' &&
        /^[\w-]+$/.test(page.id) &&
        'sourceId' in page &&
        typeof page.sourceId === 'string' &&
        'sourceIndex' in page &&
        Number.isInteger(page.sourceIndex) &&
        Number(page.sourceIndex) >= 0 &&
        'rotation' in page &&
        [0, 90, 180, 270].includes(Number(page.rotation)) &&
        typeof page.rotation === 'number'
      );
    }) &&
    new Set(value.map((page: EditorPage) => page.id)).size === value.length
  );
}
function isSnapshot(value: unknown): value is Snapshot {
  return (
    !!value &&
    typeof value === 'object' &&
    'pages' in value &&
    isPages(value.pages) &&
    'selectedId' in value &&
    typeof value.selectedId === 'string' &&
    (value.pages.length
      ? value.pages.some((page) => page.id === value.selectedId)
      : value.selectedId === '')
  );
}
export function isEditorState(value: unknown): value is EditorState {
  return (
    isSnapshot(value) &&
    'history' in value &&
    Array.isArray(value.history) &&
    value.history.length <= 50 &&
    value.history.every(isSnapshot) &&
    'initialPages' in value &&
    isPages(value.initialPages)
  );
}

/** 元PDFには手を加えず、ページの順序と回転だけを保持する。 */
export class Editor {
  pages: EditorPage[] = [];
  selectedId = '';
  private history: Snapshot[] = [];
  private initialSignature = '[]';

  snapshot(): EditorState {
    return structuredClone({
      pages: this.pages,
      selectedId: this.selectedId,
      history: this.history,
      initialPages: JSON.parse(this.initialSignature) as EditorPage[],
    });
  }

  restore(state: unknown) {
    if (!isEditorState(state)) throw new Error('復元用の編集状態が壊れています。');
    const copy = structuredClone(state);
    this.pages = copy.pages;
    this.selectedId = copy.selectedId;
    this.history = copy.history;
    this.initialSignature = JSON.stringify(copy.initialPages);
  }

  get selected() {
    return this.pages.find((page) => page.id === this.selectedId);
  }

  get selectedIndex() {
    return this.pages.findIndex((page) => page.id === this.selectedId);
  }

  get undoCount() {
    return this.history.length;
  }

  get canUndo() {
    return this.history.length > 0;
  }

  /** 次に取り消す編集の識別に使う。選択を変えても同じ記録を返す。 */
  get lastEdit(): object | undefined {
    return this.history.at(-1);
  }

  get changed() {
    return JSON.stringify(this.pages) !== this.initialSignature;
  }

  open(pages: EditorPage[]) {
    this.pages = structuredClone(pages);
    this.selectedId = pages[0]?.id ?? '';
    this.history = [];
    this.initialSignature = JSON.stringify(this.pages);
  }

  select(id: string) {
    if (this.pages.some((page) => page.id === id)) this.selectedId = id;
  }

  private remember() {
    this.history.push({
      pages: structuredClone(this.pages),
      selectedId: this.selectedId,
    });
    if (this.history.length > 50) this.history.shift();
  }

  private find(ids: string | readonly string[]) {
    const wanted = new Set(typeof ids === 'string' ? [ids] : ids);
    return this.pages.filter((page) => wanted.has(page.id));
  }

  /** ページを回す。複数のページも1回の操作として回す。 */
  rotate(direction: 90 | -90 = 90, ids: string | readonly string[] = this.selectedId) {
    const targets = this.find(ids);
    if (!targets.length) return false;
    this.remember();
    for (const page of targets)
      page.rotation = ((((page.rotation + direction) % 360) + 360) % 360) as Rotation;
    return true;
  }

  /** ページを削除する。複数のページも1回の操作として削除し、すべてのページは削除しない。 */
  remove(ids: string | readonly string[] = this.selectedId) {
    const targets = new Set(this.find(ids));
    if (!targets.size || targets.size >= this.pages.length) return false;
    this.remember();
    const index = this.selectedIndex;
    const rest = this.pages.filter((page) => !targets.has(page));
    // 選んでいたページを消したら、その後ろで最初に残るページ、なければ最後に残るページを選ぶ。
    if (targets.has(this.pages[index]!))
      this.selectedId = (
        this.pages.slice(index + 1).find((page) => !targets.has(page)) ?? rest.at(-1)!
      ).id;
    this.pages = rest;
    return true;
  }

  move(id: string, target: number) {
    const index = this.pages.findIndex((page) => page.id === id);
    if (
      index < 0 ||
      !Number.isInteger(target) ||
      target < 0 ||
      target >= this.pages.length ||
      index === target
    )
      return false;
    this.remember();
    this.pages.splice(target, 0, this.pages.splice(index, 1)[0]!);
    this.selectedId = id;
    return true;
  }

  append(pages: EditorPage[]) {
    if (!pages.length) return false;
    this.remember();
    this.pages.push(...structuredClone(pages));
    this.selectedId = pages[0]!.id;
    return true;
  }

  /** ページを別のページ（要素を取り除いたものなど）に差し替える。取り消せる。 */
  replace(id: string, page: EditorPage) {
    const index = this.pages.findIndex((item) => item.id === id);
    if (index < 0 || this.pages.some((item) => item.id === page.id)) return false;
    this.remember();
    this.pages[index] = structuredClone(page);
    if (this.selectedId === id) this.selectedId = page.id;
    return true;
  }

  undo() {
    const previous = this.history.pop();
    if (!previous) return false;
    this.pages = previous.pages;
    this.selectedId = previous.selectedId;
    return true;
  }
}
