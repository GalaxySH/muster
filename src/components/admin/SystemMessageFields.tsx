"use client";

/**
 * The three controls for a message shown at the top of /me: the text, its
 * colour, and a preview in the student design. The Semester page uses them for
 * the term's message and the Groups page for a group's.
 */
import { Notice as StudentNotice } from "@/components/student/ui";
import { Field } from "@/components/admin/ui";
import { submitOnCtrlEnter } from "@/components/form-keys";
import {
  SYSTEM_MESSAGE_MAX,
  SYSTEM_MESSAGE_TONES,
  type SystemMessageTone,
} from "@/lib/domain/system-message";

const TONE_LABELS: Record<SystemMessageTone, string> = {
  info: "Blue",
  success: "Green",
  warning: "Yellow",
  danger: "Red",
};

export function SystemMessageFields({
  idPrefix,
  label,
  help,
  text,
  tone,
  onText,
  onTone,
  autoFocus,
}: {
  /** Makes the field ids unique on a page that has more than one message. */
  idPrefix: string;
  label: string;
  help: string;
  text: string;
  tone: SystemMessageTone;
  onText: (text: string) => void;
  onTone: (tone: SystemMessageTone) => void;
  autoFocus?: boolean;
}) {
  return (
    <>
      <Field label={label} htmlFor={`${idPrefix}-message`} help={help}>
        <textarea
          id={`${idPrefix}-message`}
          className="ms-input--block"
          value={text}
          maxLength={SYSTEM_MESSAGE_MAX}
          rows={3}
          autoFocus={autoFocus}
          onKeyDown={submitOnCtrlEnter}
          onChange={(e) => onText(e.target.value)}
        />
      </Field>
      <div className="ms-su-narrow">
        <Field label="Message color" htmlFor={`${idPrefix}-message-tone`}>
          <select
            id={`${idPrefix}-message-tone`}
            value={tone}
            onChange={(e) => onTone(e.target.value as SystemMessageTone)}
          >
            {SYSTEM_MESSAGE_TONES.map((t) => (
              <option key={t} value={t}>
                {TONE_LABELS[t]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {text.trim() && (
        <div className="ms-field">
          <span className="ms-label">Preview</span>
          {/* The student design's own notice, as /me renders it. */}
          <div className="sf-scope ms-su-preview">
            <StudentNotice tone={tone} role="note">
              <p className="sf-prewrap">{text.trim()}</p>
            </StudentNotice>
          </div>
        </div>
      )}
    </>
  );
}
