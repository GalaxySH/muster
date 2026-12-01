"use client";

/**
 * What the response list's select mode can do to the picked students. Each
 * entry is one button on the selection bar.
 */
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useRenderedTermId } from "@/components/RenderedTerm";
import { Modal } from "@/components/Modal";
import type { ResponseRow } from "@/lib/admin/data";
import {
  loadScheduleEmailDialog,
  type ScheduleEmailDialogData,
} from "@/lib/admin/schedule-email-actions";
import type { BatchAction } from "./SelectionBar";
import { Button, Notice } from "./ui";

// Liquid and the sanitizer ride along with the dialog, so load it only when opened.
const SendScheduleEmailDialog = dynamic(
  () => import("@/components/admin/SendScheduleEmailDialog").then((m) => m.SendScheduleEmailDialog),
  { ssr: false },
);

export const RESPONSE_BATCH_ACTIONS: BatchAction<ResponseRow>[] = [
  {
    id: "schedule-email",
    label: "Send schedule email…",
    render: (rows, close) => <BatchScheduleEmail rows={rows} onClose={close} />,
  },
];

/** Loads each picked student's email (name, position, shifts), then opens the send dialog. */
function BatchScheduleEmail({ rows, onClose }: { rows: ResponseRow[]; onClose: () => void }) {
  const termId = useRenderedTermId();
  const [state, setState] = useState<{ data: ScheduleEmailDialogData } | { error: string } | null>(
    null,
  );

  useEffect(() => {
    let live = true;
    loadScheduleEmailDialog(
      rows.map((r) => r.email),
      termId,
    )
      .then((res) => live && setState(res.ok ? { data: res.data } : { error: res.error }))
      .catch(() => live && setState({ error: "Couldn't load the email. Try again." }));
    return () => {
      live = false;
    };
  }, [rows, termId]);

  if (state && "data" in state)
    return <SendScheduleEmailDialog {...state.data} onClose={onClose} />;
  return (
    <Modal label="Send schedule email" onClose={onClose} maxWidth="480px">
      <div className="ms-stack ms-dg-body">
        {state ? (
          <Notice tone="danger" role="alert">
            {state.error}
          </Notice>
        ) : (
          <p className="ms-muted">Loading…</p>
        )}
        <div className="ms-actions">
          <Button onClick={onClose}>Close</Button>
        </div>
      </div>
    </Modal>
  );
}
