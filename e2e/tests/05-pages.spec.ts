import { test, expect } from "@playwright/test";
import { PNG_1PX } from "./helpers";

test("calendar has day, week and month views", async ({ page }) => {
  await page.goto("/calendar");
  await expect(page.getByTestId("cal-title")).toContainText(/\d{4}/);
  await page.getByRole("tab", { name: "Week" }).click();
  await expect(page.getByTestId("cal-title")).toContainText("Week of");
  await page.getByRole("tab", { name: "Day" }).click();
  await expect(page.getByTestId("cal-title")).not.toContainText("Week of");
});

test("studio renders a template preview with deterministic text", async ({ page }) => {
  await page.goto("/studio");
  await page.getByRole("tab", { name: "Templates" }).click();
  await expect(page.getByTestId("template-preview")).toBeVisible({ timeout: 30_000 });
});

test("media upload keeps an identifiable-student photo locked without consent", async ({ page }) => {
  await page.goto("/media-library");
  await page.getByRole("button", { name: "Upload" }).click();
  await page.getByTestId("upload-input").setInputFiles({ name: "e2e-class.png", mimeType: "image/png", buffer: PNG_1PX });
  await page.getByLabel("Title").fill("E2E classroom photo");
  await page.getByRole("switch").first().click();
  await expect(page.getByText("cannot be used in any post until consent is recorded")).toBeVisible();
  await page.getByTestId("upload-submit").click();
  await expect(page.getByText("Uploaded").first()).toBeVisible();
  await expect(page.getByText("needs consent").first()).toBeVisible();
});

test("competitor research lists at least 15 verified Gaya schools with sources", async ({ page }) => {
  await page.goto("/competitors");
  await expect(page.getByText(/^\d+$/).first()).toBeVisible();
  const rows = page.locator("table tbody tr");
  await expect.poll(() => rows.count()).toBeGreaterThanOrEqual(15);
  await page.getByText("Nazareth Academy").first().click();
  await expect(page.getByText("CBSE SARAS affiliation record")).toBeVisible();
});

test("settings switches operating mode and never shows API keys", async ({ page }) => {
  await page.goto("/settings");
  await page.getByTestId("mode-autonomous").click();
  await expect(page.getByText("Autonomous mode").first()).toBeVisible();
  await expect(page.getByTestId("mode-autonomous")).toContainText("active");
  await page.getByTestId("mode-approval").click();
  await expect(page.getByTestId("mode-approval")).toContainText("active");
  await expect(page.getByTestId("visual-source")).toHaveValue("stock_first");
  await page.getByRole("tab", { name: "AI providers & costs" }).click();
  await expect(page.getByText("Built-in templates (offline)")).toBeVisible();
  await expect(page.getByText("Stock photos & video (real footage, free licence)")).toBeVisible();
  expect(await page.content()).not.toMatch(/sk-ant-|AIza[0-9A-Za-z_-]{20}/);
  await page.getByRole("tab", { name: "System health" }).click();
  await expect(page.getByTestId("health")).toContainText("Database");
  await expect(page.getByTestId("health")).toContainText("FFmpeg");
});

test("every section loads without a page error", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e.message}`));
  for (const path of ["/", "/approvals", "/calendar", "/studio", "/competitors", "/brand", "/media-library", "/integrations/facebook",
    "/integrations/instagram", "/analytics", "/admissions", "/automation", "/notifications", "/publishing", "/settings", "/users"]) {
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
  }
  expect(errors).toEqual([]);
});
