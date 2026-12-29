import { beforeEach, expect, test, vi } from 'vitest';
import type { Converted } from './convert';
import { createItems, isPending } from './items';
import { defaultSettings, type Settings } from './settings';

// 画像の読み込みと変換はブラウザーの機能を使うため、終わる時を決められる偽物にする。
const { conversions } = vi.hoisted(() => ({
  conversions: [] as {
    settings: Settings;
    resolve: (value: Converted) => void;
    reject: (error: Error) => void;
  }[],
}));
vi.mock('./convert', () => ({
  decode: async () => ({ width: 40, height: 30, close() {} }),
  convert: (_source: unknown, _edits: unknown, settings: Settings) =>
    new Promise<Converted>((resolve, reject) => conversions.push({ settings, resolve, reject })),
}));
beforeEach(() => {
  conversions.length = 0;
});

const result: Converted = {
  blob: new Blob(['jpeg']),
  width: 40,
  height: 30,
  format: 'jpeg',
  thumbnail: new Blob(['thumbnail']),
};

test('変換中に設定を変えた直後に古い変換が失敗しても、新しい設定で変換し直す', async () => {
  const store = createItems();
  const item = store.add(new Blob(['image']), 'a.png', 'a.png', 'a-変換');
  await vi.waitFor(() => expect(conversions).toHaveLength(1));
  store.changeSettings(item, { scale: 50 });
  conversions[0]!.reject(new Error('メモリー不足'));
  await vi.waitFor(() => expect(conversions).toHaveLength(2));
  expect(conversions[1]!.settings.scale).toBe(50);
  conversions[1]!.resolve(result);
  await store.idle();
  expect(item.error).toBeNull();
  expect(item.result).toBe(result);
  expect(isPending(item)).toBe(false);

  // 保存後に編集したら、新しい変換が終わる前から未保存に戻す。
  item.saved = true;
  store.schedule(item);
  expect(item.saved).toBe(false);
  expect(isPending(item)).toBe(true);
  await vi.waitFor(() => expect(conversions).toHaveLength(3));
  conversions[2]!.resolve(result);
  await store.idle();
  expect(item.saved).toBe(false);
});

test('設定は画像ごとに分け、すべてに適用した設定は後から加える画像にも使う', async () => {
  const store = createItems();
  const add = (name: string) => store.add(new Blob([name]), `${name}.png`, `${name}.png`, name);
  const a = add('a');
  const b = add('b');
  store.changeSettings(a, { scale: 50 });
  store.changeSettings(a, { quality: 80 });
  expect(a.settings).toEqual({ format: 'auto', scale: 50, quality: 80 });
  expect(b.settings).toEqual(defaultSettings());

  const all: Settings = { format: 'jpeg', scale: 25, quality: 70 };
  store.applyToAll(all);
  const c = add('c');
  // 同じ設定にそろえた後も、1枚の変更をほかの画像・後から加える画像に広げない。
  store.changeSettings(b, { scale: 75 });
  const d = add('d');
  const expected = [all, { ...all, scale: 75 }, all, all];
  expect([a, b, c, d].map((item) => item.settings)).toEqual(expected);

  // 変換は、待っている間に変えた設定も含め、始める時点の設定で行う。
  for (let index = 0; index < expected.length; index++) {
    await vi.waitFor(() => expect(conversions).toHaveLength(index + 1));
    conversions[index]!.resolve(result);
  }
  await store.idle();
  expect(conversions.map((conversion) => conversion.settings)).toEqual(expected);
});

test('一覧の中で画像を動かすと、PDF にまとめる順もその順になる', () => {
  const store = createItems();
  const [a, b, c] = ['a', 'b', 'c'].map((name) =>
    store.add(new Blob([name]), `${name}.png`, `${name}.png`, name),
  );
  store.move(c!, 0);
  expect(store.items.value).toEqual([c, a, b]);
  store.move(c!, 5);
  expect(store.items.value).toEqual([a, b, c]);
  store.move(a!, 1);
  expect(store.items.value).toEqual([b, a, c]);
});
