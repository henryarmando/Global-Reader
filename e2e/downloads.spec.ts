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

test("downloads a whole Volume and a range of Chapters, shows progress and removes downloads", async ({ page }) => {
  await start(page);
  await openTitle(page, "Harbor Lights");

  // Hold back one page so the download's progress can be seen part way.
  let letThrough!: () => void;
  const held = new Promise<void>((resolve) => (letThrough = resolve));
  await page.route("**/releases/harbor-3-en/files/1?*", async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole("button", { name: "Download Volume 2" }).click();
  await expect(chapterRow(page, "Chapter 3").getByText("Downloading 1 of 2")).toBeVisible();
  await expect(chapterRow(page, "Chapter 3").getByRole("progressbar", { name: "Downloading Chapter 3" })).toBeVisible();
  letThrough();
  for (const chapter of ["Chapter 3", "Chapter 4"]) {
    await expect(chapterRow(page, chapter).getByText("Downloaded", { exact: true })).toBeVisible();
  }
  await expect(chapterRow(page, "Chapter 5").getByRole("button", { name: "Download Chapter 5" })).toBeVisible();

  await page.getByLabel("From Chapter").selectOption("1");
  await page.getByLabel("To Chapter").selectOption("2");
  await page.getByRole("button", { name: "Download range" }).click();
  for (const chapter of ["Chapter 1", "Chapter 2"]) {
    await expect(chapterRow(page, chapter).getByText("Downloaded", { exact: true })).toBeVisible();
  }

  await page.getByRole("link", { name: "Downloads" }).click();
  const downloads = page.getByRole("list", { name: "Downloads of Harbor Lights" }).getByRole("listitem");
  await expect(downloads).toHaveCount(4);
  await expect(downloads.filter({ hasText: "Chapter 1" })).toContainText("Gull Scans");
  await expect(downloads.filter({ hasText: "Chapter 1" })).toContainText("Downloaded");

  await downloads.filter({ hasText: "Chapter 3" }).getByRole("button", { name: "Remove download of Chapter 3" }).click();
  await expect(downloads).toHaveCount(3);
  await page.reload();
  await expect(downloads).toHaveCount(3);
  await expect(downloads.filter({ hasText: "Chapter 3" })).toHaveCount(0);
});
