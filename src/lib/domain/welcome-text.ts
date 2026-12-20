/**
 * The text on the welcome screen (`/`), admin-edited on the Semester page and the
 * same for every semester. Written like the schedule email's text: blank lines
 * split paragraphs, single newlines break lines, and a few tags format it.
 *
 * Every student sees this HTML, so it goes through sanitize-html with an
 * allowlist twice: on save (`sanitizeWelcomeText`, so the stored value is already
 * clean) and on render (`welcomeTextToHtml`, so a value written some other way is
 * still safe). Scripts and styles are dropped with their contents, every
 * attribute but a link's `href` is dropped, and a link keeps only an http, https,
 * mailto or relative address. Pure; the admin preview and the student page
 * render with the same code.
 */
import sanitizeHtml from "sanitize-html";

/** What the welcome screen says until an admin edits it. */
export const DEFAULT_WELCOME_TEXT =
  "This is GDEC's scheduling application for the semester. You can use this site to manage your scheduling preferences and submit travel excusal requests.";

export const WELCOME_TEXT_MAX_LENGTH = 10_000;

/** The tags the text may use, for the settings page's formatting key. */
export const WELCOME_TEXT_TAGS = [
  "p",
  "br",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "a",
  "ul",
  "ol",
  "li",
] as const;

const ALLOW: sanitizeHtml.IOptions = {
  allowedTags: [...WELCOME_TEXT_TAGS],
  allowedAttributes: { a: ["href"] },
  allowedSchemes: ["http", "https", "mailto"],
  allowedSchemesAppliedToAttributes: ["href"],
  allowProtocolRelative: false,
};

/**
 * sanitize-html with the allowlist, then a link that lost its address (a
 * `javascript:` one, say) unwrapped to its text, so it doesn't look like a link
 * that goes nowhere. The output is the sanitizer's own, so a bare `<a>` is
 * spelled exactly that way.
 */
function clean(html: string): string {
  return sanitizeHtml(html, ALLOW).replace(/<a>([\s\S]*?)<\/a>/g, "$1");
}

/** Normalize line endings, trim line ends, and collapse runs of blank lines. */
function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A block that is already block markup, so it is not wrapped in a paragraph. */
const BLOCK_TAG = /^<\/?(p|ul|ol|li)[\s>]/i;

/** The text as the HTML the welcome screen shows. */
export function welcomeTextToHtml(text: string): string {
  const html = tidy(text)
    .split("\n\n")
    .map((block) => (BLOCK_TAG.test(block) ? block : `<p>${block.replace(/\n/g, "<br>")}</p>`))
    .join("");
  // A paragraph whose only content was stripped would leave an empty gap.
  return clean(html).replace(/<p>(\s|<br \/>)*<\/p>/g, "");
}

/**
 * The text with everything the renderer would drop already removed, keeping the
 * admin's line breaks. sanitize-html writes a typed "&" as "&amp;"; that is put
 * back unless it starts an entity name, so the editor shows what was typed and a
 * second save changes nothing. Nothing else is decoded, so "&lt;" never turns
 * back into a tag.
 */
export function sanitizeWelcomeText(text: string): string {
  return tidy(clean(tidy(text)).replace(/&amp;(?![a-z0-9#]{1,32};)/gi, "&"));
}

/** Check the text before saving. Returns the error to show, or null. */
export function validateWelcomeText(text: string): string | null {
  if (text.length > WELCOME_TEXT_MAX_LENGTH) return "The welcome text is too long.";
  if (!sanitizeHtml(welcomeTextToHtml(text), { allowedTags: [] }).trim()) {
    return "Add the welcome text.";
  }
  return null;
}
