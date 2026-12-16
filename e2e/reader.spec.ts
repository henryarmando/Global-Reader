import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function openPaperLanterns(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("paper lanterns");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "Paper Lanterns" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Paper Lanterns" })).toBeVisible();
}

const chapterRow = (page: Page, name: string) =>
  page.getByRole("list", { name: "Chapter List" }).getByRole("listitem").filter({ hasText: name });

/** Waits until the Reading Position this page turn sets has reached the server. */
async function turn(page: Page, button: "Next page" | "Previous page") {
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await page.getByRole("button", { name: button }).click();
  await saved;
}

test("reads a Chapter page by page, preloading the next pages", async ({ page }) => {
  await openPaperLanterns(page);
  const preloaded = [1, 2, 3].map((index) =>
    page.waitForRequest((r) => r.url().includes(`/releases/lanterns-1-en/files/${index}?`)),
  );

  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();

  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
  await expect(page.getByText("Wick Scans")).toBeVisible();
  await expect(page.getByText("Stand-in Library")).toBeVisible();
  await expect(page.getByRole("img", { name: "Page 1" })).toBeVisible();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  await Promise.all(preloaded);

  await turn(page, "Next page");
  await turn(page, "Next page");
  await expect(page.getByRole("img", { name: "Page 3" })).toBeVisible();
  await turn(page, "Previous page");
  await expect(page.getByText("Page 2 of 5")).toBeVisible();
  await turn(page, "Next page");
  await expect(page.getByText("Page 3 of 5")).toBeVisible();
});

test("resumes at my Reading Position after a reload and on another device", async ({ page, browser }) => {
  await openPaperLanterns(page);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  await turn(page, "Next page");
  await turn(page, "Next page");
  await page.getByRole("link", { name: "Paper Lanterns" }).click();
  await page.getByRole("link", { name: /Continue reading.*Chapter 1.*page 3/ }).click();
  await expect(page.getByText("Page 3 of 5")).toBeVisible();

  await turn(page, "Next page");
  await page.reload();
  await expect(page.getByText("Page 4 of 5")).toBeVisible();
  await expect(page.getByRole("img", { name: "Page 4" })).toBeVisible();

  const otherDevice = await browser.newContext();
  const other = await otherDevice.newPage();
  await openPaperLanterns(other);
  await other.getByRole("link", { name: /Continue reading.*Chapter 1.*page 4/ }).click();
  await expect(other.getByText("Page 4 of 5")).toBeVisible();
  await otherDevice.close();
});

test("goes straight to the next Chapter at the end of a Chapter and marks the Chapter read", async ({ page }) => {
  await openPaperLanterns(page);
  await expect(chapterRow(page, "Chapter 1").getByText("Read", { exact: true })).toHaveCount(0);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  for (let i = 0; i < 3; i++) await turn(page, "Next page");
  await expect(page.getByText("Page 4 of 5")).toBeVisible();
  await expect(page.getByRole("link", { name: "Next Chapter" })).toHaveCount(0);

  await turn(page, "Next page");
  await expect(page.getByText("Page 5 of 5")).toBeVisible();
  await page.getByRole("link", { name: "Next Chapter" }).click();

  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();

  await page.getByRole("link", { name: "Paper Lanterns" }).click();
  await expect(chapterRow(page, "Chapter 1").getByText("Read", { exact: true })).toBeVisible();
  await expect(chapterRow(page, "Chapter 2").getByText("Read", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Continue reading.*Chapter 2.*page 1/ })).toBeVisible();
});

/**
 * Answers the reader's Chapter List requests as a Source does when one of the Title's
 * Listings fails mid-fetch (MangaDex sometimes answers 400 deep into a long feed):
 * the Chapter List comes back without that Listing's Releases.
 */
async function chapterListMissesTheSource(page: Page, times: number) {
  let left = times;
  await page.route(/\/api\/titles\/[^/]+\/chapters\?/, async (route) => {
    if (left <= 0 || !page.url().includes("/read/")) return route.continue();
    left -= 1;
    const answer = await (await route.fetch()).json();
    await route.fulfill({ json: { ...answer, chapters: [], unavailableSources: answer.sources } });
  });
}

