// Downloads and offline reading, with the stand-in Titles "Harbor Lights",
// "Night Ferry" and "The Cartographer's Letters". Downloads live in each
// browser's own storage, and each test has a server of its own, so every test
// starts with no downloads, nothing read, an empty Library and default preferences.
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./support/own-server";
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
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Search" }).click();
  await page.getByRole("searchbox", { name: "Search" }).fill(name);
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name, exact: true }).click();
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

/** Opens a Chapter of the Title page shown and waits for its Reading Position to be saved. */
async function readChapter(page: Page, chapter: string) {
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await chapterRow(page, chapter).getByRole("link", { name: chapter }).click();
  await saved;
  await page.getByRole("link", { name: "← Night Ferry" }).click();
}

test("downloads every Chapter I haven't read", async ({ page }) => {
  await start(page);
  await openTitle(page, "Night Ferry");
  // Each Chapter is one page, so opening it reads it to the end.
  await readChapter(page, "Chapter 1");
  await expect(chapterRow(page, "Chapter 1").getByText("Read", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Download unread" }).click();
  for (const chapter of ["Chapter 2", "Chapter 3", "Chapter 4", "Chapter 5"]) {
    await expect(chapterRow(page, chapter).getByText("Downloaded", { exact: true })).toBeVisible();
  }
  await expect(chapterRow(page, "Chapter 1").getByRole("button", { name: "Download Chapter 1" })).toBeVisible();
});

test("auto-downloads the next few Chapters of what I'm reading once I turn it on", async ({ page }) => {
  await start(page);
  await page.getByRole("link", { name: "Downloads" }).click();
  const setting = page.getByLabel("Auto-download next Chapters");
  await expect(setting).toHaveValue("0");
  await expect(setting.locator("option:checked")).toHaveText("Off");

  await openTitle(page, "Night Ferry");
  await readChapter(page, "Chapter 2");
  await expect(chapterRow(page, "Chapter 3").getByRole("button", { name: "Download Chapter 3" })).toBeVisible();

  await page.getByRole("link", { name: "Downloads" }).click();
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/preferences") && r.request().method() === "PATCH");
  await setting.selectOption({ label: "Next 2" });
  await saved;
  await openTitle(page, "Night Ferry");
  await readChapter(page, "Chapter 3");
  for (const chapter of ["Chapter 4", "Chapter 5"]) {
    await expect(chapterRow(page, chapter).getByText("Downloaded", { exact: true })).toBeVisible();
  }
  await expect(chapterRow(page, "Chapter 2").getByRole("button", { name: "Download Chapter 2" })).toBeVisible();
});

/** Opens a Title's page and adds it to my Library. */
async function addToLibrary(page: Page, name: string) {
  await openTitle(page, name);
  const toggle = page.getByRole("group", { name: "Library" }).getByRole("button", { name: /Library/ });
  await expect(toggle).toHaveText("Add to Library");
  await toggle.click();
  await expect(toggle).toHaveText("Remove from Library");
}

test("filters my Library to the Titles I have downloaded", async ({ page }) => {
  await start(page);
  for (const name of ["Harbor Lights", "The Cartographer's Letters"]) await addToLibrary(page, name);
  await openTitle(page, "Harbor Lights");
  await chapterRow(page, "Chapter 2").getByRole("button", { name: "Download Chapter 2" }).click();
  await expect(chapterRow(page, "Chapter 2").getByText("Downloaded", { exact: true })).toBeVisible();

  await page.getByRole("link", { name: "Library", exact: true }).click();
  const items = page.getByRole("list", { name: "Library" }).getByRole("listitem");
  await expect(items.filter({ hasText: "The Cartographer's Letters" })).toHaveCount(1);
  await page.getByRole("checkbox", { name: "Downloaded" }).check();
  await expect(items.filter({ hasText: "Harbor Lights" })).toHaveCount(1);
  await expect(items.filter({ hasText: "The Cartographer's Letters" })).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Downloaded" }).uncheck();
  await expect(items.filter({ hasText: "The Cartographer's Letters" })).toHaveCount(1);
});

/** Makes every download on this device name the Title by `titleId`, as one made before its Title joined another would. */
async function keepDownloadsUnder(page: Page, titleId: string) {
  await page.evaluate(
    (titleId) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("global-reader-downloads");
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction("chapters", "readwrite");
          const store = tx.objectStore("chapters");
          const all = store.getAll();
          all.onsuccess = () => {
            for (const record of all.result) store.put({ ...record, titleId });
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    titleId,
  );
}

test("keeps a download in the Downloaded filter after its Title joins another", async ({ page }) => {
  await start(page);
  for (const name of ["The Cartographer's Letters", "Harbor Lights"]) await addToLibrary(page, name);
  const currentId = decodeURIComponent(new URL(page.url()).pathname.split("/")[2]!);
  await chapterRow(page, "Chapter 5").getByRole("button", { name: "Download Chapter 5" }).click();
  await expect(chapterRow(page, "Chapter 5").getByText("Downloaded", { exact: true })).toBeVisible();

  // The download was made under an id that has since joined Harbor Lights; the server knows both.
  await keepDownloadsUnder(page, "harbor-lights-before-it-joined");
  await page.route("**/api/title-ids?*", async (route) => {
    const ids = new URL(route.request().url()).searchParams.getAll("id");
    const titleIds = Object.fromEntries(ids.map((id) => [id, id === "harbor-lights-before-it-joined" ? currentId : id]));
    await route.fulfill({ json: { titleIds } });
  });
  await page.reload();

  await page.getByRole("link", { name: "Library", exact: true }).click();
  await page.getByRole("checkbox", { name: "Downloaded" }).check();
  const items = page.getByRole("list", { name: "Library" }).getByRole("listitem");
  await expect(items.filter({ hasText: "The Cartographer's Letters" })).toHaveCount(0);
  await expect(items.filter({ hasText: "Harbor Lights" })).toHaveCount(1);

  // And its Downloads page link names the Title as it is now.
  await page.getByRole("link", { name: "Downloads" }).click();
  const link = page.getByRole("list", { name: "Downloads of Harbor Lights" }).getByRole("link", { name: "Chapter 5" });
  await expect(link).toHaveAttribute("href", new RegExp(`^/titles/${encodeURIComponent(currentId)}/read/`));
});

test("opens downloads from the Downloads page with no connection and syncs my place once back online", async ({
  page,
  context,
}) => {
  await start(page);
  await openTitle(page, "Harbor Lights");
  await chapterRow(page, "Chapter 4").getByRole("button", { name: "Download Chapter 4" }).click();
  await expect(chapterRow(page, "Chapter 4").getByText("Downloaded", { exact: true })).toBeVisible();

  await goOffline(context);
  await page.reload();
  await page.getByRole("link", { name: "Downloads" }).click();
  await page.getByRole("list", { name: "Downloads of Harbor Lights" }).getByRole("link", { name: "Chapter 4" }).click();
  await expect(page.getByText("Page 1 of 2")).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).click();
  await expect(page.getByText("Page 2 of 2")).toBeVisible();
  await expectPageShown(page, "Page 2");

  const synced = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await context.setOffline(false);
  await synced;
  await page.getByRole("link", { name: "← Harbor Lights" }).click();
  await expect(page.getByRole("link", { name: /Continue reading.*Chapter 4.*page 2/ })).toBeVisible();
});

test("reads a downloaded PDF Chapter with no connection", async ({ page, context }) => {
  await start(page);
  await openTitle(page, "The Cartographer's Letters");
  const row = chapterRow(page, "Chapter 3");
  await row.getByRole("button", { name: "Download Chapter 3" }).click();
  await expect(row.getByText("Downloaded", { exact: true })).toBeVisible();
  const address = await readerAddress(page, "Chapter 3");

  await goOffline(context);
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "Chapter 3" })).toBeVisible();
  await expect(page.getByText(/Page 1 of \d+/)).toBeVisible();
  await expectPageShown(page, "Page 1");
});

