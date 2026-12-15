import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function logIn(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByRole("searchbox", { name: "Search" })).toBeVisible();
}

async function search(page: Page, text: string) {
  await page.getByRole("searchbox", { name: "Search" }).fill(text);
  await page.getByRole("button", { name: "Search" }).click();
}

const results = (page: Page) => page.getByRole("list", { name: "Titles found" }).getByRole("listitem");

test("each result shows its Sources, status and latest Chapter with the Source that has it, and the search reports each Source", async ({ page }) => {
  await logIn(page);
  await search(page, "magus");

  const manga = results(page).filter({ hasText: "Manga" });
  await expect(manga).toContainText("Stand-in Library");
  await expect(manga).toContainText("Ongoing");
  await expect(manga).toContainText("Latest: Chapter 2 on Stand-in Library");
  await expect(results(page).filter({ hasText: "Light Novel" })).toContainText("Completed");
  await expect(page.getByRole("status")).toContainText("Stand-in Library: done");
});

test("narrows a search by Media Type", async ({ page }) => {
  await logIn(page);
  await page.getByLabel("Media Type").selectOption("Light Novel");
  await search(page, "magus");

  await expect(results(page)).toHaveCount(1);
  await expect(results(page)).toContainText("The Silver Yarn");
});

test("hides adult Content Ratings until the synced preference shows them", async ({ page, browser }) => {
  await logIn(page);
  await search(page, "midnight");
  await expect(page.getByText("Nothing found.")).toBeVisible();

  await page.getByLabel("Show Suggestive, Erotica and Pornographic Titles").check();
  await search(page, "midnight");
  await expect(results(page)).toContainText("Midnight Masquerade");

  // Another device sees the same preference.
  const other = await browser.newPage();
  await logIn(other);
  await expect(other.getByLabel("Show Suggestive, Erotica and Pornographic Titles")).toBeChecked();
  await other.getByLabel("Show Suggestive, Erotica and Pornographic Titles").uncheck();
  await other.close();
});
