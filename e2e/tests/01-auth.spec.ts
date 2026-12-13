import { test, expect } from "@playwright/test";

test.describe("sign-in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("redirects to login and rejects a wrong password", async ({ page }) => {
    await page.goto("/calendar");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText("never asks for your Facebook password")).toBeVisible();
    await page.fill("#email", "admin@pmma.local");
    await page.fill("#password", "definitely-wrong-password");
    await page.click("button[type=submit]");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page).toHaveURL(/\/login/);
  });
});

test("signed-in admin sees all 15 sections", async ({ page }) => {
  await page.goto("/");
  const nav = page.locator("nav");
  for (const label of ["Dashboard", "Content Calendar", "AI Content Studio", "Competitor Research", "Brand Kit", "Media Library",
    "Facebook Integration", "Instagram Integration", "Analytics", "Admissions Campaigns", "Automation Rules", "Notifications",
    "Publishing Logs", "Settings", "User Management"]) {
    await expect(nav.getByRole("link", { name: label })).toBeVisible();
  }
});

test("API refuses writes without the CSRF token", async ({ page }) => {
  await page.goto("/");
  const res = await page.request.post("/api/publishing/stop", { data: { reason: "csrf test" } });
  expect(res.status()).toBe(403);
});
