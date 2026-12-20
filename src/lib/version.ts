import pkg from "../../package.json";

/** A release tag the deploy builds from: `v1.72` or `v1.72.1`. */
const RELEASE_TAG = /^v\d+\.\d+(\.\d+)?$/;

/**
 * The version the footers show. A production image is built from a release tag,
 * which the deploy script passes in as `APP_RELEASE_TAG`; a well-formed one is
 * shown as it is. Anywhere else (local dev, a build from an untagged commit) it
 * falls back to package.json, written the way tags are: `1.72.0` shows as
 * `v1.72`, `1.72.1` as `v1.72.1`. Never read from git or GitHub at runtime.
 */
export function resolveAppVersion(tag: string | undefined, packageVersion: string): string {
  const trimmed = tag?.trim();
  if (trimmed && RELEASE_TAG.test(trimmed)) return trimmed;
  return `v${packageVersion.replace(/^(\d+\.\d+)\.0$/, "$1")}`;
}

// next.config.ts inlines APP_RELEASE_TAG at build time, so the running server
// never needs it in its environment.
export const APP_VERSION = resolveAppVersion(process.env.APP_RELEASE_TAG, pkg.version);
