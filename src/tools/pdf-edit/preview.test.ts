import { expect, test } from 'vitest';
import type { PageElement } from '../../engine/pdf/types';
import {
  currentPreviewPage,
  dropTargetIndex,
  hitElement,
  isPreviewZoom,
  parsePageNumber,
  previewWidth,
  stepZoom,
} from './preview';
import { Editor } from './editor';

const viewport = { top: 100, bottom: 700 };

test('倍率はPDFの寸法を基準にし、幅合わせでは表示領域を使う', () => {
  expect(previewWidth(600, 500, 100)).toBe(800);
  expect(previewWidth(600, 500, 200)).toBe(1600);
  expect(previewWidth(600, 500, 25)).toBe(200);
  expect(previewWidth(600, 500, 'fit')).toBe(500);
  expect(previewWidth(600, 0, 'fit')).toBe(1);
});
test('拡大縮小は上下限を守り、幅合わせ相当の倍率からも次の段階へ進む', () => {
  expect(stepZoom(100, 1)).toBe(125);
  expect(stepZoom(100, -1)).toBe(75);
  expect(stepZoom(88, 1)).toBe(100);
  expect(stepZoom(88, -1)).toBe(75);
  expect(stepZoom(400, 1)).toBe(300);
  expect(stepZoom(10, -1)).toBe(25);
  expect(isPreviewZoom('fit')).toBe(true);
  expect(isPreviewZoom(200)).toBe(true);
  for (const value of [NaN, 0, 400, '100', null]) expect(isPreviewZoom(value)).toBe(false);
});

test('長いページの途中では同じページを選び、上端を通過したら次へ進む', () => {
  expect(
    currentPreviewPage(
      [
        { top: -300, bottom: 180 },
        { top: 208, bottom: 1008 },
      ],
      viewport,
      false,
    ),
  ).toBe(0);
  expect(
    currentPreviewPage(
      [
        { top: -400, bottom: 80 },
        { top: 108, bottom: 908 },
      ],
      viewport,
      false,
    ),
  ).toBe(1);
});

test('ページ間の余白では次のページを選び、逆方向にも追従する', () => {
  const pages = [
    { top: -500, bottom: 110 },
    { top: 138, bottom: 450 },
    { top: 478, bottom: 1500 },
  ];
  expect(currentPreviewPage(pages, viewport, false)).toBe(1);
  expect(
    currentPreviewPage(
      pages.map(({ top, bottom }) => ({
        top: top + 100,
        bottom: bottom + 100,
      })),
      viewport,
      false,
    ),
  ).toBe(0);
});

test('短い最終ページも、スクロールの末尾で選べる', () => {
  expect(
    currentPreviewPage(
      [
        { top: -600, bottom: 450 },
        { top: 478, bottom: 680 },
      ],
      viewport,
      true,
    ),
  ).toBe(1);
});

test('空の文書や非表示の領域ではページを選ばない', () => {
  expect(currentPreviewPage([], viewport, true)).toBe(-1);
  expect(currentPreviewPage([{ top: 0, bottom: 500 }], { top: 0, bottom: 0 }, true)).toBe(-1);
  expect(currentPreviewPage([{ top: 124, bottom: 680 }], viewport, true)).toBe(0);
});

test('スクロールによる選択は編集履歴を増やさず、表示中のページを編集する', () => {
  const editor = new Editor();
  editor.open(
    [0, 1].map((index) => ({
      id: `page-${index}`,
      sourceId: 'sample',
      sourceIndex: index,
      rotation: 0,
    })),
  );
  const index = currentPreviewPage(
    [
      { top: -400, bottom: 80 },
      { top: 108, bottom: 908 },
    ],
    viewport,
    false,
  );
  editor.select(editor.pages[index]!.id);
  expect(editor.changed).toBe(false);
  expect(editor.canUndo).toBe(false);
  editor.rotate();
  expect(editor.pages.map((page) => page.rotation)).toEqual([0, 90]);
  editor.undo();
  expect(editor.selectedIndex).toBe(1);
  expect(editor.changed).toBe(false);
});

test('ページ番号の入力を1〜総ページ数の範囲に正規化し、不正値は無視する', () => {
  expect(parsePageNumber('2', 5)).toBe(2);
  expect(parsePageNumber(' 0 ', 5)).toBe(1);
  expect(parsePageNumber('99', 5)).toBe(5);
  expect(parsePageNumber('', 5)).toBeNull();
  expect(parsePageNumber('2a', 5)).toBeNull();
  expect(parsePageNumber('-1', 5)).toBeNull();
  expect(parsePageNumber('1', 0)).toBeNull();
});

test('サムネイルのドラッグ挿入位置を配列移動後の正しいインデックスに変換する', () => {
  // 4ページ [0, 1, 2, 3] での前後ドロップ
  expect(dropTargetIndex(0, 1, 'before', 4)).toBeNull();
  expect(dropTargetIndex(0, 1, 'after', 4)).toBe(1);
  expect(dropTargetIndex(0, 3, 'after', 4)).toBe(3);
  expect(dropTargetIndex(3, 0, 'before', 4)).toBe(0);
  expect(dropTargetIndex(3, 0, 'after', 4)).toBe(1);
  expect(dropTargetIndex(2, 2, 'before', 4)).toBeNull();
  expect(dropTargetIndex(2, 2, 'after', 4)).toBeNull();
  expect(dropTargetIndex(-1, 1, 'before', 4)).toBeNull();
  expect(dropTargetIndex(0, 4, 'after', 4)).toBeNull();
});

test('ページ上のクリック位置に重なる要素から最小面積の要素を選び、細い線も拾える', () => {
  const elements: PageElement[] = [
    { index: 0, kind: 'path', bounds: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } },
    { index: 1, kind: 'image', bounds: { x: 0.2, y: 0.2, width: 0.3, height: 0.2 } },
    { index: 2, kind: 'text', bounds: { x: 0.25, y: 0.25, width: 0.1, height: 0.05 } },
    // 同じ面積で重なる要素（後ろの index=4 を優先）
    { index: 3, kind: 'text', bounds: { x: 0.6, y: 0.6, width: 0.1, height: 0.1 } },
    { index: 4, kind: 'text', bounds: { x: 0.6, y: 0.6, width: 0.1, height: 0.1 } },
    // 極細の水平罫線
    { index: 5, kind: 'path', bounds: { x: 0.1, y: 0.92, width: 0.5, height: 0.001 } },
  ];
  expect(hitElement(elements, 0.28, 0.27)?.index).toBe(2);
  expect(hitElement(elements, 0.45, 0.35)?.index).toBe(1);
  expect(hitElement(elements, 0.15, 0.15)?.index).toBe(0);
  expect(hitElement(elements, 0.65, 0.65)?.index).toBe(4);
  expect(hitElement(elements, 0.3, 0.923)?.index).toBe(5);
  expect(hitElement(elements, 0.02, 0.02)).toBeUndefined();
  expect(hitElement(elements, -0.1, 0.5)).toBeUndefined();
});
