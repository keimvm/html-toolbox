// 文字コード変換。文字を入れるとコードの値が分かり、コードの値を入れるとどの文字か分かる。
// 欄ごとに文字コードを決め、入力の意味を推測しない。読めない値は推測で別の文字にせず、どこが読めないかを示す。
// 入力した内容は保存しない。
import { computed, signal } from '@preact/signals';
import { useRef, useState } from 'preact/hooks';
import { ToolFrame } from '../../app/frame';
import type { Incoming, ToolDefinition } from '../../app/tool';
import { copyImage, copyText } from '../../lib/clipboard';
import { Button, IconButton, toast } from '../../ui/components';
import { Icon } from '../../ui/icons';
import { codePoints, formatField, parseField, type CodeField } from './codec';
import { canListFonts, fontFamilyValue, listFontFamilies } from './fonts';
import { previewPng } from './preview-image';
import { ShiftJisTable } from './sjis';
import icon from './icon.png';
import './style.css';

/** 調べる文字の数の目安。長い文章は欄が読みにくくなるため、ホームからは受け取らない。 */
const MAX_INSPECT = 400;

const FIELDS: { field: CodeField; label: string; unit: string; placeholder: string }[] = [
  { field: 'codepoint', label: 'Unicode', unit: 'コードポイント', placeholder: '例：U+3042' },
  { field: 'utf8', label: 'UTF-8', unit: 'バイト', placeholder: '例：E3 81 82' },
  { field: 'utf16', label: 'UTF-16', unit: '符号単位', placeholder: '例：3042' },
  { field: 'sjis', label: 'Shift_JIS', unit: 'バイト', placeholder: '例：82 A0' },
];

function CopyValue({ label, value }: { label: string; value: string }) {
  return (
    <IconButton
      icon="copy"
      label={`${label}をコピー`}
      disabled={!value}
      onClick={async () => {
        if (await copyText(value)) toast(`${label}をコピーしました。`, { tone: 'success' });
        else toast('コピーできませんでした。欄を選択してコピーしてください。', { tone: 'error' });
      }}
    />
  );
}

function Preview({
  text,
  stale,
  onExample,
}: {
  text: string;
  stale: boolean;
  onExample: (value: string) => void;
}) {
  const preview = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(128);
  const [font, setFont] = useState('');
  const [fonts, setFonts] = useState<Set<string> | null>(null);
  const [fontMessage, setFontMessage] = useState(
    canListFonts() ? '' : 'フォントの一覧を取得できないため、フォント名を直接入力してください。',
  );
  const unknownFont = fonts && font.trim() && !fonts.has(font.trim());

  async function loadFonts() {
    try {
      const families = await listFontFamilies();
      setFonts(new Set(families));
      setFontMessage(`${families.length} 個のフォントを読み込みました。欄から選べます。`);
    } catch {
      setFontMessage('フォント一覧を取得できませんでした。フォント名を直接入力してください。');
    }
  }

  async function copyPreview() {
    if (!preview.current || !text || stale) return;
    const png = previewPng(preview.current);
    try {
      const [copied] = await Promise.all([copyImage(png), png]);
      if (copied) {
        toast('画像をコピーしました。', { tone: 'success' });
      } else {
        toast('画像をコピーできませんでした。クリップボードの権限を確認してください。', {
          tone: 'error',
        });
      }
    } catch {
      toast('画像を作成できませんでした。文字サイズを小さくするか、文章を短くしてください。', {
        tone: 'error',
      });
    }
  }

  return (
    <section class="mc-view" aria-labelledby="mc-view-title">
      <div class="mc-head">
        <h2 id="mc-view-title">
          <Icon name="scan-text" />
          字形プレビュー
        </h2>
        <Button icon="image" variant="primary" disabled={!text || stale} onClick={copyPreview}>
          画像をコピー
        </Button>
      </div>
      <div class="mc-stage tb-scroll">
        {text ? (
          <div
            ref={preview}
            class="mc-preview"
            lang="ja"
            style={{ fontFamily: fontFamilyValue(font), fontSize: size }}
            data-stale={stale ? '' : undefined}
          >
            {text}
          </div>
        ) : stale ? (
          <div class="mc-empty">コードを修正すると、ここに文字が表示されます。</div>
        ) : (
          <div class="mc-empty">
            <div class="mc-specimen" aria-hidden="true">
              あ
            </div>
            <p>どの欄を編集しても、ほかの欄に反映されます</p>
            <div class="mc-examples">
              入力例
              {['あ', '高髙', '吉𠮷'].map((example) => (
                <Button key={example} onClick={() => onExample(example)}>
                  {example}
                </Button>
              ))}
            </div>
          </div>
        )}
      </div>
      {stale && text && (
        <p class="mc-stale-note">入力に誤りがあるため、直前の文字を表示しています。</p>
      )}
      <div class="mc-settings">
        <div class="mc-setting">
          <label for="mc-font">フォント</label>
          <input
            id="mc-font"
            class="tb-input"
            list="mc-font-list"
            placeholder={fonts ? '選択または入力' : '標準（名前を入力）'}
            spellcheck={false}
            autocomplete="off"
            aria-describedby="mc-font-status"
            value={font}
            onInput={(event) => setFont(event.currentTarget.value)}
          />
          <datalist id="mc-font-list">
            {fonts && [...fonts].map((family) => <option key={family} value={family} />)}
          </datalist>
          {canListFonts() && !fonts && (
            <Button icon="list" title="PCのフォントを一覧にする" onClick={loadFonts}>
              一覧を取得
            </Button>
          )}
        </div>
        <p class="tb-hint" id="mc-font-status" role="status">
          {unknownFont
            ? '一覧にないフォントです。未インストール時は標準書体で表示します。'
            : fontMessage}
        </p>
        <div class="mc-setting">
          <label for="mc-size">文字サイズ</label>
          <input
            id="mc-size"
            type="range"
            min="24"
            max="224"
            step="4"
            value={size}
            aria-valuetext={`${size} ピクセル`}
            onInput={(event) => setSize(event.currentTarget.valueAsNumber)}
          />
          <output for="mc-size">{size} px</output>
        </div>
      </div>
    </section>
  );
}

