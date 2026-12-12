// @vitest-environment jsdom
// ツールが増えても、同じ一覧から登録・画面切り替え・受け取りの約束を確かめる。
import 'fake-indexeddb/auto';
import { act } from 'preact/test-utils';
import { beforeAll, expect, onTestFinished, test } from 'vitest';
import { mountTool } from '../app/tool.test-support';
import '../engine/diff/jsdom.test-support';
import { optionsFor } from '../app/deliver';
import { registerTools, toolById } from '../app/registry';
import { instances } from '../app/workspace';
import { tools } from './index';

beforeAll(() => registerTools(tools));

test('ホームの貼り付け先は空白とコードポイント数を区別し、長い表も受け取る', () => {
  const candidates = (text: string) =>
    optionsFor({ kind: 'text', text }).map(({ tool }) => tool.id);
  expect(candidates(' \n\t　')).not.toContain('typing-game');
  expect(candidates('　')).not.toContain('mojicode-converter');
  expect(candidates('𠮷'.repeat(400))).toContain('mojicode-converter');
  expect(candidates('𠮷'.repeat(400) + '野')).not.toContain('mojicode-converter');
  expect(candidates('あ'.repeat(401))).not.toContain('mojicode-converter');
  const table = candidates('項目\t数量\n' + 'りんご\t3\n'.repeat(499));
  expect(table).toContain('table-maker');
  expect(table).toContain('typing-game');
});

test('切り替えメニューは閉じている間と表示中の両方の編集を反映する', () => {
  const tool = toolById('table-maker')!;
  const { host, instance } = mountTool(tool);
  const previous = instances.value;
  onTestFinished(() => {
    instances.value = previous;
  });
  instances.value = new Map([[tool.id, instance]]);
  const menu = host.querySelector<HTMLElement>('.tb-switcher')!;
  const area = host.querySelector<HTMLTextAreaElement>('.tm-cell-input')!;
  function input(value: string) {
    act(() => {
      area.value = value;
      area.dispatchEvent(new InputEvent('input', { bubbles: true }));
    });
  }
  input('品名');
  act(() => menu.showPopover());
  expect(menu.querySelector('.tb-switcher-summary')?.textContent).toBe(
    instance.status.value.summary,
  );
  expect(menu.querySelector('.tb-dot')).not.toBeNull();
  input('');
  expect(menu.querySelector('.tb-dot')).toBeNull();
  act(() => menu.hidePopover());
  input('担当');
  act(() => menu.showPopover());
  expect(menu.querySelector('.tb-dot')).not.toBeNull();
});

test('ツールのフォルダと登録した ID が重複や抜けなく対応する', () => {
  const entries = Object.keys(import.meta.glob('./*/index.tsx'));
  expect(tools.map(({ id }) => `./${id}/index.tsx`).sort()).toEqual(entries.sort());
});

test.each(tools)('$id は画面を切り替えても作業画面を保持する', (tool) => {
  expect(tool.id).toMatch(/^[A-Za-z0-9-]+$/);
  expect(toolById(tool.id)).toBe(tool);
  const { host, instance, show } = mountTool(tool);
  if (tool.intents.length) {
    expect(instance.receive).toBeTypeOf('function');
    expect(new Set(tool.intents.map(({ id }) => id)).size).toBe(tool.intents.length);
  }
  const body = host.querySelector('.tb-tool-body');
  expect(body).not.toBeNull();
  show(false);
  expect(host.querySelector('dialog[open]')).toBeNull();
  show(true);
  expect(host.querySelector('.tb-tool-body')).toBe(body);
  expect(
    host.querySelector('.tb-switcher [aria-current="page"] .tb-switcher-name')?.textContent,
  ).toBe(tool.name);
});
