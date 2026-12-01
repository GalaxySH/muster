"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { useRenderedTermId } from "@/components/RenderedTerm";
import { setChangeRequestsEnabled, setChangeRequestsOffCardShown } from "@/lib/admin/actions";
import { Button, CheckRow, Pill, SettingRow } from "./ui";

/**
 * Whether the student-facing change-request form is offered (roadmap 3.1).
 * Off hides the card on /me and swaps the /intro copy to point at email
 * instead; the /change-requests route and this admin queue stay reachable
 * either way, so nothing already submitted is affected.
 *
 * While the form is off, a second option decides whether /me keeps its
 * Schedule changes card (which then says to email instead) or drops it.
 */
export function ChangeRequestsEnabledToggle({
  enabled,
  offCardShown,
}: {
  enabled: boolean;
  offCardShown: boolean;
}) {
  const termId = useRenderedTermId();
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    startTransition(async () => {
      const res = await action();
      if (res.ok) router.refresh();
      else alert(res.error ?? "Could not update.");
    });
  }

  return (
    <>
      <SettingRow
        name="Change request form"
        help={
          enabled
            ? "Students see a change-request card on their profile page and are pointed to the form from the intro step."
            : "Students are told to email us instead. This queue and the form itself stay reachable by direct link."
        }
      >
        <Pill tone={enabled ? "success" : undefined}>{enabled ? "On" : "Off"}</Pill>
        <Button
          onClick={() => run(() => setChangeRequestsEnabled(!enabled, termId))}
          variant={enabled ? "secondary" : "primary"}
          pending={pending}
          pendingLabel="Saving…"
        >
          {enabled ? "Turn off the form" : "Turn on the form"}
        </Button>
      </SettingRow>
      {!enabled && (
        <SettingRow
          name="Email note on student home"
          help="The Schedule changes card that tells students to email you."
        >
          <CheckRow label="Show it">
            <input
              type="checkbox"
              checked={offCardShown}
              disabled={pending}
              onChange={(e) => run(() => setChangeRequestsOffCardShown(e.target.checked, termId))}
            />
          </CheckRow>
        </SettingRow>
      )}
    </>
  );
}
