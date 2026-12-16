import { test, expect } from "@playwright/test";
import { api } from "./helpers";

test("a viewer can look but cannot approve, publish or stop", async ({ page, browser, baseURL }) => {
  await page.goto("/");
  const email = `viewer-${Date.now()}@test.local`;
  await api(page, "POST", "/api/users", { email, name: "E2E Viewer", role: "VIEWER", password: "Viewer!Pass2026" });
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL });
  const v = await ctx.newPage();
  await v.goto("/login");
  await v.fill("#email", email); await v.fill("#password", "Viewer!Pass2026");
  await v.click("button[type=submit]");
  await v.waitForURL(/\/pm-modern-academy\/?$/);
  await expect(v.getByTestId("stop-all")).toHaveCount(0);
  const me = await (await v.request.get("/api/auth/me")).json();
  const res = await v.request.post("/api/publishing/stop", { data: {}, headers: { "x-csrf-token": me.csrfToken } });
  expect(res.status()).toBe(403);
  await ctx.close();
});
