// @vitest-environment jsdom
import { signal } from '@preact/signals';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, onTestFinished, test, vi } from 'vitest';
import './tool.test-support';
import type { SiteShell, Theme } from '../lib/site-shell';
import { theme, themeChoice, toggleTheme, THEME_KEY } from '../lib/theme';
import { App } from './App';
import { registerTools } from './registry';
import { instances } from './workspace';

// 本人用サイトは起動前に配色とナビゲーションを用意する。デスクトップ表示の iPad を想定。
const site = vi.hoisted(() => {
  document.documentElement.setAttribute('data-site-web', '');
  document.documentElement.setAttribute('data-site-navigation', '');
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
  Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 });
  localStorage.setItem('toolbox-theme', 'light');
  let choice: SiteShell['theme'] = 'auto';
  let system: Theme = 'dark';
  const notify = () => window.dispatchEvent(new Event('site-theme-change'));
  const setTheme = vi.fn((next: SiteShell['theme']) => {
    choice = next;
    notify();
  });
  window.siteShell = {
    version: 1,
    get theme() {
      return choice;
    },
    get resolvedTheme() {
      return choice === 'auto' ? system : choice;
    },
    setTheme,
  };
  return {
    setTheme,
    system(value: Theme) {
      system = value;
      notify();
    },
  };
});

const status = signal({ guard: false });
const tool = { View: () => null, status };
registerTools([
  {
    id: 'test',
    name: 'テスト',
    icon: '',
    description: '',
    colors: ['#111', '#fff'],
    intents: [],
    create: () => tool,
  },
]);
instances.value = new Map([['test', tool]]);

function mount() {
  const host = document.createElement('div');
  document.body.append(host);
  act(() => render(<App />, host));
  onTestFinished(() => {
    act(() => render(null, host));
    host.remove();
  });
  return host;
}

test('配色の切り替えとリセットをサイトへ伝え、自動の色もサイトから受け取る', () => {
  const host = mount();
  const click = (selector: string) => act(() => host.querySelector<HTMLElement>(selector)!.click());
  expect(themeChoice.value).toBeNull();
  expect(document.documentElement.dataset.tbTheme).toBe('dark');
  act(toggleTheme);
  expect(site.setTheme).toHaveBeenLastCalledWith('light');
  expect(themeChoice.value).toBe('light');
  click('input[value="dark"]');
  expect(site.setTheme).toHaveBeenLastCalledWith('dark');
  expect(localStorage.getItem(THEME_KEY)).toBe('light');
  click('.settings-reset');
  expect(site.setTheme).toHaveBeenLastCalledWith('auto');
  expect(themeChoice.value).toBeNull();
  act(() => site.system('light'));
  expect(theme.value).toBe('light');
  expect(document.documentElement.dataset.tbTheme).toBe('light');
  expect(localStorage.getItem(THEME_KEY)).toBe('light');
});

test('iPad で別サイトへ移るとき、隠れたツールに作業がある場合だけ確認を出す', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const navigate = () =>
    window.dispatchEvent(new Event('site-before-navigate', { cancelable: true }));
  const unload = () => window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  mount();
  expect(navigate()).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  act(() => {
    status.value = { guard: true };
  });
  expect(navigate()).toBe(false);
  expect(unload()).toBe(false);
  confirm.mockReturnValue(true);
  expect(navigate()).toBe(true);
  expect(unload()).toBe(true);
  expect(unload()).toBe(false);
  expect(navigate()).toBe(true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(unload()).toBe(false);
  expect(confirm).toHaveBeenCalledTimes(3);
  act(() => {
    status.value = { guard: false };
  });
  expect(navigate()).toBe(true);
  expect(confirm).toHaveBeenCalledTimes(3);
});