test("still offers the next Chapter when the Chapter List came back without this Release's Source", async ({ page }) => {
  await openPaperLanterns(page);
  await chapterListMissesTheSource(page, 1);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  for (let i = 0; i < 4; i++) await turn(page, "Next page");

  await expect(page.getByText("This is the last Chapter so far.")).toHaveCount(0);
  await page.getByRole("link", { name: "Next Chapter" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
});

test("says the next Chapter can't be found just now, never that this is the last, while its Source is failing", async ({
  page,
}) => {
  await openPaperLanterns(page);
  await chapterListMissesTheSource(page, 10);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  for (let i = 0; i < 4; i++) await turn(page, "Next page");

  await expect(page.getByText("The next Chapter couldn't be found just now.")).toBeVisible();
  await expect(page.getByText("This is the last Chapter so far.")).toHaveCount(0);
  await page.unrouteAll({ behavior: "wait" });
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("link", { name: "Next Chapter" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
});

/** Opens Chapter 1 of Paper Lanterns and turns to its last page, page 5. */
async function toEndOfChapterOne(page: Page) {
  await openPaperLanterns(page);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  for (let i = 0; i < 4; i++) await turn(page, "Next page");
  await expect(page.getByText("Page 5 of 5")).toBeVisible();
}

test("going on past the last page carries on into the next Chapter", async ({ page }) => {
  await toEndOfChapterOne(page);
  await expect(page.getByRole("link", { name: "Next Chapter" })).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();

  // The next-page key does the same, in a two-page spread too.
  await page.getByRole("link", { name: "Paper Lanterns" }).click();
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/preferences") && r.request().method() === "PATCH");
  await page.getByLabel("Layout").selectOption({ label: "Two-page spread" });
  await saved;
  for (let i = 0; i < 3 && !(await page.getByText("Pages 4–5 of 5").count()); i++) await page.keyboard.press("PageDown");
  await expect(page.getByText("Pages 4–5 of 5")).toBeVisible();
  await page.keyboard.press("PageDown");
  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
});

test("scrolling on past the last page in vertical scroll carries on into the next Chapter", async ({ page }) => {
  await openPaperLanterns(page);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/preferences") && r.request().method() === "PATCH");
  await page.getByLabel("Layout").selectOption({ label: "Vertical scroll" });
  await saved;
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();

  await page.getByRole("img", { name: "Page 5" }).scrollIntoViewIfNeeded();
  for (let i = 0; i < 20 && (await page.getByRole("heading", { name: "Chapter 1" }).count()); i++) {
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(50);
  }
  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
});

test("carrying on into the next Chapter can be turned off, leaving the Next Chapter link", async ({ page, browser }) => {
  await toEndOfChapterOne(page);
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/preferences") && r.request().method() === "PATCH");
  await page.getByLabel("Carry on into the next Chapter").uncheck();
  await saved;
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
  await page.keyboard.press("PageDown");
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
  await page.getByRole("link", { name: "Next Chapter" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();

  const otherDevice = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await otherDevice.newPage();
  await openPaperLanterns(other);
  await chapterRow(other, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(other.getByLabel("Carry on into the next Chapter")).not.toBeChecked();
  await otherDevice.close();
});

/**
 * Holds the reader's requests for the Title's details and its Chapter List, as a
 * slow Source would, until `release()` lets them through.
 */
async function holdTitleRequests(page: Page) {
  let release!: () => void;
  const released = new Promise<void>((done) => (release = done));
  const asked: string[] = [];
  await page.route(/\/api\/titles\/[^/?]+(\/chapters\?.*)?$/, async (route) => {
    if (!page.url().includes("/read/")) return route.continue();
    asked.push(new URL(route.request().url()).pathname);
    await released;
    await route.continue();
  });
  return { release, asked };
}

test("shows the Chapter's pages while the Title's details and Chapter List are still loading, then fills them in", async ({
  page,
}) => {
  await openPaperLanterns(page);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByText("Page 1 of 5")).toBeVisible();
  for (let i = 0; i < 4; i++) await turn(page, "Next page");
  await turn(page, "Previous page");
  await expect(page.getByText("Page 4 of 5")).toBeVisible();

  const held = await holdTitleRequests(page);
  await page.reload();

  // My Reading Position is kept, and the page shows before the Title's details answer.
  await expect(page.getByRole("img", { name: "Page 4" })).toBeVisible();
  await expect(page.getByText("Page 4 of 5")).toBeVisible();
  expect(held.asked.some((path) => /\/api\/titles\/[^/]+$/.test(path))).toBe(true);
  expect(held.asked.some((path) => path.endsWith("/chapters"))).toBe(true);
  await expect(page.getByRole("link", { name: "Next Chapter" })).toHaveCount(0);
  await expect(page.getByText("This is the last Chapter so far.")).toHaveCount(0);
  // A Manga reads right to left from the first page shown, not only once its details answer.
  await expect(page.getByLabel("Page order")).toHaveValue("rtl");

  held.release();
  await expect(page.getByRole("link", { name: "← Paper Lanterns" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
  await expect(page.getByText("Wick Scans")).toBeVisible();
  await expect(page.getByLabel("Page order")).toHaveValue("rtl");
  await turn(page, "Next page");
  await page.getByRole("link", { name: "Next Chapter" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2" })).toBeVisible();
});
