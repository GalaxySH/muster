import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { resolveAppVersion } from "./version";

describe("resolveAppVersion", () => {
  it("shows a well-formed release tag as it is", () => {
    expect(resolveAppVersion("v1.72", "1.72.0")).toBe("v1.72");
    expect(resolveAppVersion("v1.72.1", "1.72.0")).toBe("v1.72.1");
    expect(resolveAppVersion(" v2.0 ", "1.72.0")).toBe("v2.0");
  });

  it("falls back to package.json for a missing or malformed tag", () => {
    expect(resolveAppVersion(undefined, "1.72.0")).toBe("v1.72");
    expect(resolveAppVersion("", "1.72.0")).toBe("v1.72");
    expect(resolveAppVersion("v1.72-rc1", "1.72.0")).toBe("v1.72");
    expect(resolveAppVersion("1.72", "1.72.0")).toBe("v1.72");
    expect(resolveAppVersion("vnext", "1.72.0")).toBe("v1.72");
  });

  it("keeps a nonzero patch from package.json", () => {
    expect(resolveAppVersion(undefined, "1.72.1")).toBe("v1.72.1");
    expect(resolveAppVersion(undefined, "1.70.10")).toBe("v1.70.10");
  });
});

// PLAN.md's Version line and package.json name the same release, so a bump that
// moves one and not the other fails CI (docs/deploy.md, "Releasing").
describe("version records", () => {
  it("PLAN.md's Version matches package.json", () => {
    const plan = readFileSync(path.join(__dirname, "../../PLAN.md"), "utf8");
    const line = plan.match(/^- \*\*Version:\*\* (\S+)$/m);
    expect(line, "PLAN.md has a '- **Version:** X.Y' line").not.toBeNull();
    expect(resolveAppVersion(undefined, pkg.version)).toBe(`v${line![1]}`);
  });
});
