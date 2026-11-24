import { expect, test } from 'vitest';
import { preferPng } from './fit';
import { baseName, formatBytes } from '../../lib/format';
import { clampScale, defaultSettings, effective } from './settings';

test('大きさの倍率は 1〜100 の整数に収め、不正な値は 100 にする', () => {
  expect(clampScale(100)).toBe(100);
  expect(clampScale(50.4)).toBe(50);
  expect(clampScale(0)).toBe(1);
  expect(clampScale(-10)).toBe(1);
  expect(clampScale(150)).toBe(100);
  expect(clampScale(Number.NaN)).toBe(100);
});

test('最初の設定は、形式を自動・サイズ 100%・画質 100% にする', () => {
  expect(defaultSettings()).toEqual({
    format: 'auto',
    scale: 100,
    quality: 100,
  });
});

test('画像ごとに変えた設定が基準設定を上書きする', () => {
  const global = {
    format: 'auto' as const,
    scale: 100,
    quality: 100,
  };
  expect(effective(global, {})).toEqual(global);
  expect(effective(global, { format: 'png', scale: 50, quality: 70 })).toEqual({
    format: 'png',
    scale: 50,
    quality: 70,
  });
});

test('容量の表示と、保存名の元になる名前', () => {
  expect(formatBytes(512)).toBe('512 B');
  expect(formatBytes(820_400)).toBe('820 KB');
  expect(formatBytes(1_234_567)).toBe('1.23 MB');
  expect(formatBytes(23_456_789)).toBe('23.5 MB');
  // 丸めで桁が上がる境目。
  expect(formatBytes(999_600)).toBe('1.00 MB');
  expect(formatBytes(9_996_000)).toBe('10.0 MB');
  expect(formatBytes(99_960_000)).toBe('100 MB');
  expect(baseName('IMG_0001.HEIC')).toBe('IMG_0001');
  expect(baseName('報告書.v2.pdf')).toBe('報告書.v2');
  expect(baseName('.hidden')).toBe('.hidden');
});

test('形式が自動のとき、PNG が最高画質の JPEG の 1.5 倍以下なら PNG にする', () => {
  expect(preferPng(1_500_000, 1_000_000)).toBe(true);
  expect(preferPng(1_500_001, 1_000_000)).toBe(false);
});
