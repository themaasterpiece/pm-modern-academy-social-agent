import { test, expect, devices } from "@playwright/test";
import { api, PNG_1PX } from "./helpers";

test("media library shows a clear file chooser and the staff upload link", async ({ page }) => {
  await page.goto("/media-library");
  await expect(page.getByText(/\/upload/).first()).toBeVisible();
  await page.getByRole("button", { name: /^Upload$/ }).click();
  await expect(page.getByText("Click to choose photos or videos")).toBeVisible();
  await page.getByTestId("upload-input").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: PNG_1PX });
  await expect(page.getByTestId("chosen-files")).toContainText("logo.png");
});

test("a staff uploader signs in on a phone, uploads from the gallery, and the photo waits for review", async ({ page, browser }) => {
  await page.goto("/");
  const email = `staff${Date.now()}@pmma.local`;
  const password = "Staff!Phone2026";
  await api(page, "POST", "/api/users", { email, name: "Staff Phone", role: "UPLOADER", password });

  const phone = await browser.newContext({ ...devices["Pixel 7"], storageState: undefined });
  const p = await phone.newPage();
  await p.goto("/upload");
  await expect(p).toHaveURL(/\/login\?next=\/upload/);
  await p.fill("#email", email);
  await p.fill("#password", password);
  await p.click("button[type=submit]");
  await expect(p).toHaveURL(/\/upload$/);
  await expect(p.getByTestId("take-photo")).toBeVisible();

  // The dashboard is not available to staff: they are sent back to the upload page.
  await p.goto("/");
  await expect(p).toHaveURL(/\/upload$/);

  await p.getByTestId("gallery-input").setInputFiles([{ name: "sports.png", mimeType: "image/png", buffer: PNG_1PX }]);
  await expect(p.getByTestId("selected").locator("img")).toHaveCount(1);
  await expect(p.getByTestId("upload-send")).toBeDisabled(); // must answer the face question first
  await p.getByRole("button", { name: "Sports" }).click();
  await p.getByTestId("students-no").click();
  await p.getByTestId("upload-send").click();
  await expect(p.getByRole("status")).toContainText("1 uploaded");
  await expect(p.getByText("in review").first()).toBeVisible();
  await phone.close();

  // The admin sees it in the review queue and approves it.
  await page.goto("/media-library");
  await page.getByTestId("review-filter").click();
  await page.getByTestId("media-grid").getByText("Sports").first().click();
  await page.getByTestId("approve-media").click();
  await expect(page.getByText("Approved for use").first()).toBeVisible();
});
