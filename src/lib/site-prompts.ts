// 本人用サイトが本体の起動前に渡す保存先。配布 HTML は接続先も通信処理も持たない。
// read の結果と組になった revision でしか書けない。競合時は書き込まず例外にする。
export interface SitePromptStore {
  read(): Promise<{ text: string; revision: string }>;
  write(text: string, revision: string): Promise<void>;
}

declare global {
  interface Window {
    toolboxPromptStore?: SitePromptStore;
  }
}

export function sitePromptStore(): SitePromptStore | undefined {
  return window.location.protocol === 'https:' ? window.toolboxPromptStore : undefined;
}
