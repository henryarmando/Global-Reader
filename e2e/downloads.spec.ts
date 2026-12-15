// Downloads and offline reading. Downloads live in each browser's own storage,
// so every test starts with none. Stand-in Titles reserved for this file:
// "Harbor Lights", "Night Ferry" and "The Cartographer's Letters".
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { E2E_PASSPHRASE } from "./support/passphrase";

/** Unlocks the app once the service worker controls the page, so the app shell works offline. */
async function start(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
}

async function openTitle(page: Page, name: string) {
  await page.getByRole("link", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill(name);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Results" }).getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
}

const chapterRow = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Chapter List" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name, exact: true }) });

async function readerAddress(page: Page, chapter: string) {
  return (await chapterRow(page, chapter).getByRole("link", { name: chapter }).getAttribute("href"))!;
}

async function goOffline(context: BrowserContext) {
  await context.setOffline(true);
}

async function expectPageShown(page: Page, name: string) {
  const image = page.getByRole("img", { name });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
}

test("downloads one Chapter, using the Release its row shows, and reads it with no connection", async ({
  page,
  context,
}) => {
  await start(page);
  await openTitle(page, "Harbor Lights");
  const row = chapterRow(page, "Chapter 1");
  await expect(row).toContainText("Gull Scans");

  await row.getByRole("button", { name: "Download Chapter 1" }).click();
  await expect(row.getByText("Downloaded", { exact: true })).toBeVisible();
  const address = await readerAddress(page, "Chapter 1");

  await goOffline(context);
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
  await expect(page.getByText("Gull Scans")).toBeVisible();
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  await expectPageShown(page, "Page 1");
  await page.getByRole("button", { name: "Next page" }).click();
  await expectPageShown(page, "Page 2");
});

test("reads a downloaded Text Chapter with no connection", async ({ page, context }) => {
  await start(page);
  await openTitle(page, "The Cartographer's Letters");
  const row = chapterRow(page, "Chapter 1");
  await row.getByRole("button", { name: "Download Chapter 1" }).click();
  await expect(row.getByText("Downloaded", { exact: true })).toBeVisible();
  const address = await readerAddress(page, "Chapter 1");

  await goOffline(context);
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
  await expect(page.frameLocator('iframe[title="Chapter text"]').getByText(/^\[1\.1\]/)).toBeVisible();
  await expect(page.getByText(/Page 1 of \d+/)).toBeVisible();
});
