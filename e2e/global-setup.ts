import { chromium, type FullConfig } from "@playwright/test";
import { mkdirSync } from "node:fs";

/** Signs in once and saves the session, so tests don't trip the login rate limit. */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0].use.baseURL!;
  mkdirSync("test-results", { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${baseURL}/login`);
  await page.fill("#email", process.env.E2E_EMAIL ?? "admin@pmma.local");
  await page.fill("#password", process.env.E2E_PASSWORD ?? "ChangeMe!2026");
  await page.click("button[type=submit]");
  await page.waitForURL(/\/pm-modern-academy\/?$/);
  const health = await page.request.get(`${baseURL}/api/health/details`);
  const h = await health.json();
  if (h.meta?.mode !== "sandbox") throw new Error("E2E tests must run with META_MODE=sandbox (they publish test posts).");
  await page.context().storageState({ path: "test-results/.auth.json" });
  await browser.close();
}
