"use client";

/**
 * The link in a group's row that opens its message in a dialog: the text, its
 * colour and a preview, the same controls the Semester page has for the term's
 * system message. The group's members see it at the top of /me, under the
 * term's.
 */
import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { setGroupMessage } from "@/lib/groups/actions";
import { Modal } from "@/components/Modal";
import { ActionMessage, Button } from "@/components/admin/ui";
import { SystemMessageFields } from "@/components/admin/SystemMessageFields";
import type { SystemMessageTone } from "@/lib/domain/system-message";

export function GroupMessageButton({
  groupId,
  groupName,
  message,
  tone,
}: {
  groupId: string;
  groupName: string;
  message: string;
  tone: SystemMessageTone;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(message);
  const [color, setColor] = useState(tone);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // Every opening starts from what is saved, with no error left from last time.
  function show() {
    setText(message);
    setColor(tone);
    setError(null);
    setOpen(true);
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await setGroupMessage(groupId, text, color);
      if (!res.ok) {
        setError(res.error ?? "Something went wrong.");
        return;
      }
      setOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={show}
        className="ms-linkbtn ms-small"
        aria-label={`${message ? "edit" : "add"} message for ${groupName}`}
      >
        {message ? "edit message" : "add message"}
      </button>
      {open && (
        <Modal label={`Message for ${groupName}`} onClose={() => setOpen(false)} maxWidth="480px">
          <form onSubmit={submit} className="ms-stack ms-dg-body">
            <SystemMessageFields
              idPrefix={`group-${groupId}`}
              label="Message"
              help="Students in this group see this on their home page. Leave it empty to show no message."
              text={text}
              tone={color}
              onText={setText}
              onTone={setColor}
              autoFocus
            />
            {error && (
              <ActionMessage ok={false} as="p">
                {error}
              </ActionMessage>
            )}
            <div className="ms-actions">
              <Button
                type="submit"
                variant="primary"
                size="md"
                pending={pending}
                pendingLabel="Saving…"
              >
                Save
              </Button>
              <Button size="md" disabled={pending} onClick={() => setOpen(false)}>
                Cancel
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
