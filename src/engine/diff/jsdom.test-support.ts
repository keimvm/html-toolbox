// jsdom では Vite の WASM の URL を直接読めない。読み込みだけを置き換え、実物で比較する。
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { beforeAll, vi } from 'vitest';
import { loadDiff } from './index';

vi.mock('./wasm/target/wasm32-unknown-unknown/release/text_diff.wasm?init', () => ({
  default: async (imports: WebAssembly.Imports) => {
    const bytes = await readFile(
      join(import.meta.dirname, 'wasm/target/wasm32-unknown-unknown/release/text_diff.wasm'),
    );
    const { instance } = await WebAssembly.instantiate(new Uint8Array(bytes), imports);
    return instance;
  },
}));

beforeAll(loadDiff);
