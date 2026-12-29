// 配色の選択と、今表示する色。「自動」のときの選択は null。
import { computed, signal } from '@preact/signals';
import { siteShell, type SiteShell, type Theme } from './site-shell';
import { storedSignal } from './storage';

export type { Theme };
export const THEME_KEY = 'toolbox-theme';

function localTheme() {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const systemTheme = signal<Theme>(system.matches ? 'dark' : 'light');
  system.addEventListener('change', () => {
    systemTheme.value = system.matches ? 'dark' : 'light';
  });
  const chosen = storedSignal<Theme | null>(
    THEME_KEY,
    (text) => (text === 'light' || text === 'dark' ? text : null),
    (value) => value,
  );
  return {
    choice: computed(() => chosen.value),
    resolved: computed(() => chosen.value ?? systemTheme.value),
    set: chosen.set,
    // 配布版ではツールのボタンで OS と同じ配色に戻すと、以後は OS に従う。
    toggle: (next: Theme) => chosen.set(next === systemTheme.value ? null : next),
  };
}

function sharedTheme(shell: SiteShell) {
  const read = () => ({ choice: shell.theme, resolved: shell.resolvedTheme });
  const state = signal(read());
  addEventListener('site-theme-change', () => {
    state.value = read();
  });
  return {
    choice: computed(() => (state.value.choice === 'auto' ? null : state.value.choice)),
    resolved: computed(() => state.value.resolved),
    set: (next: Theme | null) => shell.setTheme(next ?? 'auto'),
    toggle: (next: Theme) => shell.setTheme(next),
  };
}

const current = siteShell ? sharedTheme(siteShell) : localTheme();
export const themeChoice = current.choice;
export const theme = current.resolved;
export const setTheme = current.set;

export function toggleTheme() {
  current.toggle(theme.value === 'dark' ? 'light' : 'dark');
}

/** 連携時は「自動」も含めてサイトの決めた色を使い、単独時の「自動」は CSS に任せる。 */
const applied = siteShell ? theme : themeChoice;
export function applyTheme(root = document.documentElement) {
  const value = applied.value;
  if (value) root.dataset.tbTheme = value;
  else delete root.dataset.tbTheme;
}

applied.subscribe(() => applyTheme());
