// PDF Chapters: fixed pages in the image reader, keeping their printed layout.
// Uses the stand-in Book "The Harbour Pilot's Notebook": Chapter 1 is a PDF of 3
// pages with selectable text (lines marked "[p2.3]" for page 2, line 3), Chapter 2
// a PDF of 2 scanned pages with no text.
import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function openNotebook(page: Page) {
  await page.goto("/");
  if (await page.getByLabel("Passphrase").isVisible()) {
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
  }
  await page.getByRole("searchbox", { name: "Search" }).fill("harbour pilot");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "The Harbour Pilot's Notebook" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "The Harbour Pilot's Notebook" })).toBeVisible();
}

async function openChapter(page: Page, name: string) {
  await openNotebook(page);
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

/** The shown page's picture size, as drawn from the PDF. */
const pictureSize = (page: Page, name: string) =>
  page.getByRole("img", { name }).evaluate((img: HTMLImageElement) => ({ width: img.naturalWidth, height: img.naturalHeight }));

/** Waits until the Reading Position this page turn sets has reached the server. */
async function turn(page: Page, button: "Next page" | "Previous page") {
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await page.getByRole("button", { name: button }).click();
  await saved;
}

test("shows a PDF with selectable text as fixed pages, with page controls, zoom and its text", async ({ page }) => {
  await openChapter(page, "Chapter 1: Soundings");
  await expect(page.getByText("Stand-in Library")).toBeVisible();

  await expect(page.getByRole("img", { name: "Page 1" })).toBeVisible();
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  // The printed page is A5 portrait (420 × 595 points).
  // Drawn sharper than printed size, so zooming in stays crisp.
  await expect.poll(async () => (await pictureSize(page, "Page 1")).width).toBeGreaterThanOrEqual(840);
  const size = await pictureSize(page, "Page 1");
  expect(size.width / size.height).toBeCloseTo(420 / 595, 2);

  await turn(page, "Next page");
  await expect(page.getByRole("img", { name: "Page 2" })).toBeVisible();
  await expect(page.getByText("Page 2 of 3")).toBeVisible();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.getByText("Zoom 125%")).toBeVisible();
  await page.getByRole("button", { name: "Reset zoom" }).click();

  // Its text counts: the PDF is a Text Chapter, so its words can be selected and read.
  await page.getByText("Text of this PDF").click();
  const text = page.getByRole("region", { name: "Text of this PDF" });
  await expect(text.getByRole("region", { name: "Page 1" })).toContainText("[p1.1]");
  await expect(text.getByRole("region", { name: "Page 3" })).toContainText("[p3.8]");
  await expect(page.getByText("scanned pages")).toHaveCount(0);
});

test("shows a scanned PDF as fixed pages, with no text to read", async ({ page }) => {
  await openChapter(page, "Chapter 2: Old Charts");

  await expect(page.getByRole("img", { name: "Page 1" })).toBeVisible();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await expect.poll(async () => (await pictureSize(page, "Page 1")).width).toBeGreaterThanOrEqual(840);
  const size = await pictureSize(page, "Page 1");
  expect(size.width / size.height).toBeCloseTo(420 / 595, 2);
  await expect(page.getByText(/scanned pages, with no text/)).toBeVisible();
  await expect(page.getByText("Text of this PDF")).toHaveCount(0);

  await turn(page, "Next page");
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expect(page.getByRole("link", { name: "Next Chapter" })).toHaveCount(0);
});

test("resumes a PDF at my Reading Position after a reload", async ({ page }) => {
  await openChapter(page, "Chapter 1: Soundings");
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  await turn(page, "Next page");
  await turn(page, "Next page");
  await expect(page.getByText("Page 3 of 3")).toBeVisible();
  await expect(page.getByRole("link", { name: "Next Chapter" })).toBeVisible();

  await page.reload();
  await expect(page.getByText("Page 3 of 3")).toBeVisible();
  await expect(page.getByRole("img", { name: "Page 3" })).toBeVisible();

  await openNotebook(page);
  await page.getByRole("link", { name: /Continue reading.*Chapter 1.*page 3/ }).click();
  await expect(page.getByText("Page 3 of 3")).toBeVisible();
});
