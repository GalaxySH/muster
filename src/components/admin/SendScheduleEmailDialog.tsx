"use client";

/**
 * The confirmation dialog for the "your schedule is posted" email, opened from
 * the Mark scheduled menu on the per-student page for one student, and from
 * the response list's select mode for several. The scheduler fills in the
 * start date (default: next Sunday) and, for one student, a first-shift time
 * if it's tomorrow, checks the Preview tab (each student's current-run shifts
 * included; with several, a picker shows any one of them), and sends. The Edit
 * tab holds a copy of the saved template for this send, for one-off paragraphs
 * like a cross-over shift; the saved template stays as it is. Nothing is sent
 * without the Send click here.
 *
 * Several students go out a few per call, so a big selection never holds one
 * request open for minutes, and the button counts them off as they go. While
 * that runs the dialog can't be dismissed; Stop ends it after the current part
 * and shows what went out. Students who already got the email are left out
 * unless the scheduler ticks them back in, and the cc starts unticked, since
 * the team would get one copy per student.
 *
 * Loaded on demand (MarkScheduledButton, the response list's batch action), so
 * Liquid and the sanitizer only download when the dialog opens.
 */
import { useId, useMemo, useRef, useState, useTransition } from "react";
import { useRenderedTermId } from "@/components/RenderedTerm";
import { useRouter } from "next/navigation";
import { Modal } from "@/components/Modal";
import { ActionMessage, Button, CheckRow, Field, Notice } from "@/components/admin/ui";
import {
  sendScheduleEmails,
  type ScheduleEmailDialogData,
  type ScheduleEmailOutcome,
} from "@/lib/admin/schedule-email-actions";
import { chicagoToday } from "@/lib/domain/time";
import {
  buildScheduleEmailVars,
  nextSunday,
  renderScheduleEmail,
  suggestFirstShiftTime,
  validateScheduleEmailInput,
  validateScheduleTemplate,
  type ScheduleEmailInput,
} from "@/lib/email/schedule-email";

type Tab = "preview" | "edit";

/** How many students one send call takes; the server allows a few more. */
const PER_CALL = 10;

/**
 * An outcome as the summary shows it: the server's, or `unknown` for a part
 * whose call failed on the way, so nobody can say whether it went out.
 */
type Outcome = ScheduleEmailOutcome | { email: string; name: string; status: "unknown" };

const fmtSent = (d: Date) =>
  new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
const emailsLabel = (n: number) => (n === 1 ? "1 email" : `${n} emails`);

