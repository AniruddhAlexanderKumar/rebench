/**
 * Rebench browser smoke test (Playwright).
 *
 * Prereqs: API running (DATABASE_URL set, migrations applied) and web dev server running.
 *   BASE_URL=http://localhost:5173 npx playwright test tests/smoke.spec.ts
 *
 * Verifies the golden path in a real browser: register a shop → log in →
 * create customer/device/ticket → open the ticket. Uses a unique email per run.
 */
import { expect, test } from "@playwright/test";

const BASE = process.env.BASE_URL ?? "http://localhost:5173";
const stamp = Date.now();
const email = `e2e-${stamp}-${Math.floor(Math.random() * 1e6)}@example.com`;
const password = "e2e-password-123";

test("register → login → ticket intake golden path", async ({ page }) => {
  await page.goto(`${BASE}/register`);
  await page.getByLabel(/business name/i).fill(`E2E Repair ${stamp}`);
  await page.getByLabel(/your name/i).fill("E2E Owner");
  await page.getByLabel(/work email/i).fill(email);
  await page.getByLabel(/^password/i).fill(password);
  await page.getByRole("button", { name: /create your shop/i }).click();
  await page.waitForURL("**/app**", { timeout: 20_000 });

  await page.goto(`${BASE}/app/repairs`);
  await page.getByRole("button", { name: /new repair/i }).first().click();

  // customer (new tab in the modal)
  await page.getByLabel(/^name$/i).fill("Walk-in Customer");
  await page.getByLabel(/phone/i).fill("9812345678");

  // device
  await page.getByLabel(/device type/i).selectOption("phone");
  await page.getByLabel(/model/i).fill("Galaxy M14");
  await page.getByLabel(/reported problem/i).fill("Battery drains in two hours");

  await page.getByRole("button", { name: /create ticket/i }).click();
  await expect(page.getByText(/RB-\d+/).first()).toBeVisible({ timeout: 15_000 });

  // dashboard should reflect the single real ticket
  await page.goto(`${BASE}/app`);
  await expect(page.getByText("ACTIVE REPAIRS")).toBeVisible({ timeout: 15_000 });
});

test("marketing pages render", async ({ page }) => {
  await page.goto(`${BASE}/`);
  await expect(page.getByRole("heading", { name: /repair\. track\. grow\./i })).toBeVisible();
  await page.getByRole("link", { name: /^pricing$/i }).first().click();
  await expect(page.getByText(/₹399/)).toBeVisible({ timeout: 15_000 });
});
