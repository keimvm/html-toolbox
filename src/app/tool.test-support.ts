// jsdom でツールの画面を開く。ツール本体より先にこのファイルを import する。
import { h, render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterAll, onTestFinished, vi } from 'vitest';
import { installPopover } from '../ui/popover.test-support';
import { ToolContext } from './frame';
import type { ToolDefinition } from './tool';

// 配色とアニメーションの設定は、共通部品が読み込み時に参照する。
vi.hoisted(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    addEventListener() {},
    removeEventListener() {},
  }));
});
// 背景の群れは canvas に描くだけなので、jsdom では動かさない。
vi.mock('../ui/flock/animation.js', () => ({ mountFlock: () => ({ set() {}, stop() {} }) }));
export const { isOpen } = installPopover(window);
afterAll(() => vi.unstubAllGlobals());

export function enter(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    input.value = value;
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
}

/** jsdom で使うダイアログにモーダルの開閉だけを補う。 */
export function stubDialog(host: HTMLElement) {
  const dialog = host.querySelector('dialog')!;
  dialog.showModal = () => (dialog.open = true);
  dialog.close = () => (dialog.open = false);
  return dialog;
}

export function mount(view: (active: boolean) => ComponentChildren) {
  const host = document.createElement('div');
  document.body.append(host);
  onTestFinished(() => {
    act(() => render(null, host));
    host.remove();
  });
  function show(active: boolean) {
    host.hidden = !active;
    act(() => render(view(active), host));
  }
  show(true);
  return { host, show };
}

/** 本番と同じ ToolFrame を使い、画面を切り替えても同じインスタンスを保つ。 */
export function mountTool(tool: ToolDefinition, instance = tool.create()) {
  const screen = mount((active) =>
    h(ToolContext.Provider, { value: tool }, h(instance.View, { active })),
  );
  return { ...screen, instance };
}
