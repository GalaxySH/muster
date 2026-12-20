import { describe, expect, it } from "vitest";
import {
  DEFAULT_WELCOME_TEXT,
  sanitizeWelcomeText,
  validateWelcomeText,
  welcomeTextToHtml,
} from "./welcome-text";

describe("welcomeTextToHtml", () => {
  it("turns blank lines into paragraphs and single newlines into breaks", () => {
    expect(welcomeTextToHtml("One\ntwo\n\n\n\nThree")).toBe("<p>One<br />two</p><p>Three</p>");
  });

  it("renders the default text as one paragraph", () => {
    expect(welcomeTextToHtml(DEFAULT_WELCOME_TEXT)).toBe(`<p>${DEFAULT_WELCOME_TEXT}</p>`);
  });

  it("keeps bold, italic, underline and their other spellings", () => {
    expect(welcomeTextToHtml("<b>a</b> <strong>b</strong> <i>c</i> <em>d</em> <u>e</u>")).toBe(
      "<p><b>a</b> <strong>b</strong> <i>c</i> <em>d</em> <u>e</u></p>",
    );
  });

  it("keeps a list on its own without wrapping it in a paragraph", () => {
    const text = "Before\n\n<ul>\n<li>One</li>\n<li>Two</li>\n</ul>\n\nAfter";
    expect(welcomeTextToHtml(text)).toBe(
      "<p>Before</p><ul>\n<li>One</li>\n<li>Two</li>\n</ul><p>After</p>",
    );
  });

  it("keeps an ordered list and paragraphs written as tags", () => {
    expect(welcomeTextToHtml("<p>Hi</p>\n\n<ol><li>A</li></ol>")).toBe(
      "<p>Hi</p><ol><li>A</li></ol>",
    );
  });

  it("keeps http, https, mailto and relative links", () => {
    const text =
      '<a href="https://wisc.edu">a</a> <a href="http://x.org">b</a> <a href="mailto:x@wisc.edu">c</a> <a href="/me">d</a>';
    expect(welcomeTextToHtml(text)).toBe(
      '<p><a href="https://wisc.edu">a</a> <a href="http://x.org">b</a> <a href="mailto:x@wisc.edu">c</a> <a href="/me">d</a></p>',
    );
  });

  it("drops javascript: and data: links to their text, however they are spelled", () => {
    for (const href of [
      "javascript:alert(1)",
      "JaVaScRiPt:alert(1)",
      "java&#115;cript:alert(1)",
      " javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "//evil.example/x",
    ]) {
      expect(welcomeTextToHtml(`Go <a href="${href}">x</a>.`)).toBe("<p>Go x.</p>");
    }
  });

  it("strips scripts and styles along with their contents", () => {
    expect(welcomeTextToHtml("Hi<script>alert(1)</script><style>p{color:red}</style>")).toBe(
      "<p>Hi</p>",
    );
  });

  it("strips event handlers, styles and classes from allowed tags", () => {
    expect(
      welcomeTextToHtml(
        '<b onclick="alert(1)" style="color:red" class="x">a</b><a href="/me" onmouseover="x" target="_blank">b</a>',
      ),
    ).toBe('<p><b>a</b><a href="/me">b</a></p>');
  });

  it("drops tags outside the allowlist but keeps their text", () => {
    expect(
      welcomeTextToHtml(
        '<img src="x" onerror="alert(1)"><span>Big</span><iframe src="/"></iframe><font>ok</font>',
      ),
    ).toBe("<p>Bigok</p>");
    // A heading closes the paragraph, as a browser would, and is dropped too.
    expect(welcomeTextToHtml("<h1>Big</h1>")).toBe("Big");
  });

  it("drops a paragraph left with nothing in it", () => {
    expect(welcomeTextToHtml("<script>x</script>\n\nText")).toBe("<p>Text</p>");
  });

  it("escapes stray angle brackets as text", () => {
    expect(welcomeTextToHtml("a < b > c")).toBe("<p>a &lt; b &gt; c</p>");
  });
});

describe("sanitizeWelcomeText", () => {
  it("strips what the renderer would strip and keeps the line breaks", () => {
    expect(sanitizeWelcomeText('Hi <b onclick="x">there</b>\n\n<script>alert(1)</script>Bye')).toBe(
      "Hi <b>there</b>\n\nBye",
    );
  });

  it("leaves a plain ampersand as typed", () => {
    expect(sanitizeWelcomeText("Q&A and R&amp;D")).toBe("Q&A and R&D");
    expect(sanitizeWelcomeText("&amp;copy; stays literal")).toBe("&amp;copy; stays literal");
  });

  it("is stable when run again", () => {
    const once = sanitizeWelcomeText(
      'Q&A <a href="javascript:x">l</a> a < b\n\n<ul><li>x</li></ul>',
    );
    expect(sanitizeWelcomeText(once)).toBe(once);
  });

  it("never brings back a tag that was written as text", () => {
    const out = sanitizeWelcomeText("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(out).not.toMatch(/<script/i);
    expect(welcomeTextToHtml(out)).toBe("<p>&lt;script&gt;alert(1)&lt;/script&gt;</p>");
  });

  it("trims surrounding whitespace and normalizes line endings", () => {
    expect(sanitizeWelcomeText("  \r\nOne\r\n\r\nTwo  \n")).toBe("One\n\nTwo");
  });
});

describe("validateWelcomeText", () => {
  it("accepts the default", () => {
    expect(validateWelcomeText(DEFAULT_WELCOME_TEXT)).toBeNull();
  });

  it("refuses text with nothing to show", () => {
    expect(validateWelcomeText("   ")).toMatch(/Add/);
    expect(validateWelcomeText("<script>x</script>")).toMatch(/Add/);
  });

  it("refuses very long text", () => {
    expect(validateWelcomeText("a".repeat(10_001))).toMatch(/too long/);
  });
});
