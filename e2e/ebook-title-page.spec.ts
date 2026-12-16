// The Title page of a Book or Light Novel: laid out like a book's page in a
// shop or e-reader, with one Read button, rather than a manga's Chapter List.
// Stand-in Titles reserved for these tests: the Book "The Quiet Meridian" (one
// whole-book Release on the stand-in Library and another on the stand-in Press)
// and the Light Novel "The Glass Archive" (five Chapters in two Volumes, no
// cover, Chapter 1 also in Spanish), and the Book "The Salt Ledger" (six editions on
// the stand-in Press, two from 1851 and two from 2001).
import type { Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
import { E2E_PASSPHRASE } from "./support/passphrase";

async function openTitle(page: Page, search: string, name: string) {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill(search);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
}

const readButton = (page: Page) => page.getByRole("link", { name: /^(Read|Continue reading)\b/ });
const chapterRows = (page: Page) => page.getByRole("list", { name: "Chapter List" }).getByRole("listitem");

test("a whole-book Release has one Read button, editions to choose from and no Chapter List", async ({ page }) => {
  await openTitle(page, "quiet meridian", "The Quiet Meridian");

  await expect(page.getByRole("img", { name: "Cover of The Quiet Meridian" })).toBeVisible();
  await expect(page.getByText("by Elsa Brandt")).toBeVisible();
  await expect(page.getByText("A surveyor sent to mark the meridian")).toBeVisible();
  const about = page.getByRole("region", { name: "About this Title" });
  await expect(page.getByText("Book", { exact: true })).toBeVisible();
  for (const fact of ["English", "Completed", "Safe", "Literary Fiction", "Stand-in Library", "Stand-in Press"]) {
    await expect(about).toContainText(fact);
  }

  // Nothing of the manga page's machinery.
  await expect(page.getByRole("list", { name: "Chapter List" })).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Scanlation Group" })).toHaveCount(0);
  await expect(page.getByText("My languages")).toHaveCount(0);
  await expect(page.getByText("No group")).toHaveCount(0);
  await expect(page.getByText("Options")).toHaveCount(0);

  // Two editions, as a small choice.
  const editions = page.getByRole("radiogroup", { name: "Edition" });
  await expect(editions.getByRole("radio")).toHaveCount(2);
  await expect(editions.getByRole("radio", { checked: true })).toHaveCount(1);
  await editions.getByRole("radio", { name: /Stand-in Library · English · 1924/ }).check();

  // Read, by keyboard, then come back to Continue reading with how far I got.
  await expect(readButton(page)).toHaveText("Read");
  await readButton(page).focus();
  await page.keyboard.press("Enter");
  const frame = page.frameLocator('iframe[title="Chapter text"]');
  await expect(frame.getByText("[1.1]", { exact: false })).toBeAttached();
  for (let i = 0; i < 3; i++) {
    const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
    await page.getByRole("button", { name: "Next page" }).click();
    await saved;
  }
  await page.goBack();
  await expect(readButton(page)).toHaveText(/^Continue reading · [1-9]\d?%$/);
  // My Reading Position picks its edition.
  await expect(editions.getByRole("radio", { name: /Stand-in Library/ })).toBeChecked();

  // The other edition starts from its own beginning.
  await editions.getByRole("radio", { name: /Stand-in Press/ }).check();
  await expect(readButton(page)).toHaveText("Read");
  await expect(readButton(page)).toHaveAttribute("href", /stand-in-press\/meridian-press-1-en$/);

  // Download takes the edition chosen.
  await page.getByRole("button", { name: "Download this book" }).click();
  await expect(page.getByText("Downloaded", { exact: true })).toBeVisible();
});

test("an edition with no open file to read says so and leads back to choose another edition", async ({ page }) => {
  await openTitle(page, "quiet meridian", "The Quiet Meridian");
  // The server's answer for an edition whose files are all private or encrypted (as some Open Library scans are).
  await page.route(/\/api\/sources\/stand-in\/releases\/meridian-1-en\/content$/, (route) =>
    route.fulfill({ status: 404, json: { error: "This edition has no open file to read.", noOpenFile: true } }),
  );
  await page.getByRole("radiogroup", { name: "Edition" }).getByRole("radio", { name: /Stand-in Library/ }).check();
  await readButton(page).click();
  await expect(page.getByRole("alert")).toContainText("This edition has no open file to read.");
  await expect(page.getByText("This Chapter couldn't be loaded.")).toHaveCount(0);
  await page.getByRole("link", { name: "Choose another edition" }).click();
  await expect(page.getByRole("radiogroup", { name: "Edition" })).toBeVisible();
});

test("many editions are told apart, newest first, with the rest under More editions", async ({ page }) => {
  await openTitle(page, "salt ledger", "The Salt Ledger");
  const editions = page.getByRole("radiogroup", { name: "Edition" });
  // Same Source, language and year: the edition's own title, else a number, tells them apart.
  await expect(editions.getByRole("radio")).toHaveCount(4);
  await expect(editions.locator("label")).toHaveText([
    "Stand-in Press · The Salt Ledger · English · 2001",
    "Stand-in Press · The Salt Ledger; or, The Tally · English · 2001",
    "Stand-in Press · English · 1991",
    "Stand-in Press · English · 1892",
  ]);
  await expect(editions.getByRole("radio", { checked: true })).toHaveAccessibleName(/The Salt Ledger · English · 2001/);
  await page.getByRole("button", { name: "More editions (2)" }).click();
  await expect(editions.locator("label")).toHaveText([
    "Stand-in Press · The Salt Ledger · English · 2001",
    "Stand-in Press · The Salt Ledger; or, The Tally · English · 2001",
    "Stand-in Press · English · 1991",
    "Stand-in Press · English · 1892",
    "Stand-in Press · English · 1851 (1)",
    "Stand-in Press · English · 1851 (2)",
  ]);

  // Opening the book and coming straight back is no progress to continue from.
  await expect(readButton(page)).toHaveText("Read");
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await readButton(page).click();
  await saved;
  await page.goBack();
  await expect(page.getByRole("heading", { level: 2, name: "The Salt Ledger" })).toBeVisible();
  await expect(readButton(page)).toHaveText("Read");
});

test("a multi-Chapter Light Novel shows its Contents by Volume, with read marks and options tucked away", async ({ page }) => {
  await openTitle(page, "glass archive", "The Glass Archive");

  // No cover from any Source: a typeset one stands in, and no broken image.
  await expect(page.getByRole("img", { name: /Cover of/ })).toHaveCount(0);
  await expect(page.locator(".cover").getByText("The Glass Archive")).toBeVisible();
  await expect(page.getByText("Light Novel", { exact: true })).toBeVisible();

  await expect(page.getByRole("heading", { level: 3, name: "Contents" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 4 })).toHaveText(["Volume 1", "Volume 2"]);
  await expect(chapterRows(page)).toHaveCount(5);
  await expect(chapterRows(page).nth(3)).toContainText("Chapter 4: The Lending Room");
  // No group, Source or date noise on each row.
  const contents = page.getByRole("list", { name: "Chapter List" });
  await expect(contents).not.toContainText("Quillfeather");
  await expect(contents).not.toContainText("Stand-in Library");
  await expect(contents).not.toContainText("2024");

  // The Title also has Spanish, so languages are offered, but only under Options.
  await expect(page.getByRole("group", { name: "My languages" })).toBeHidden();
  await page.getByText("Options", { exact: true }).click();
  await expect(page.getByRole("group", { name: "My languages" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Download unread" })).toBeVisible();

  // Read opens Chapter 1; once read it is marked, and Continue reading names it.
  // The heading shows before the Chapter's text has loaded; the Reading Position
  // is saved only once the text is laid out, so wait for that save before leaving.
  await expect(readButton(page)).toHaveText("Read");
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await readButton(page).click();
  await expect(page.getByRole("heading", { name: /Chapter 1/ })).toBeVisible();
  await saved;
  await page.goBack();
  const first = chapterRows(page).first();
  await expect(first.getByText("Read", { exact: true })).toBeVisible();
  await expect(chapterRows(page).nth(1).getByText("Read", { exact: true })).toHaveCount(0);
  // Chapter 1 was read to its end, so reading goes on with Chapter 2.
  await expect(readButton(page)).toHaveText("Continue reading · Chapter 2");
  await expect(page.getByText("5 Chapters · 1 read")).toBeVisible();
});

test("a Manga keeps its Chapter List page", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
  await page.getByRole("button", { name: "Unlock" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill("magus");
  await page.getByRole("button", { name: "Search" }).click();
  await page
    .getByRole("list", { name: "Titles found" })
    .getByRole("listitem")
    .filter({ hasText: "Manga" })
    .getByRole("link", { name: "The Ancient Magus' Bride" })
    .click();

  await expect(page.getByRole("heading", { level: 3, name: "Chapters" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Contents" })).toHaveCount(0);
  await expect(page.getByRole("group", { name: "My languages" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Scanlation Group" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Sort" })).toBeVisible();
  await expect(chapterRows(page).first()).toContainText("Hearth Scans");
  await expect(page.getByRole("radiogroup", { name: "Edition" })).toHaveCount(0);
});

for (const scheme of ["light", "dark"] as const) {
  test(`the book page fits a phone, with nothing running off the side (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 375, height: 740 });
    for (const [search, name] of [
      ["quiet meridian", "The Quiet Meridian"],
      ["glass archive", "The Glass Archive"],
    ] as const) {
      if (name === "The Quiet Meridian") await openTitle(page, search, name);
      else {
        await page.getByRole("link", { name: "Search", exact: true }).click();
        await page.getByRole("searchbox", { name: "Search" }).fill(search);
        await page.getByRole("button", { name: "Search" }).click();
        await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name, exact: true }).click();
        await page.getByText("Options", { exact: true }).click();
      }
      await expect(readButton(page)).toBeVisible();
      const box = (await readButton(page).boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(375);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
      // The Read button stands out from the page in either scheme.
      const [button, paper] = await readButton(page).evaluate((el) => [
        getComputedStyle(el).backgroundColor,
        getComputedStyle(document.body).backgroundColor,
      ]);
      expect(button).not.toBe(paper);
    }
  });
}
