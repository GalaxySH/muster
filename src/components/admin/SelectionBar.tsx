"use client";

import { useState } from "react";
import { Button } from "./ui";

/**
 * One thing a list can do to the rows picked in its select mode. Adding an
 * action is adding one of these to the list's array.
 */
export interface BatchAction<Row> {
  id: string;
  /** The button's text. */
  label: string;
  /**
   * What opens when it's chosen, usually a dialog. It gets the rows picked at
   * that moment, so a refresh behind it doesn't change who it acts on, and
   * calls `close` when it's finished.
   */
  render: (rows: Row[], close: () => void) => React.ReactNode;
}

/**
 * The bar a list shows in select mode, above its table: how many are picked,
 * the batch actions, and the way out. An action opens on a snapshot of the
 * picked rows.
 */
export function SelectionBar<Row>({
  rows,
  actions,
  onClear,
  onDone,
}: {
  rows: Row[];
  actions: BatchAction<Row>[];
  onClear: () => void;
  onDone: () => void;
}) {
  const [open, setOpen] = useState<{ action: BatchAction<Row>; rows: Row[] } | null>(null);

  return (
    <div className="ms-selbar" role="group" aria-label="Selected rows">
      <span role="status" className="ms-selbar-count">
        {rows.length} selected
      </span>
      {actions.map((a) => (
        <Button
          key={a.id}
          variant="primary"
          disabled={rows.length === 0}
          onClick={() => setOpen({ action: a, rows })}
        >
          {a.label}
        </Button>
      ))}
      <div className="ms-toolbar-end">
        {rows.length > 0 && (
          <Button variant="quiet" onClick={onClear}>
            Clear
          </Button>
        )}
        <Button onClick={onDone}>Done</Button>
      </div>
      {open?.action.render(open.rows, () => setOpen(null))}
    </div>
  );
}
