"use client";

/**
 * The welcome screen's text (`/`), on the Semester page but the same for every
 * semester. A textarea written like the schedule email's text, a preview drawn
 * with the same renderer the student page uses, and Reset to default, which
 * removes the saved text after a confirmation so the built-in text applies.
 */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ActionMessage, Button, Disclosure, Field, Panel } from "@/components/admin/ui";
import { Modal } from "@/components/Modal";
import { resetWelcomeText, saveWelcomeText } from "@/lib/admin/welcome-actions";
import { DEFAULT_WELCOME_TEXT, welcomeTextToHtml } from "@/lib/domain/welcome-text";

export function WelcomeTextPanel({ text, isCustom }: { text: string; isCustom: boolean }) {
  const router = useRouter();
  const [draft, setDraft] = useState(text);
  const [saved, setSaved] = useState({ text, isCustom });
  const [pendingSave, startSave] = useTransition();
  const [pendingReset, startReset] = useTransition();
  const [confirmReset, setConfirmReset] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const dirty = draft !== saved.text;
  const html = useMemo(() => welcomeTextToHtml(draft), [draft]);

  function save() {
    setMsg(null);
    startSave(async () => {
      const res = await saveWelcomeText(draft);
      if (!res.ok || res.text == null) {
        setMsg({ ok: false, text: res.error ?? "Could not save." });
        return;
      }
      setDraft(res.text);
      setSaved({ text: res.text, isCustom: true });
      setMsg({
        ok: true,
        text: res.text === draft ? "Saved." : "Saved. Formatting we don't support was removed.",
      });
      router.refresh();
    });
  }

  function reset() {
    setMsg(null);
    startReset(async () => {
      const res = await resetWelcomeText();
      setConfirmReset(false);
      if (!res.ok) {
        setMsg({ ok: false, text: res.error ?? "Could not reset." });
        return;
      }
      setDraft(DEFAULT_WELCOME_TEXT);
      setSaved({ text: DEFAULT_WELCOME_TEXT, isCustom: false });
      setMsg({ ok: true, text: "The welcome text is back to the default." });
      router.refresh();
    });
  }

  return (
    <Panel id="welcome-text" title="Welcome screen">
      <div className="ms-stack">
        <p className="ms-muted">
          The first thing students see when they open Muster. It is the same for every semester.
        </p>

        <Field label="Welcome text" htmlFor="welcome-text-body">
          <textarea
            id="welcome-text-body"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={8}
            className="ms-input--block ms-input--mono"
          />
        </Field>
        <Disclosure title="Formatting you can use" panel={false}>
          <p>Blank lines separate paragraphs.</p>
          <ul>
            <li>
              <code>{"<b>bold</b>"}</code>, <code>{"<i>italics</i>"}</code> and{" "}
              <code>{"<u>underline</u>"}</code>
            </li>
            <li>
              <code>{'<a href="https://wisc.edu">a link</a>'}</code>
            </li>
            <li>
              <code>{"<ul><li>One</li><li>Two</li></ul>"}</code> for a list, or{" "}
              <code>{"<ol>"}</code> for a numbered one. Put a blank line before and after it.
            </li>
          </ul>
        </Disclosure>

        <div className="ms-field">
          <span className="ms-label">Preview</span>
          {/* `sf-scope` brings the student tokens, so this matches the student page. */}
          <div className="sf-scope ms-su-welcome-preview">
            <p className="ms-su-welcome-title">Welcome to Muster</p>
            {/* Sanitized by welcomeTextToHtml, the same as on the student page. */}
            <div className="sf-muted" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        </div>
      </div>

      <div className="ms-actions">
        <Button
          variant="primary"
          onClick={save}
          pending={pendingSave}
          pendingLabel="Saving…"
          disabled={!dirty}
        >
          Save
        </Button>
        <Button
          onClick={() => setConfirmReset(true)}
          disabled={!saved.isCustom && draft === DEFAULT_WELCOME_TEXT}
        >
          Reset to default
        </Button>
      </div>
      {msg && (
        <ActionMessage ok={msg.ok} as="p">
          {msg.text}
        </ActionMessage>
      )}
      {confirmReset && (
        <Modal label="Reset to default" onClose={() => setConfirmReset(false)} maxWidth="440px">
          <p className="ms-strong">Reset the welcome text to the default?</p>
          <p>Students will see the default text again, and your changes are lost.</p>
          <div className="ms-actions ms-actions--end">
            <Button onClick={() => setConfirmReset(false)}>Cancel</Button>
            <Button
              variant="danger-fill"
              onClick={reset}
              pending={pendingReset}
              pendingLabel="Resetting…"
            >
              Reset
            </Button>
          </div>
        </Modal>
      )}
    </Panel>
  );
}
