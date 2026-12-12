import { useState } from 'preact/hooks';
import { isMac } from '../../lib/platform';
import { storedSignal } from '../../lib/storage';
import { Button, Dialog, Field } from '../../ui/components';

const defaultShortcut = isMac ? 'Meta+Enter' : 'Ctrl+Enter';

// 文字入力や変換に使う単独キーを奪わない。F キーは単独でも使える。
function isShortcut(value: string) {
  return (
    /^(Ctrl\+)?(Alt\+)?(Shift\+)?(Meta\+)?(Enter|Space|[A-Z0-9]|F(?:[1-9]|1[0-2]))$/.test(value) &&
    (/^(?:Shift\+)?F\d+$/.test(value) ||
      value === 'Shift+Enter' ||
      /Ctrl\+|Alt\+|Meta\+/.test(value))
  );
}

function preference(action: string) {
  return storedSignal(
    `toolbox-typing-game-${action}-shortcut`,
    (value) => (value && isShortcut(value) ? value : defaultShortcut),
    (value) => (value === defaultShortcut ? null : value),
  );
}

export const startShortcut = preference('start');
export const finishShortcut = preference('finish');

const fields = [
  ['開始', startShortcut],
  ['終了', finishShortcut],
] as const;

export function eventShortcut(event: KeyboardEvent) {
  let key = event.key;
  if (key === ' ') key = 'Space';
  else if (/^[a-z]$/.test(key)) key = key.toUpperCase();
  // Mac の Option と英数字を組み合わせると、key には記号などが届く。
  else if (event.altKey && !/^[A-Z0-9]$/.test(key) && /^(Key[A-Z]|Digit[0-9])$/.test(event.code))
    key = event.code.replace(/^(Key|Digit)/, '');
  return [
    event.ctrlKey && 'Ctrl',
    event.altKey && 'Alt',
    event.shiftKey && 'Shift',
    event.metaKey && 'Meta',
    key,
  ]
    .filter(Boolean)
    .join('+');
}

export function shortcutLabel(value: string) {
  return value.replace('Meta+', isMac ? '⌘+' : 'Win+').replaceAll('+', ' + ');
}

export function ShortcutSettings() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  function close() {
    setOpen(false);
    setError('');
  }
  return (
    <>
      <Button
        size="small"
        variant="quiet"
        icon="keyboard"
        title="ショートカット設定"
        aria-label="ショートカット設定"
        onClick={() => setOpen(true)}
      >
        <span class="tg-shortcut-label">ショートカット設定</span>
      </Button>
      <Dialog
        open={open}
        title="ショートカット設定"
        onClose={close}
        actions={
          <Button variant="primary" onClick={close}>
            閉じる
          </Button>
        }
      >
        <div class="tg-shortcut-fields">
          <p class="tb-hint" id="tg-shortcut-help">
            変更したい欄を選び、使いたいキーを押してください。Ctrl・Alt・{isMac ? '⌘' : 'Win'}{' '}
            と英数字・Enter・Space の組み合わせ、Shift + Enter、F1〜F12 が使えます。
          </p>
          {fields.map(([label, shortcut]) => (
            <Field key={label} label={label}>
              <input
                class="tb-input"
                aria-describedby="tg-shortcut-help"
                readOnly
                value={shortcutLabel(shortcut.value)}
                onKeyDown={(event) => {
                  if (
                    event.isComposing ||
                    event.keyCode === 229 ||
                    ['Tab', 'Escape'].includes(event.key)
                  )
                    return;
                  event.preventDefault();
                  if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key))
                    return;
                  const value = eventShortcut(event);
                  if (!isShortcut(value)) {
                    setError('このキーは設定できません。別の組み合わせを押してください。');
                    return;
                  }
                  shortcut.set(value);
                  setError('');
                }}
              />
            </Field>
          ))}
          {error && (
            <p class="tb-error" role="alert">
              {error}
            </p>
          )}
          <Button
            size="small"
            onClick={() => {
              startShortcut.set(defaultShortcut);
              finishShortcut.set(defaultShortcut);
              setError('');
            }}
          >
            初期設定に戻す
          </Button>
        </div>
      </Dialog>
    </>
  );
}
