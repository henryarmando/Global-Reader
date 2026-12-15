import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function logIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
}

test("a wrong passphrase does not unlock the app", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill("not the passphrase");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("alert")).toContainText("passphrase");
  await expect(page.getByRole("searchbox", { name: "Search" })).toHaveCount(0);
});

test("logs in with the passphrase and searches the stand-in Source", async ({ page }) => {
  await logIn(page);

  await page.getByRole("searchbox", { name: "Search" }).fill("magus");
  await page.getByRole("button", { name: "Search" }).click();

  const results = page.getByRole("list", { name: "Titles found" }).getByRole("listitem");
  await expect(results).toHaveCount(2);
  const manga = results.filter({ hasText: "The Ancient Magus' Bride" }).filter({ hasText: "Manga" });
  await expect(manga).toContainText("Kore Yamazaki");
  await expect(manga.getByRole("img", { name: "Cover of The Ancient Magus' Bride" })).toBeVisible();
  await expect(results.filter({ hasText: "Light Novel" })).toContainText("The Silver Yarn");
});

test("remembers the device after a reload", async ({ page }) => {
  await logIn(page);
  await page.reload();
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
  await expect(page.getByLabel("Passphrase")).toHaveCount(0);
});

test("can be installed to a home screen", async ({ page, request }) => {
  await page.goto("/");
  const href = await page.locator('link[rel="manifest"]').getAttribute("href");
  expect(href).toBeTruthy();
  const manifest = await (await request.get(new URL(href!, page.url()).toString())).json();
  expect(manifest).toMatchObject({ name: "Global Reader", display: "standalone", start_url: "/" });
  const sizes = manifest.icons.map((i: { sizes: string }) => i.sizes);
  expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  for (const icon of manifest.icons) {
    expect((await request.get(new URL(icon.src, page.url()).toString())).ok()).toBe(true);
  }
});

test("the app shell loads offline", async ({ page, context }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // A page loaded before the service worker took over is not yet controlled.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Global Reader" })).toBeVisible();
  await expect(page.getByLabel("Passphrase")).toBeVisible();
});

test.describe("look", () => {
  test("uses warm off-white and ink colours with Atkinson Hyperlegible for the interface", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    const body = await page.evaluate(() => {
      const s = getComputedStyle(document.body);
      return { background: s.backgroundColor, color: s.color, font: s.fontFamily };
    });
    expect(body.background).toBe("rgb(251, 247, 239)");
    expect(body.color).toBe("rgb(34, 31, 28)");
    expect(body.font).toMatch(/^"Atkinson Hyperlegible"/);
  });

  test("has a true dark mode", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    const background = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(background).toBe("rgb(20, 18, 16)");
  });

  test("sets Titles in Literata", async ({ page }) => {
    await logIn(page);
    await page.getByRole("searchbox", { name: "Search" }).fill("pride");
    await page.getByRole("button", { name: "Search" }).click();
    const title = page.getByRole("heading", { name: "Pride and Prejudice" });
    await expect(title).toBeVisible();
    expect(await title.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^Literata/);
    await expect
      .poll(() =>
        page.evaluate(() =>
          [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Literata" && f.status === "loaded"),
        ),
      )
      .toBe(true);
  });
});
