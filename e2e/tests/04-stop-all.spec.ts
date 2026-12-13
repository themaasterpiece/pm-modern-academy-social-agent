import { test, expect } from "@playwright/test";
import { api, ensureResumed } from "./helpers";

test("STOP ALL PUBLISHING holds everything until resumed", async ({ page }) => {
  await ensureResumed(page);
  await page.reload();
  await page.getByTestId("stop-all").click();
  await page.getByPlaceholder(/Checking a post/).fill("E2E safety drill");
  await page.getByTestId("confirm-stop").click();
  await expect(page.getByTestId("stopped-banner")).toBeVisible();
  await expect(page.getByText("All publishing is stopped.")).toBeVisible();
  await expect(page.getByText("Reason: E2E safety drill.")).toBeVisible();
  const st = await api(page, "GET", "/api/publishing/status");
  expect(st.publishingStopped).toBe(true);
  expect((st.counts.SCHEDULED ?? 0) + (st.counts.QUEUED ?? 0)).toBe(0);
  // The audit log records who stopped publishing.
  const audit = await api(page, "GET", "/api/publishing/audit?limit=20");
  expect((audit.items ?? audit).some((a: any) => a.action === "publishing.stopped")).toBe(true);
  await page.getByRole("button", { name: /Resume publishing/ }).click();
  await expect(page.getByTestId("stopped-banner")).toBeHidden();
  await expect(page.getByTestId("stop-all")).toBeVisible();
});