// pdf.js's data files: character maps, fonts, image decoders and colour profiles,
// named as pdfjs-dist ships them. A PDF needs some of them, depending on what is in it.
const PDF_READER_DATA = [
  "/pdfjs/cmaps/UniJIS-UCS2-H.bcmap",
  "/pdfjs/standard_fonts/FoxitSerif.pfb",
  "/pdfjs/wasm/openjpeg.wasm",
  "/pdfjs/iccs/CGATS001Compat-v2-micro.icc",
];

/** Which of these files the page can load right now (through the service worker). */
async function loadable(page: Page, paths: string[]): Promise<string[]> {
  return page.evaluate(async (paths) => {
    const ok: string[] = [];
    for (const path of paths) {
      try {
        if ((await fetch(path)).ok) ok.push(path);
      } catch {
        // Not cached, and no connection.
      }
    }
    return ok;
  }, paths);
}

test("leaves the PDF reader's data out of the app install, and keeps it when a PDF Chapter is downloaded", async ({
  page,
  context,
}) => {
  const pdfReaderData: string[] = [];
  context.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/pdfjs/")) pdfReaderData.push(r.url());
  });
  await start(page);
  expect(pdfReaderData).toEqual([]);

  await openTitle(page, "The Cartographer's Letters");
  const row = chapterRow(page, "Chapter 3");
  await row.getByRole("button", { name: "Download Chapter 3" }).click();
  await expect(row.getByText("Downloaded", { exact: true })).toBeVisible();

  await goOffline(context);
  expect(await loadable(page, PDF_READER_DATA)).toEqual(PDF_READER_DATA);
});

/** Forgets the PDF reader's data this browser kept, as a PDF downloaded before the app kept it would find. */
async function forgetPdfReaderData(page: Page) {
  await page.evaluate(() => caches.delete("pdf-reader-data"));
  expect(await page.evaluate(() => caches.has("pdf-reader-data"))).toBe(false);
}

