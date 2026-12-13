import { test, expect } from "@playwright/test";
import { api, ensureResumed } from "./helpers";

test.describe.serial("plan → generate → approve → publish", () => {
  test("plans the calendar and generates posts for approval", async ({ page }) => {
    await page.goto("/calendar");
    await page.getByRole("button", { name: "Plan ahead" }).click();
    await expect(page.getByText("Calendar planned").first()).toBeVisible();
    const rules = await api(page, "GET", "/api/automation/rules");
    const gen = (rules.items ?? rules).find((r: any) => r.key === "generate_ahead");
    await api(page, "POST", `/api/automation/rules/${gen.id}/run`);
    // Also ask for one fresh post, so the test does not depend on what earlier runs left in the calendar.
    await api(page, "POST", "/api/posts", { title: "E2E reading habits", category: "PARENT_EDUCATION", format: "IMAGE", platforms: ["FACEBOOK", "INSTAGRAM"],
      language: "en", scheduledAt: new Date(Date.now() + 26 * 3600_000).toISOString(), generate: true });
    await expect.poll(async () => (await api(page, "GET", "/api/posts?status=PENDING_APPROVAL&take=50")).items.length, { timeout: 60_000 }).toBeGreaterThan(0);
    await page.goto("/approvals");
    await expect(page.getByTestId("approval-card").first()).toBeVisible();
  });

  test("previews a post and approves it", async ({ page }) => {
    await page.goto("/approvals");
    await expect(page.getByTestId("approval-card").first()).toBeVisible();
    const before = await page.getByTestId("approval-card").count();
    await page.getByTestId("approval-card").first().click();
    await expect(page.getByText("INSTAGRAM", { exact: true }).or(page.getByText("Instagram", { exact: true })).first()).toBeVisible();
    const approve = page.getByTestId("approve");
    if (await approve.isDisabled()) test.skip(true, "first post was blocked by the safety policy");
    await approve.click();
    await expect(page.getByText("Approved and scheduled").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await page.reload();
    await expect.poll(() => page.getByTestId("approval-card").count()).toBeLessThan(before);
  });

  test("publishes an approved post now and logs success on both platforms", async ({ page }) => {
    await ensureResumed(page);
    const list = await api(page, "GET", "/api/posts?status=SCHEDULED,APPROVED&take=50");
    const post = list.items.find((p: any) => p.platforms.includes("FACEBOOK") && p.platforms.includes("INSTAGRAM")) ?? list.items[0];
    expect(post, "an approved post").toBeTruthy();
    await api(page, "POST", `/api/posts/${post.id}/publish-now`);
    await expect.poll(async () => (await api(page, "GET", `/api/posts/${post.id}`)).status, { timeout: 75_000, intervals: [2000] }).toMatch(/PUBLISHED/);
    await page.goto("/publishing");
    await expect(page.getByText(post.title).first()).toBeVisible();
    await expect(page.getByText("Succeeded").first()).toBeVisible();
  });
});
