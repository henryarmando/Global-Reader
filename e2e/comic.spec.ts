// Comics: Western comics, image-based and read left-to-right. Uses the stand-in
// Comic "The Clockwork Courier" (two Chapters, no Scanlation Group), reserved for this spec.
import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function unlock(page: Page) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
}

test("search narrows to Comics, and a Comic has a Chapter List and reads left-to-right in the image reader", async ({ page }) => {
  await unlock(page);
  await page.getByRole("searchbox", { name: "Search" }).fill("courier");
  await page.getByLabel("Media Type").selectOption("Comic");
  await page.getByRole("button", { name: "Search" }).click();
  const results = page.getByRole("list", { name: "Titles found" }).getByRole("listitem");
  await expect(results).toHaveCount(1);
  await expect(results).toContainText("Comic");
  await results.getByRole("link", { name: "The Clockwork Courier" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "The Clockwork Courier" })).toBeVisible();
  await expect(page.getByRole("region", { name: "About this Title" })).toContainText("Comic");
  const rows = page.getByRole("list", { name: "Chapter List" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await rows.first().getByRole("link", { name: "Chapter 1: Wound at Midnight" }).click();

  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  await expect(page.getByLabel("Page order")).toHaveValue("ltr");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("Page 2 of 3")).toBeVisible();
});

test("the Library filters by the Comic Media Type", async ({ page }) => {
  await unlock(page);
  await page.getByRole("searchbox", { name: "Search" }).fill("courier");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "The Clockwork Courier" }).click();
  await page.getByRole("button", { name: "Add to Library" }).click();
  await expect(page.getByRole("button", { name: "Remove from Library" })).toBeVisible();
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Library" }).click();

  const filters = page.getByRole("group", { name: "Filter" });
  await filters.getByRole("combobox", { name: "Media Type" }).selectOption("Comic");
  await expect(page.getByRole("link", { name: "The Clockwork Courier" })).toBeVisible();
  await filters.getByRole("combobox", { name: "Media Type" }).selectOption("Manga");
  await expect(page.getByRole("link", { name: "The Clockwork Courier" })).toHaveCount(0);
});
