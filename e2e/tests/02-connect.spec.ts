import { test, expect } from "@playwright/test";

test("connects Facebook and Instagram through the (sandbox) Meta sign-in", async ({ page }) => {
  await page.goto("/integrations/facebook");
  await expect(page.getByText("Sandbox mode.")).toBeVisible();
  await page.getByTestId("connect-meta").click();
  // Sandbox consent page (stands in for Meta's official dialog — no password field anywhere).
  await expect(page.locator("#approve")).toBeVisible();
  expect(await page.locator("input[type=password]").count()).toBe(0);
  await page.locator("#approve").click();
  await page.waitForURL(/\/integrations\//);
  await page.goto("/integrations/facebook");
  await expect(page.getByText("PM Modern Academy (Sandbox)")).toBeVisible();
  await expect(page.getByText("Connected").first()).toBeVisible();
  await page.goto("/integrations/instagram");
  await expect(page.getByText("@pmmodernacademy_sandbox")).toBeVisible();
});