function create() {
  // ブラウザー標準の TextDecoder('shift_jis') で、最初に開いたときに表を作る。
  const sjis = new ShiftJisTable();
  const text = signal('');
  /** 編集中の表記を保つ。読めないときは最後に変換できた文字を残す。 */
  const editing = signal<{ field: CodeField; raw: string; error?: string } | null>(null);
  const fields = computed(() =>
    FIELDS.map((spec) => ({ ...spec, ...formatField(spec.field, text.value, sjis) })),
  );
  const characters = computed(() => [...text.value]);
  const status = computed(() => {
    const chars = characters.value;
    if (!chars.length) return {};
    const shown = chars.slice(0, 10).join('');
    return { summary: `「${shown}${chars.length > 10 ? '…' : ''}」（${chars.length}文字）` };
  });

  function setText(value: string) {
    text.value = value;
    editing.value = null;
  }

  function edit(field: CodeField, raw: string) {
    const result = parseField(field, raw, sjis);
    if (!result.ok) {
      editing.value = { field, raw, error: result.error };
      return;
    }
    text.value = result.value;
    editing.value = { field, raw };
  }

  function View() {
    const input = useRef<HTMLTextAreaElement>(null);
    const current = editing.value;
    const stale = Boolean(current?.error);

    function replaceText(value: string) {
      setText(value);
      input.current?.focus();
    }

    return (
      <ToolFrame
        actions={
          <Button
            class="mc-clear"
            icon="trash"
            aria-label="入力をクリア"
            title="入力をクリア"
            disabled={!text.value && !current?.raw}
            onClick={() => replaceText('')}
          >
            <span>入力をクリア</span>
          </Button>
        }
      >
        <div class="mc">
          <section class="mc-codes" aria-labelledby="mc-codes-title">
            <div class="mc-head">
              <h2 id="mc-codes-title">
                <Icon name="code" />
                文字と文字コード
              </h2>
              <span class="tb-badge">入力・編集</span>
            </div>
            <div class="mc-fields">
              <div class="mc-field">
                <label for="mc-text">
                  文字
                  <span>{stale ? '直前の値' : `${characters.value.length} 文字`}</span>
                </label>
                <div class="tb-input mc-entry">
                  <textarea
                    ref={input}
                    id="mc-text"
                    class="mc-text tb-scroll"
                    rows={2}
                    placeholder="文字を入力、または貼り付け"
                    spellcheck={false}
                    autocomplete="off"
                    data-stale={stale ? '' : undefined}
                    value={text.value}
                    onInput={(event) => setText(event.currentTarget.value)}
                  />
                  <CopyValue label="文字" value={stale ? '' : text.value} />
                </div>
              </div>
              {fields.value.map(({ field, label, unit, placeholder, value, count, problem }) => {
                const own = current?.field === field;
                const message = own ? current.error : stale ? undefined : problem;
                const id = `mc-${field}`;
                return (
                  <div class="mc-field" key={field}>
                    <label for={id}>
                      {label}
                      {field === 'sjis' && <small>Windows（CP932）</small>}
                      <span>
                        {!stale && count !== undefined ? `${count} ` : ''}
                        {unit}
                      </span>
                    </label>
                    <div class="tb-input mc-entry">
                      <textarea
                        id={id}
                        class="mc-code tb-scroll"
                        rows={1}
                        placeholder={message ? '' : placeholder}
                        spellcheck={false}
                        autocomplete="off"
                        value={own ? current.raw : value}
                        aria-invalid={own && stale ? 'true' : undefined}
                        aria-describedby={`${id}-status`}
                        data-stale={stale && !own ? '' : undefined}
                        onInput={(event) => edit(field, event.currentTarget.value)}
                        onBlur={() => {
                          if (editing.value?.field === field && !editing.value.error)
                            editing.value = null;
                        }}
                      />
                      <CopyValue label={`${label}の値`} value={stale ? '' : value} />
                    </div>
                    <p class={own ? 'tb-error' : 'tb-hint'} id={`${id}-status`} role="status">
                      {message}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
          <Preview text={text.value} stale={stale} onExample={replaceText} />
        </div>
      </ToolFrame>
    );
  }

  return {
    View,
    status,
    receive(_intent: string, input: Incoming) {
      if (input.kind === 'text') setText(input.text);
    },
  };
}

export const mojicodeConverter: ToolDefinition = {
  id: 'mojicode-converter',
  name: '文字コード変換',
  description: 'Unicode・UTF-8・Shift_JIS を相互変換',
  icon,
  intents: [
    {
      id: 'inspect',
      label: '文字コードを調べる',
      detail: '文字コード変換：Unicode・UTF-8・UTF-16・Shift_JIS の値',
      icon: 'type',
      accepts: (input) =>
        input.kind === 'text' &&
        // 1コードポイントは UTF-16 で最大2単位。長文全体を配列にしない。
        input.text.length <= MAX_INSPECT * 2 &&
        input.text.trim() !== '' &&
        (input.text.length <= MAX_INSPECT || codePoints(input.text).length <= MAX_INSPECT),
    },
  ],
  create,
};
