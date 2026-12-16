// External Releases, read only on an official platform, with the stand-in Manga
// "Signal Fire": Chapter 1 by Ember Scans (readable here) and by "Official" on
// MANGA Plus; Chapters 2 and 3 only on MANGA Plus. Reserved for this spec.
import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

const PLATFORM = "https://example.org/manga-plus/signal-fire/";

async function openSignalFire(page: Page) {
  // The official platform is outside the app: never reach it from tests.
  await page.context().route(`${PLATFORM}**`, (route) => route.fulfill({ body: "MANGA Plus", contentType: "text/plain" }));
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("signal fire");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "Signal Fire", exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Signal Fire" })).toBeVisible();
}

const chapterRow = (page: Page, name: string) =>
  page
    .getByRole("list", { name: "Chapter List" })
    .getByRole("listitem")
    .filter({ has: page.getByRole("link", { name: new RegExp(`^${name}( |$)`) }) });

test("an External Release shows in the Chapter List crediting its platform, and opens the platform's page in a new tab", async ({
  page,
}) => {
  await openSignalFire(page);

  // Chapter 1 is readable here, so that Release is chosen over the official link.
  const one = chapterRow(page, "Chapter 1");
  await expect(one).toContainText("Ember Scans");
  await expect(one.getByRole("link", { name: "Chapter 1", exact: true })).toHaveAttribute("href", /\/read\/stand-in\/signal-1-en$/);
  await one.getByRole("button", { name: "Other Releases" }).click();
  await expect(one.getByRole("list", { name: "Other Releases of Chapter 1" })).toContainText("Read on MANGA Plus");

  const two = chapterRow(page, "Chapter 2");
  await expect(two).toContainText("Official");
  await expect(two).toContainText("Read on MANGA Plus");
  const link = two.getByRole("link", { name: /Chapter 2.*Read on MANGA Plus/ });
  await expect(link).toHaveAttribute("href", `${PLATFORM}2`);
  await expect(link).toHaveAttribute("target", "_blank");

  const popup = page.waitForEvent("popup");
  await link.click();
  expect((await popup).url()).toBe(`${PLATFORM}2`);
  // The app stays on the Title page.
  await expect(page.getByRole("heading", { level: 2, name: "Signal Fire" })).toBeVisible();
});

test("External Releases can't be downloaded: their button says why, and bulk downloads skip them", async ({ page }) => {
  await openSignalFire(page);
  const two = chapterRow(page, "Chapter 2");
  const button = two.getByRole("button", { name: "Download Chapter 2" });
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute("title", "Read on MANGA Plus only, so it can't be downloaded");

  await page.getByRole("button", { name: "Download unread" }).click();
  await expect(chapterRow(page, "Chapter 1").getByText("Downloaded", { exact: true })).toBeVisible();
  await expect(two.getByText(/Downloaded|Downloading|Waiting/)).toHaveCount(0);
  await expect(button).toBeDisabled();
  await expect(chapterRow(page, "Chapter 3").getByRole("button", { name: "Download Chapter 3" })).toBeDisabled();
});

test("at the end of a Chapter the reader links out to a next Chapter read on its platform, and doesn't carry on into it", async ({
  page,
}) => {
  await openSignalFire(page);
  await chapterRow(page, "Chapter 1").getByRole("link", { name: "Chapter 1", exact: true }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();

  const next = page.getByRole("link", { name: "Next Chapter: read on MANGA Plus" });
  await expect(next).toHaveAttribute("href", `${PLATFORM}2`);
  await expect(next).toHaveAttribute("target", "_blank");
  // Going on past the last page stays here rather than leaving for another site.
  await expect(page.getByRole("button", { name: "Next page" })).toBeDisabled();
});

test("opening an External Release's reader address says where to read it", async ({ page }) => {
  await openSignalFire(page);
  const titlePath = new URL(page.url()).pathname;
  await page.goto(`${titlePath}/read/stand-in/signal-3-official`);
  await expect(page.getByText("This Chapter is read on MANGA Plus.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Read on MANGA Plus" })).toHaveAttribute("href", `${PLATFORM}3`);
});
