import { expect, test } from "@playwright/test";
import { api } from "./helpers";

/** Multi-organization: the platform admin creates an organization; its admin signs up from the link and sees only their own data. */
test("create an organization, sign up from the invite link, and stay inside it", async ({ page, browser, baseURL }) => {
  const stamp = Date.now().toString(36);
  const name = `Sunrise Public School ${stamp}`;
  await page.goto("/admin/");
  await expect(page.getByRole("heading", { name: "Organizations" })).toBeVisible();
  await page.getByRole("button", { name: "New organization" }).click();
  await page.getByLabel("Name (as on its Facebook Page)").fill(name);
  await page.getByLabel("Town or city").fill("Patna");
  await page.getByRole("button", { name: "Create and get sign-up link" }).click();
  const linkBox = page.locator("input[readonly]").first();
  await expect(linkBox).toHaveValue(/\/invite\//);
  const link = await linkBox.inputValue();
  const slug = new URL(link).pathname.split("/")[1];
  await expect(page.getByRole("cell", { name: new RegExp(name) })).toBeVisible();

  // A PM Modern Academy post exists; the new organization must never see it.
  await api(page, "POST", "/api/posts", { title: `PMMA private ${stamp}`, category: "ACADEMIC", format: "IMAGE", platforms: ["FACEBOOK"], generate: false });

  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL });
  const p = await ctx.newPage();
  await p.goto(link.replace(/^https?:\/\/[^/]+/, ""));
  await expect(p.getByText(`You're invited as the owner of ${name}`)).toBeVisible();
  await p.getByLabel("Your name").fill("Head Teacher");
  await p.getByLabel("Email").fill(`head-${stamp}@sunrise.test`);
  await p.getByLabel("Password", { exact: true }).fill("Sunrise!Pass2026");
  await p.getByLabel("Password again").fill("Sunrise!Pass2026");
  await p.getByRole("button", { name: "Create my account" }).click();
  await expect(p).toHaveURL(new RegExp(`/${slug}/welcome$`));
  await expect(p.getByRole("heading", { name: `Welcome, ${name}` })).toBeVisible();
  await expect(p).toHaveTitle(`${name} · Social`);

  // The step-by-step pop-up for schools without a Page.
  await p.getByRole("button", { name: /No Page yet/ }).click();
  await expect(p.getByText("Set up Facebook and Instagram · step 1 of 5")).toBeVisible();
  await p.getByRole("button", { name: "I've done this · Next" }).click();
  await expect(p.getByRole("heading", { name: "Create the school's Facebook Page" })).toBeVisible();
  await p.keyboard.press("Escape");

  await p.getByRole("link", { name: "Go to the dashboard" }).click();
  await expect(p).toHaveURL(new RegExp(`/${slug}/?$`));
  await expect(p.locator("aside").getByText(name)).toBeVisible();
  await p.goto(`/${slug}/approvals`);
  const posts = await (await p.request.get("/api/posts?take=200", { headers: { "x-org": slug } })).json();
  expect(posts.items.some((x: { title: string }) => x.title.startsWith("PMMA private"))).toBe(false);
  // Their session does not open PM Modern Academy's dashboard.
  expect((await p.request.get("/api/posts", { headers: { "x-org": "pm-modern-academy" } })).status()).toBe(401);
  await ctx.close();
});

test("old addresses open PM Modern Academy", async ({ page }) => {
  await page.goto("/calendar");
  await expect(page).toHaveURL(/\/pm-modern-academy\/calendar$/);
  await expect(page).toHaveTitle(/PM Modern Academy · Social/);
});

test("privacy and data-deletion pages are public", async ({ browser, baseURL }) => {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] }, baseURL });
  const p = await ctx.newPage();
  await p.goto("/privacy/");
  await expect(p.getByRole("heading", { name: "Privacy policy" })).toBeVisible();
  await p.goto("/data-deletion/");
  await expect(p.getByRole("heading", { name: "How to delete your data" })).toBeVisible();
  await ctx.close();
});
