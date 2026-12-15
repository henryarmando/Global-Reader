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
