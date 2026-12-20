"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useRenderedTermId } from "@/components/RenderedTerm";
import { setDefaultAutoAssign, runDefaultAssignmentSweep } from "@/lib/groups/actions";
import { ActionMessage, Button, CheckRow, Notice, SettingRow } from "@/components/admin/ui";

/**
 * The default-assignment toggle + the batch sweep button (PLAN §13). The toggle only
 * governs whether ungrouped students are swept into the default group; the sweep
 * runs on the button and skips anyone already grouped or already auto-assigned. With it
 * on, a roster import into the current term also places its new people
 * (`placeNewMembers`). That only happens in the current term, so the toggle is
 * locked while another term is selected; the button still sweeps the selected term.
 */
export function DefaultAssignmentPanel({
  initialEnabled,
  isCurrentTerm,
}: {
  initialEnabled: boolean;
  isCurrentTerm: boolean;
}) {
  const router = useRouter();
  const termId = useRenderedTermId();
  const [enabled, setEnabled] = useState(initialEnabled);
  const [pending, startTransition] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  function toggle(next: boolean) {
    setEnabled(next);
    setMsg(null);
    startTransition(async () => {
      const res = await setDefaultAutoAssign(next, termId);
      if (!res.ok) {
        setEnabled(!next);
        setMsg({ ok: false, text: res.error ?? "Failed." });
      } else {
        router.refresh();
      }
    });
  }

  function assignNow() {
    setMsg(null);
    startTransition(async () => {
      const res = await runDefaultAssignmentSweep(termId);
      if (!res.ok) {
        setMsg({ ok: false, text: res.error ?? "Failed." });
      } else if (!res.enabled) {
        setMsg({ ok: true, text: "Default assignment is off. Nobody was assigned." });
      } else {
        setMsg({
          ok: true,
          text: `Assigned ${res.swept} ungrouped student${res.swept === 1 ? "" : "s"} to the default group.`,
        });
      }
      router.refresh();
    });
  }

  return (
    <SettingRow
      name="Default assignment"
      help={
        <>
          When on, new students from a roster import join the default group right away.{" "}
          <strong>Assign ungrouped students now</strong> puts everyone without a group in it.
          Turning off does not unassign.
        </>
      }
    >
      <div className="ms-su-setting-control">
        {!isCurrentTerm && (
          <Notice tone="warning">Auto-assign only works in the current semester.</Notice>
        )}
        <CheckRow label="Auto-assign ungrouped students to the default group">
          <input
            type="checkbox"
            checked={enabled}
            disabled={pending || !isCurrentTerm}
            onChange={(e) => toggle(e.target.checked)}
          />
        </CheckRow>
        <Button onClick={assignNow} pending={pending} disabled={!enabled}>
          Assign ungrouped students now
        </Button>
        {msg && <ActionMessage ok={msg.ok}>{msg.text}</ActionMessage>}
      </div>
    </SettingRow>
  );
}
