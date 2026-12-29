// アプリと Web 保存先で共有する JSON の形式。ブラウザーや特定の保存先に依存させない。
export const LIBRARY_FORMAT = 'toolbox-prompt-library';
export const LIBRARY_VERSION = 2;

export function emptyLibrary() {
  return { format: LIBRARY_FORMAT, version: LIBRARY_VERSION, prompts: [] };
}

/** Web で保存できるのは現行の版だけ。 */
export function validLibrary(value) {
  return inspectLibrary(value).error === undefined;
}

const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 読み込み時だけ版1を許可する。エラーの表示や旧版の変換はアプリで行う。 */
export function inspectLibrary(value, allowLegacy = false) {
  if (!isRecord(value) || value.format !== LIBRARY_FORMAT) return { error: 'format' };
  const { version, prompts } = value;
  if (typeof version !== 'number' || version > LIBRARY_VERSION) return { error: 'future' };
  if ((version !== LIBRARY_VERSION && !(allowLegacy && version === 1)) || !Array.isArray(prompts)) {
    return { error: 'invalid' };
  }
  const ids = new Set();
  for (const [index, item] of prompts.entries()) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      item.id === '' ||
      typeof item.title !== 'string' ||
      typeof item.body !== 'string' ||
      !Array.isArray(item.tags) ||
      !item.tags.every((tag) => typeof tag === 'string') ||
      (version === LIBRARY_VERSION &&
        (typeof item.summary !== 'string' || typeof item.hidden !== 'boolean'))
    ) {
      return { error: 'prompt', index };
    }
    if (ids.has(item.id)) return { error: 'duplicate', index };
    ids.add(item.id);
  }
  return { value };
}