export function SendScheduleEmailDialog({
  onClose,
  ...p
}: ScheduleEmailDialogData & { onClose: () => void }) {
  const router = useRouter();
  const termId = useRenderedTermId();
  const firstShiftId = useId();
  const [today] = useState(() => chicagoToday(new Date()));
  // Minted once per opening, so a double click is one send (see the action).
  const [requestId] = useState(() => crypto.randomUUID());
  const [fields, setFields] = useState<ScheduleEmailInput>(() => ({
    startDate: nextSunday(today),
    firstShiftTime: "",
  }));
  const [draft, setDraft] = useState(p.template);
  const [tab, setTab] = useState<Tab>("preview");
  const many = p.recipients.length > 1;
  const [includeCc, setIncludeCc] = useState(Boolean(p.cc) && !many);
  const [resend, setResend] = useState(false);
  const [shownIndex, setShownIndex] = useState(0);
  const [pending, startTransition] = useTransition();
  const stopRef = useRef(false);
  const [stopping, setStopping] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<Outcome[] | null>(null);

  // With several, whoever already got it waits unless ticked back in.
  const already = many ? p.recipients.filter((r) => r.sentAt) : [];
  const sending = many && !resend ? p.recipients.filter((r) => !r.sentAt) : p.recipients;
  const shown = sending[shownIndex] ?? sending[0];
  // The first shift differs per student, so it is only asked for one at a time.
  const suggestion = !many && shown ? suggestFirstShiftTime(today, shown.shifts) : null;
  const set = <K extends keyof ScheduleEmailInput>(k: K, v: ScheduleEmailInput[K]) =>
    setFields((f) => ({ ...f, [k]: v }));
  const edited = draft.subject !== p.template.subject || draft.body !== p.template.body;
  const inputError = validateScheduleEmailInput(fields);
  const templateError = useMemo(() => validateScheduleTemplate(draft), [draft]);

  const preview = useMemo(() => {
    if (!fields.startDate || !shown) return null;
    try {
      const vars = buildScheduleEmailVars(
        { displayName: shown.displayName, position: shown.positionName },
        fields,
        p.termName,
      );
      return { ok: true as const, email: renderScheduleEmail(draft, vars, shown.shifts) };
    } catch (e) {
      return { ok: false as const, error: e instanceof Error ? e.message : String(e) };
    }
  }, [fields, draft, shown, p.termName]);

  function send() {
    setError(null);
    setProgress(0);
    stopRef.current = false;
    setStopping(false);
    const list = sending;
    const notSent = (from: number, reason: string): Outcome[] =>
      list
        .slice(from)
        .map((r) => ({ email: r.studentEmail, name: r.displayName, status: "failed", reason }));
    startTransition(async () => {
      const done: Outcome[] = [];
      for (let i = 0; i < list.length; i += PER_CALL) {
        if (stopRef.current) {
          done.push(...notSent(i, "Stopped before sending."));
          break;
        }
        const part = list.slice(i, i + PER_CALL);
        let res;
        try {
          res = await sendScheduleEmails(
            part.map((r) => r.studentEmail),
            { ...fields, subject: draft.subject, body: draft.body, includeCc, requestId },
            termId,
          );
        } catch {
          // The call broke on the way (network, timeout, restart): this part
          // may or may not have gone out, so stop and say so.
          if (!many) {
            setError("Couldn't tell if it went out. Check before sending again.");
            return;
          }
          done.push(
            ...part.map(
              (r): Outcome => ({ email: r.studentEmail, name: r.displayName, status: "unknown" }),
            ),
            ...notSent(i + PER_CALL, "Not sent."),
          );
          break;
        }
        if (!res.ok) {
          // Nothing went out yet: stay on the form with the reason.
          if (done.length === 0) {
            setError(res.error ?? "Could not send.");
            return;
          }
          done.push(...notSent(i, res.error ?? "Could not send."));
          break;
        }
        done.push(...(res.results ?? []));
        setProgress(done.length);
      }
      // One student whose email didn't go out stays on the form, to fix and retry.
      const only = done.length === 1 ? done[0] : undefined;
      if (!many && only && (only.status === "failed" || only.status === "skipped")) {
        setError(only.reason);
        return;
      }
      setResults(done);
      router.refresh();
    });
  }

  if (results) {
    return (
      <Modal label="Schedule email" onClose={onClose} maxWidth="480px">
        <div className="ms-stack ms-dg-body">
          <SendSummary results={[...(p.skipped ?? []).map(skippedOutcome), ...results]} />
          <div className="ms-actions">
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  const shownError = error ?? (fields.startDate ? inputError : null) ?? templateError;
  const count = sending.length;

  return (
    // Nothing closes it mid-send, so the summary can't be lost (Stop ends a send).
    <Modal label="Send schedule email" onClose={pending ? () => {} : onClose} maxWidth="680px">
      <div className="ms-stack ms-dg-body">
        {!p.emailEnabled && (
          <Notice tone="danger">
            Email sending is turned off. Turn it on in Email settings to send this.
          </Notice>
        )}
        {p.skipped && p.skipped.length > 0 && (
          <Notice tone="warning" title={`${p.skipped.length} won't get this email`}>
            <ul className="ms-dg-skiplist">
              {p.skipped.map((s) => (
                <li key={s.email}>
                  {s.name}: {s.reason}
                </li>
              ))}
            </ul>
          </Notice>
        )}
        {already.length > 0 && (
          <Notice title={`${people(already.length)} already got this email`}>
            <ul className="ms-dg-skiplist">
              {already.map((r) => (
                <li key={r.studentEmail}>
                  {r.displayName}: sent {fmtSent(r.sentAt!)}
                </li>
              ))}
            </ul>
            <CheckRow label="Send to them again">
              <input
                type="checkbox"
                checked={resend}
                onChange={(e) => {
                  setResend(e.target.checked);
                  setShownIndex(0);
                }}
              />
            </CheckRow>
          </Notice>
        )}
        {!many && shown?.sentAt && (
          <p className="ms-muted">Already sent on {fmtSent(shown.sentAt)}.</p>
        )}

        <div className="ms-fields">
          <Field label="Start date">
            <input
              type="date"
              value={fields.startDate}
              onChange={(e) => set("startDate", e.target.value)}
            />
          </Field>

          {!many && (
            <Field label="First shift time (only if it's tomorrow)" htmlFor={firstShiftId}>
              <div className="ms-dg-inputrow">
                <input
                  id={firstShiftId}
                  aria-label="First shift time"
                  placeholder="e.g. 7:00 AM"
                  value={fields.firstShiftTime}
                  onChange={(e) => set("firstShiftTime", e.target.value)}
                />
                {suggestion && fields.firstShiftTime !== suggestion && (
                  <button
                    type="button"
                    onClick={() => set("firstShiftTime", suggestion)}
                    className="ms-linkbtn"
                  >
                    Use {suggestion} from the current schedule
                  </button>
                )}
              </div>
            </Field>
          )}
        </div>

        <div>
          <div role="tablist" aria-label="Email" className="ms-seg">
            <TabButton id="preview" tab={tab} onSelect={setTab}>
              Preview
            </TabButton>
            <TabButton id="edit" tab={tab} onSelect={setTab}>
              {edited ? "Edit (changed)" : "Edit"}
            </TabButton>
          </div>

          {tab === "preview" ? (
            <div role="tabpanel" aria-label="Preview" className="ms-dg-tabpanel">
              <div className="ms-dg-meta">
                <div>From: {p.from}</div>
                {many ? (
                  <>
                    <div>To: {people(count)}, one email each</div>
                    <label>
                      Showing the email for{" "}
                      <select
                        value={shownIndex}
                        onChange={(e) => setShownIndex(Number(e.target.value))}
                      >
                        {sending.map((r, i) => (
                          <option key={r.studentEmail} value={i}>
                            {r.displayName} ({r.studentEmail})
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <div>To: {shown?.studentEmail}</div>
                )}
                {includeCc && p.cc && <div>Cc: {p.cc}</div>}
                {p.cc && <div>Replies go to: {p.cc}</div>}
              </div>
              {!shown ? (
                <p className="ms-dg-previewnote ms-muted">No one here can get this email.</p>
              ) : !preview ? (
                <p className="ms-dg-previewnote ms-muted">Pick a start date to see the email.</p>
              ) : preview.ok ? (
                <>
                  <div className="ms-dg-subject">{preview.email.subject}</div>
                  {/* Sanitized by renderScheduleEmail; the schedule table is app-built. */}
                  <div
                    className="ms-dg-emailbody"
                    dangerouslySetInnerHTML={{ __html: preview.email.html }}
                  />
                </>
              ) : (
                <p className="ms-dg-previewnote ms-danger-text">
                  The template has a problem: {preview.error}
                </p>
              )}
            </div>
          ) : (
            <div role="tabpanel" aria-label="Edit" className="ms-dg-tabpanel ms-stack">
              <Field label="Subject">
                <input
                  value={draft.subject}
                  onChange={(e) => setDraft((d) => ({ ...d, subject: e.target.value }))}
                  className="ms-input--block"
                />
              </Field>
              <Field label="Email text">
                <textarea
                  value={draft.body}
                  onChange={(e) => setDraft((d) => ({ ...d, body: e.target.value }))}
                  rows={14}
                  className="ms-input--block ms-input--mono"
                />
              </Field>
              <div className="ms-row ms-row--between ms-muted">
                <span>Changes here only apply to this send.</span>
                {edited && (
                  <button type="button" onClick={() => setDraft(p.template)} className="ms-linkbtn">
                    Undo my changes
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {p.cc && (
          <CheckRow label={<>Also send to {p.cc}</>}>
            <input
              type="checkbox"
              checked={includeCc}
              onChange={(e) => setIncludeCc(e.target.checked)}
            />
          </CheckRow>
        )}
        {p.marksScheduled && <p className="ms-muted">Sending also marks them scheduled.</p>}

        {shownError && (
          <ActionMessage ok={false} as="p">
            {shownError}
          </ActionMessage>
        )}

        <div className="ms-actions">
          <Button
            variant="primary"
            onClick={send}
            pending={pending}
            pendingLabel={
              stopping ? "Stopping…" : many ? `Sending ${progress} of ${count}…` : "Sending…"
            }
            disabled={
              count === 0 ||
              !p.emailEnabled ||
              inputError !== null ||
              templateError !== null ||
              !preview?.ok
            }
          >
            {many ? `Send ${emailsLabel(count)}` : "Send email"}
          </Button>
          {pending && many ? (
            <Button
              disabled={stopping}
              onClick={() => {
                stopRef.current = true;
                setStopping(true);
              }}
            >
              Stop
            </Button>
          ) : (
            <Button onClick={onClose} disabled={pending}>
              Cancel
            </Button>
          )}
        </div>
      </div>
    </Modal>
  );
}

const skippedOutcome = (s: { email: string; name: string; reason: string }): Outcome => ({
  ...s,
  status: "skipped",
});

/**
 * What came of the send. For one student, the line the server wrote; for
 * several, the counts and everyone who didn't get it, with the reason.
 */
function SendSummary({ results }: { results: Outcome[] }) {
  const sent = results.filter((r) => r.status === "sent");
  const unknown = results.filter((r) => r.status === "unknown");
  const logged = results.filter((r) => r.status === "logged").length;
  const missed = results.filter((r) => r.status === "failed" || r.status === "skipped");
  const only = results.length === 1 ? results[0] : undefined;

  if (only?.status === "sent") {
    return (
      <Notice tone="success" role="status">
        {only.message}
      </Notice>
    );
  }
  return (
    <>
      {sent.length > 0 && (
        <Notice tone="success" role="status">
          Sent {emailsLabel(sent.length)}.
          {sent
            .filter((r) => r.message.includes("couldn't be saved"))
            .map((r) => (
              <div key={r.email}>
                {r.name}: {r.message}
              </div>
            ))}
        </Notice>
      )}
      {logged > 0 && (
        <Notice role="status">
          No email service is set up here, so {logged === 1 ? "the email" : `${logged} emails`} went
          to the server log. {logged === 1 ? "It wasn't" : "They weren't"} marked as sent.
        </Notice>
      )}
      {unknown.length > 0 && (
        <Notice tone="warning" title="These may not have gone out">
          <ul className="ms-dg-skiplist">
            {unknown.map((r) => (
              <li key={r.email}>{r.name}</li>
            ))}
          </ul>
          Check before sending to them again.
        </Notice>
      )}
      {missed.length > 0 && (
        <Notice tone="danger" title={`${missed.length} not sent`}>
          <ul className="ms-dg-skiplist">
            {missed.map((r) => (
              <li key={r.email}>
                {r.name}: {"reason" in r ? r.reason : ""}
              </li>
            ))}
          </ul>
        </Notice>
      )}
    </>
  );
}

function TabButton({
  id,
  tab,
  onSelect,
  children,
}: {
  id: Tab;
  tab: Tab;
  onSelect: (t: Tab) => void;
  children: React.ReactNode;
}) {
  return (
    <button type="button" role="tab" aria-selected={id === tab} onClick={() => onSelect(id)}>
      {children}
    </button>
  );
}
