// ツールの並びと表示・非表示。ホームと設定メニュー、ツールの一覧が同じものを使う。
import { createCards } from './cards';
import { allTools } from './registry';

let shared: ReturnType<typeof createCards> | undefined;
/** ツールを登録した後（最初の表示のとき）に作る。 */
export const useCards = () => (shared ??= createCards(allTools().map((tool) => tool.id)));

// ドラッグと上下ボタンで同じ移動処理を使い、非表示の設定も保つ。
export function moveCard(id: string, to: number) {
  const cards = useCards();
  const { order, hidden } = cards.arranged.value;
  const from = order.indexOf(id);
  if (from < 0 || from === to || to < 0 || to >= order.length) return;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, id);
  cards.save(next, hidden);
}

export function showCard(id: string, shown: boolean) {
  const cards = useCards();
  const hidden = new Set(cards.arranged.value.hidden);
  if (shown) hidden.delete(id);
  else hidden.add(id);
  cards.save(cards.arranged.value.order, hidden);
}