/** The PDF reader's data files this browser keeps, by path. */
async function keptPdfReaderData(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    if (!(await caches.has("pdf-reader-data"))) return [];
    const kept = await (await caches.open("pdf-reader-data")).keys();
    return kept.map((r) => new URL(r.url).pathname).sort();
  });
}

test("keeps the PDF reader's data a PDF used online, and opens that PDF again with no connection", async ({ page, context }) => {
  await start(page);
  await openTitle(page, "The Cartographer's Letters");
  const row = chapterRow(page, "Chapter 3");
  await row.getByRole("button", { name: "Download Chapter 3" }).click();
  await expect(row.getByText("Downloaded", { exact: true })).toBeVisible();
  const address = await readerAddress(page, "Chapter 3");
  await forgetPdfReaderData(page);

  // Reading it online (without starting the app again, which would keep every data file for the
  // download): pdf.js asks for the character maps its Japanese heading needs, through the service worker.
  await row.getByRole("link", { name: "Chapter 3" }).click();
  await expectPageShown(page, "Page 1");
  await expect.poll(() => keptPdfReaderData(page)).not.toEqual([]);
  const used = await keptPdfReaderData(page);
  expect(used).toContain("/pdfjs/cmaps/UniJIS-UCS2-H.bcmap");
  // Only what it used, not every data file (those come with a download, or at the next start).
  expect(used).not.toEqual(expect.arrayContaining(PDF_READER_DATA));

  await goOffline(context);
  expect(await loadable(page, used)).toEqual(used);
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "Chapter 3" })).toBeVisible();
  await expectPageShown(page, "Page 1");
});

test("a PDF Chapter downloaded before the PDF reader's data was kept gets it the next time the app starts", async ({
  page,
  context,
}) => {
  await start(page);
  await openTitle(page, "The Cartographer's Letters");
  const row = chapterRow(page, "Chapter 3");
  await row.getByRole("button", { name: "Download Chapter 3" }).click();
  await expect(row.getByText("Downloaded", { exact: true })).toBeVisible();
  await forgetPdfReaderData(page);

  await page.reload();
  await expect(page.getByRole("heading", { level: 2, name: "The Cartographer's Letters" })).toBeVisible();
  await expect.poll(() => keptPdfReaderData(page)).toEqual(expect.arrayContaining(PDF_READER_DATA));
  await goOffline(context);
  expect(await loadable(page, PDF_READER_DATA)).toEqual(PDF_READER_DATA);
});

test("shows downloaded Titles in the Library and on their Title page with no connection", async ({ page, context }) => {
  await start(page);
  await openTitle(page, "Night Ferry");
  for (const chapter of ["Chapter 4", "Chapter 2"]) {
    await chapterRow(page, chapter).getByRole("button", { name: `Download ${chapter}` }).click();
    await expect(chapterRow(page, chapter).getByText("Downloaded", { exact: true })).toBeVisible();
  }

  await goOffline(context);
  await page.reload();
  await page.getByRole("link", { name: "Library", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: /offline/i })).toBeVisible();
  const downloaded = page.getByRole("list", { name: "Downloaded Titles" }).getByRole("listitem");
  await expect(downloaded).toHaveCount(1);
  await downloaded.getByRole("link", { name: "Night Ferry" }).click();

  await expect(page.getByRole("heading", { level: 2, name: "Night Ferry" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /offline/i })).toBeVisible();
  await expect(page.getByRole("region", { name: "About this Title" })).toContainText("Manga");
  const rows = page.getByRole("list", { name: "Chapter List" }).getByRole("listitem");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Chapter 2");
  await expect(rows.nth(1)).toContainText("Chapter 4");
  await rows.nth(1).getByRole("link", { name: "Chapter 4" }).click();
  await expect(page.getByText("Page 1 of 1")).toBeVisible();
  await expectPageShown(page, "Page 1");
});

test("reads a Chapter delivered as a comic book archive (CBZ), downloads it and reads it with no connection", async ({
  page,
  context,
}) => {
  await start(page);
  await openTitle(page, "Lamplight Gazette");
  const address = await readerAddress(page, "Chapter 1");

  await page.goto(address);
  await expect(page.getByText("Page 1 of 3")).toBeVisible();
  await expectPageShown(page, "Page 1");
  await page.getByRole("button", { name: "Next page" }).click();
  await expectPageShown(page, "Page 2");

  await openTitle(page, "Lamplight Gazette");
  const row = chapterRow(page, "Chapter 1");
  await row.getByRole("button", { name: "Download Chapter 1" }).click();
  await expect(row.getByText("Downloaded", { exact: true })).toBeVisible();

  await goOffline(context);
  await page.goto(address);
  await expect(page.getByRole("heading", { name: "Chapter 1" })).toBeVisible();
  // Every page comes from the download, wherever the Reading Position opens the Chapter.
  const shown = page.getByText(/^Page \d of 3$/);
  await expect(shown).toBeVisible();
  for (let n = Number(/Page (\d)/.exec((await shown.textContent())!)![1]); ; n++) {
    await expectPageShown(page, `Page ${n}`);
    if (n === 3) break;
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText(`Page ${n + 1} of 3`)).toBeVisible();
  }
});
