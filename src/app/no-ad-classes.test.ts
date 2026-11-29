/**
 * Ad blockers hide elements by class and id names that look like ads. Their
 * generic rules (EasyList, which uBlock Origin and most others use) hide
 * `.ad-main`, `.ad-body`, `.ad-panel` and many more on every site, so in 1.67,
 * when the admin console's prefix was `ad-`, every admin page was blank for an
 * admin with a blocker on. The console's prefix is `ms-` since 1.68. This keeps
 * `ad`-looking names out of every stylesheet and component.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(css|tsx)$/.test(p) && !p.endsWith(".test.tsx") ? [p] : [];
  });
}

/** `ad`, `ads`, `advert...` as a whole name or a name's first segment. */
const AD_NAME = /^(ad|ads|advert\w*|sponsor\w*)([-_]|$)/i;

describe("no ad-blocker bait in class or id names", () => {
  const offenders: string[] = [];
  for (const file of files(SRC)) {
    const text = readFileSync(file, "utf8");
    const names = file.endsWith(".css")
      ? [...text.matchAll(/[.#]([a-zA-Z][\w-]*)/g)].map((m) => m[1]!)
      : [...text.matchAll(/(?:className|id)=\{?["'`]([^"'`]+)["'`]/g)].flatMap((m) =>
          m[1]!.split(/\s+/),
        );
    for (const n of names) if (AD_NAME.test(n)) offenders.push(`${file}: ${n}`);
  }

  it("uses none", () => {
    expect(offenders).toEqual([]);
  });
});
