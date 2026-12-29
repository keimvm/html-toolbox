// 本人用サイトがアプリ起動前に渡す配色。Web の表示・ナビゲーション・保存先は別々に有効になる。
export type Theme = 'light' | 'dark';

export interface SiteShell {
  readonly version: 1;
  readonly theme: Theme | 'auto';
  readonly resolvedTheme: Theme;
  setTheme(choice: Theme | 'auto'): void;
}

declare global {
  interface Window {
    siteShell?: SiteShell;
  }
}

const root = document.documentElement;
export const siteWeb = location.protocol !== 'file:' && root.hasAttribute('data-site-web');
export const siteNavigation = siteWeb && root.hasAttribute('data-site-navigation');
export const siteShell = siteWeb && window.siteShell?.version === 1 ? window.siteShell : undefined;
