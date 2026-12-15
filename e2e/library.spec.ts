import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSPHRASE } from "./support/passphrase";

// Uses the stand-in Manga "Kettle Hill", which no other spec touches.

async function unlockAndSearch(page: Page, text: string) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill(text);
  await page.getByRole("button", { name: "Search" }).click();
}

const kettleResult = (page: Page) =>
  page.getByRole("list", { name: "Results" }).getByRole("listitem").filter({ hasText: "Kettle Hill" });
const libraryEntries = (page: Page) => page.getByRole("list", { name: "Library" }).getByRole("listitem");
const continueEntries = (page: Page) => page.getByRole("list", { name: "Continue reading" }).getByRole("listitem");

async function openLibrary(page: Page) {
  await page.getByRole("navigation").getByRole("link", { name: "Library" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Library" })).toBeVisible();
}

test("adds a Title from search results, sets its Reading Status and filters the Library", async ({ page }) => {
  await unlockAndSearch(page, "kettle");
  await kettleResult(page).getByRole("button", { name: "Add to Library" }).click();
  await expect(kettleResult(page).getByRole("button", { name: "Remove from Library" })).toBeVisible();

  await openLibrary(page);
  const kettle = libraryEntries(page).filter({ hasText: "Kettle Hill" });
  await expect(kettle).toHaveCount(1);
  const status = kettle.getByRole("combobox", { name: "Reading Status" });
  await expect(status).toHaveValue("Plan to Read");
  await status.selectOption("On Hold");

  // The Library comes from the server, so a reload keeps it.
  await page.reload();
  await expect(libraryEntries(page).filter({ hasText: "Kettle Hill" }).getByRole("combobox", { name: "Reading Status" })).toHaveValue("On Hold");

  const filters = page.getByRole("group", { name: "Filter" });
  await filters.getByRole("combobox", { name: "Media Type" }).selectOption("Book");
  await expect(libraryEntries(page).filter({ hasText: "Kettle Hill" })).toHaveCount(0);
  await filters.getByRole("combobox", { name: "Media Type" }).selectOption("Manga");
  await expect(libraryEntries(page).filter({ hasText: "Kettle Hill" })).toHaveCount(1);
  await filters.getByRole("combobox", { name: "Reading Status" }).selectOption("Completed");
  await expect(libraryEntries(page).filter({ hasText: "Kettle Hill" })).toHaveCount(0);
  await filters.getByRole("combobox", { name: "Reading Status" }).selectOption("On Hold");
  await expect(libraryEntries(page).filter({ hasText: "Kettle Hill" })).toHaveCount(1);

  // Removing it from search results takes it out of the Library.
  await page.getByRole("navigation").getByRole("link", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("kettle");
  await page.getByRole("button", { name: "Search" }).click();
  await kettleResult(page).getByRole("button", { name: "Remove from Library" }).click();
  await expect(kettleResult(page).getByRole("button", { name: "Add to Library" })).toBeVisible();
  await openLibrary(page);
  await expect(libraryEntries(page).filter({ hasText: "Kettle Hill" })).toHaveCount(0);
});

test("continues reading a Reading Title at my Reading Position, added from its Title page", async ({ page }) => {
  await unlockAndSearch(page, "kettle");
  await kettleResult(page).getByRole("link", { name: "Kettle Hill" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Kettle Hill" })).toBeVisible();

  await page.getByRole("button", { name: "Add to Library" }).click();
  await page.getByRole("combobox", { name: "Reading Status" }).selectOption("Reading");

  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name: "Chapter 1" }).click();
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await page.getByRole("button", { name: "Next page" }).click();
  await saved;

  await openLibrary(page);
  const kettle = continueEntries(page).filter({ hasText: "Kettle Hill" });
  await expect(kettle).toContainText("Chapter 1, page 2");
  await kettle.getByRole("link", { name: /Continue/ }).click();
  await expect(page.getByText("Page 2 of 3")).toBeVisible();

  // Removing it on its Title page takes it out of Continue reading.
  await page.goBack();
  await openLibrary(page);
  await continueEntries(page).filter({ hasText: "Kettle Hill" }).getByRole("link", { name: "Kettle Hill" }).click();
  await page.getByRole("button", { name: "Remove from Library" }).click();
  await expect(page.getByRole("button", { name: "Add to Library" })).toBeVisible();
  await openLibrary(page);
  await expect(page.getByText("Kettle Hill")).toHaveCount(0);
});
