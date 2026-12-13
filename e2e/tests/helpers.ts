import { expect, type Page } from "@playwright/test";

/** Calls the API from the signed-in page (adds the CSRF header for writes). */
export async function api(page: Page, method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", path: string, data?: unknown) {
  const me = await (await page.request.get("/api/auth/me")).json();
  const res = await page.request.fetch(path, { method, data, headers: { "x-csrf-token": me.csrfToken } });
  expect(res.ok(), `${method} ${path} → ${res.status()} ${await res.text()}`).toBeTruthy();
  return res.status() === 204 ? null : res.json();
}

export async function toast(page: Page, text: string | RegExp) {
  await expect(page.getByText(text).first()).toBeVisible();
}

/** Tiny valid PNG (1×1 navy pixel) for upload tests. */
export const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk4P9fDwAD3gHVv8sFqwAAAABJRU5ErkJggg==", "base64");

/** Makes sure a previous failed run did not leave publishing stopped. */
export async function ensureResumed(page: Page) {
  await page.goto("/");
  const st = await api(page, "GET", "/api/publishing/status");
  if (st.publishingStopped) await api(page, "POST", "/api/publishing/resume");
}
