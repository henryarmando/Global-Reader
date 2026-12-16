// Search results that have nothing readable in my languages, with the stand-in Manga
// "Pagoda Nights" (Vietnamese and French only), "Pagoda Days" (English) and
// "Coral Dragon" (English only on official platforms; see readable-languages.spec.ts).
// Reserves "Pagoda Nights" and "Pagoda Days".
import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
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
  await expect(page.getByRole("status").filter({ hasText: "Stand-in Library" })).toContainText("Stand-in Library: done");
}

const results = (page: Page) => page.getByRole("list", { name: "Titles found" }).getByRole("listitem");
const card = (page: Page, name: string) => results(page).filter({ has: page.getByRole("link", { name, exact: true }) });

test("marks a Title with nothing readable in my languages, after an equally good match I can read", async ({ page }) => {
  await logIn(page);
  await search(page, "pagoda");

  await expect(results(page).getByRole("heading")).toHaveText(["Pagoda Days", "Pagoda Nights"]);
  await expect(card(page, "Pagoda Nights")).toContainText("No English Chapters readable here");
  await expect(card(page, "Pagoda Days")).not.toContainText("readable here");
});

test("marks a Title readable in my languages only on official platforms once its Chapter List has been seen", async ({ page }) => {
  // Official platforms are outside the app: never reach them from tests.
  await page.context().route("https://example.org/**", (route) => route.fulfill({ body: "Official", contentType: "text/plain" }));
  await logIn(page);
  await search(page, "coral dragon");
  // Its Source names English, for the official Chapters, so search can't tell yet.
  await expect(card(page, "Coral Dragon")).not.toContainText("readable here");

  await card(page, "Coral Dragon").getByRole("link", { name: "Coral Dragon", exact: true }).click();
  await expect(page.getByRole("region", { name: "Nothing readable in my languages" })).toBeVisible();
  await page.goBack();
  await search(page, "coral dragon");
  await expect(card(page, "Coral Dragon")).toContainText("No English Chapters readable here");
});
