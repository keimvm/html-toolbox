import { useState } from 'preact/hooks';
import { Button, Field } from '../../ui/components';
import { MAX_COLS, MAX_ROWS, resizeTable, type TableData } from './model';

export function SizeForm({
  table,
  onApply,
  onClose,
}: {
  table: TableData;
  onApply: (next: TableData) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState(table.rows.length);
  const [cols, setCols] = useState(table.alignments.length);
  const valid =
    Number.isInteger(rows) &&
    rows >= 1 &&
    rows <= MAX_ROWS &&
    Number.isInteger(cols) &&
    cols >= 1 &&
    cols <= MAX_COLS;
  const change =
    valid && (rows !== table.rows.length || cols !== table.alignments.length)
      ? resizeTable(table, rows, cols)
      : null;
  const removed = change?.removed ?? 0;

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (change) onApply(change.table);
      }}
    >
      <div class="tm-size-fields">
        <Field label="行数" hint={`1〜${MAX_ROWS}行`}>
          <input
            class="tb-input"
            type="number"
            required
            min={1}
            max={MAX_ROWS}
            defaultValue={table.rows.length}
            onFocus={(event) => event.currentTarget.select()}
            onInput={(event) => setRows(event.currentTarget.valueAsNumber)}
          />
        </Field>
        <Field label="列数" hint={`1〜${MAX_COLS}列`}>
          <input
            class="tb-input"
            type="number"
            required
            min={1}
            max={MAX_COLS}
            defaultValue={table.alignments.length}
            onFocus={(event) => event.currentTarget.select()}
            onInput={(event) => setCols(event.currentTarget.valueAsNumber)}
          />
        </Field>
      </div>
      <p class="tb-dialog-text tm-size-note" data-warning={removed > 0 || undefined} role="status">
        {removed > 0
          ? `表からはみ出す ${removed} セルの入力内容が削除されます。`
          : '左上のセルを基準に、下端の行と右端の列を増減します。'}
      </p>
      <div class="tb-dialog-actions">
        <Button onClick={onClose}>キャンセル</Button>
        <Button type="submit" variant={removed ? 'primary-danger' : 'primary'} disabled={!change}>
          {removed ? '削除して変更' : '変更する'}
        </Button>
      </div>
    </form>
  );
}
