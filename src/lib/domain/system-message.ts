/**
 * Pure rules for a message shown at the top of /me. A term has one for
 * everybody and a group has one for its members; both follow these. No I/O.
 */

/** The card colours a message can take: blue, green, yellow, red. */
export const SYSTEM_MESSAGE_TONES = ["info", "success", "warning", "danger"] as const;
export type SystemMessageTone = (typeof SYSTEM_MESSAGE_TONES)[number];

/** The column's width. */
export const SYSTEM_MESSAGE_MAX = 1000;

/** A stored tone, or blue when the value is not one of the four. */
export const systemMessageTone = (value: string): SystemMessageTone =>
  (SYSTEM_MESSAGE_TONES as readonly string[]).includes(value)
    ? (value as SystemMessageTone)
    : "info";

/**
 * Check a trimmed message and its colour. Returns the error to show, or null.
 * `what` names the message in the error ("system message", "group message").
 * Empty text is fine: it means no message.
 */
export function validateSystemMessage(text: string, tone: string, what: string): string | null {
  if (text.length > SYSTEM_MESSAGE_MAX) {
    return `Keep the ${what} under ${SYSTEM_MESSAGE_MAX} characters.`;
  }
  if (!(SYSTEM_MESSAGE_TONES as readonly string[]).includes(tone)) {
    return `Pick a color for the ${what}.`;
  }
  return null;
}
