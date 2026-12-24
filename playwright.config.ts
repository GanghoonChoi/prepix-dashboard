import { readdirSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// The backend harness (prepix-backend scripts/workspaces-preview.cjs) has two
// modes no single flag set covers, so every spec names the one it runs against
// (`--project <mode>`; CI starts one harness per mode, see .github/workflows/ci.yml):
//   default    B2B_TEST_ENABLED, B2B_TEST_LAUNCH_DEFAULTS, files, previews, storage
//   new-teams  default + B2B_TEST_NEW_TEAMS, billing (PG double), orders,
//              statements, devices, notifications
// guard-* specs are not user flows: they mount one component or the API client
// on a blank page with a fake transport, and hold the rule that a late reply
// never shows another account's data. They need no harness and sit in default.
const modes: Record<string, string[]> = {
  default: [
    "guard-session", "guard-session-mutations", "guard-statements", "guard-home", "guard-project-list",
    "archive", "desktop-connect", "email-verification", "guest", "ownership-transfer",
    "personal-plan", "personal-space", "project-members",
  ],
  "new-teams": [
    "signup-and-start", "team-home", "team-lifecycle", "roles", "sign-in-return",
    "team-checkout", "team-order-page", "team-plan", "team-plan-usd", "team-refund", "renewal-consent",
    "team-seats", "team-devices", "team-usage", "team-statements", "notifications",
    "project-files", "project-visibility", "review", "review-share-link",
  ],
};
// Dates on screen are the viewer's local ones and specs compute the expected
// text in Node, so browser and test process both run in KST, as the people the
// suite was written by (and for) do. CI runners are UTC.
process.env.TZ = "Asia/Seoul";

const listed = Object.values(modes).flat();
const unlisted = readdirSync(`${__dirname}/e2e`)
  .filter((f) => f.endsWith(".spec.ts"))
  .map((f) => f.replace(/\.spec\.ts$/, ""))
  .filter((f) => !listed.includes(f));
if (unlisted.length)
  throw new Error(`Give these specs a harness mode in playwright.config.ts: ${unlisted.join(", ")}`);

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: process.env.B2B_E2E_WEB_URL ?? "http://localhost:3001",
    channel: "chrome",
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    viewport: { width: 1360, height: 1100 },
    actionTimeout: 10_000,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: Object.entries(modes).map(([name, specs]) => ({
    name,
    testMatch: specs.map((s) => `**/${s}.spec.ts`),
  })),
});
