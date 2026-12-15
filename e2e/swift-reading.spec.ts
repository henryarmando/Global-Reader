// Swift Reading: a Text Chapter flashed one word or one sentence at a time at
// the pace I set, silently, in a panel over the blurred reader. Uses the
// stand-in Book "Crossing at Dusk" (plain-text Chapters 1 "Crossing" and
// 2 "Fog"; their opening and closing sentences are fixed, see
// packages/server/src/connectors/stand-in/dusk-crossing.ts). Time in the page
// is a controllable clock, so pace and pauses are checked exactly.
import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSPHRASE } from "./support/passphrase";

test.use({ viewport: { width: 1000, height: 800 } });

// Each test's clock starts a day after the previous one's, so the Reading
// Positions it saves are always the newest.
let clockTime = Date.now();

/** Installs a controllable clock; time runs normally until `stopTime`. */
async function installClock(page: Page) {
  clockTime += 24 * 3_600_000;
  await page.clock.install({ time: clockTime });
}

/** Stops the page's time: from now on it moves only by `page.clock.runFor`. */
async function stopTime(page: Page) {
  clockTime += 3_600_000;
  await page.clock.pauseAt(clockTime);
}

async function openCrossing(page: Page) {
  await page.goto("/");
  if (await page.getByLabel("Passphrase").isVisible()) {
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
  }
  await page.getByRole("searchbox", { name: "Search" }).fill("crossing dusk");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "Crossing at Dusk" }).click();
  await expect(page.getByRole("heading", { level: 2, name: "Crossing at Dusk" })).toBeVisible();
}

async function openChapter(page: Page, name: string) {
  await openCrossing(page);
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name }).click();
  await expect(text(page).getByText("[1.2]", { exact: false }).or(text(page).getByText("[2.2]", { exact: false }))).toBeAttached();
}

const text = (page: Page) => page.frameLocator('iframe[title="Chapter text"]');
const panel = (page: Page) => page.getByRole("dialog", { name: "Swift Reading" });
const shown = (page: Page) => panel(page).getByRole("marquee", { name: "Now showing" });

/** What the panel shows now, as plain text. */
async function showing(page: Page): Promise<string> {
  return ((await shown(page).textContent()) ?? "").trim();
}

/** Lets `ms` of page time pass, then reads what the panel shows. */
async function after(page: Page, ms: number): Promise<string> {
  await page.clock.runFor(ms);
  return showing(page);
}

test("flashes a Text Chapter word by word at my pace, in a panel over the blurred reader", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);

  await page.getByRole("button", { name: "Swift Reading" }).click();
  await expect(panel(page)).toBeVisible();
  const filter = await page.locator('iframe[title="Chapter text"]').evaluate((frame) => {
    let filters = "";
    for (let e: Element | null = frame; e; e = e.parentElement) filters += getComputedStyle(e).filter;
    return filters;
  });
  expect(filter).toContain("blur");

  // 300 words per minute by default: a word every 200 ms.
  await expect(shown(page)).toHaveText("The");
  expect(await after(page, 199)).toBe("The");
  expect(await after(page, 1)).toBe("ferry");
  expect(await after(page, 200)).toBe("left");
  expect(await after(page, 200)).toBe("at");
});

test("opens already showing the first word, never blank", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  // What the panel shows the moment it is on the page, before the browser does anything else.
  const firstSeen = await page.evaluate(async () => {
    [...document.querySelectorAll("button")].find((b) => b.textContent === "Swift Reading")!.click();
    while (!document.querySelector('[aria-label="Now showing"]')) await Promise.resolve();
    return document.querySelector('[aria-label="Now showing"]')!.textContent;
  });
  // Time is stopped, so it still shows that word.
  await expect(shown(page)).not.toHaveText("");
  expect(firstSeen).toBe(await showing(page));
});

test("is offered only on Text Chapters", async ({ page }) => {
  await page.goto("/");
  if (await page.getByLabel("Passphrase").isVisible()) {
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
  }
  await page.getByRole("searchbox", { name: "Search" }).fill("paper lanterns");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "Paper Lanterns" }).click();
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name: /Chapter 2/ }).click();
  await expect(page.getByRole("img", { name: /Page 1/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Swift Reading" })).toHaveCount(0);
});

test("highlights a focus letter slightly left of each word's centre, always at the same spot", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();

  const focus = shown(page).locator("mark");
  const centreOf = async () => {
    const box = (await focus.boundingBox())!;
    return box.x + box.width / 2;
  };
  await expect(shown(page)).toHaveText("The");
  await expect(focus).toHaveText("T");
  const spot = await centreOf();

  await page.clock.runFor(200);
  await expect(shown(page)).toHaveText("ferry");
  await expect(focus).toHaveText("e");
  expect(Math.abs((await centreOf()) - spot)).toBeLessThan(2);

  await page.clock.runFor(200 * 3);
  await expect(shown(page)).toHaveText("dawn.");
  await expect(focus).toHaveText("a"); // the full stop doesn't count
  await page.clock.runFor(200 * 3);
  await expect(shown(page)).toHaveText("counted");
  await expect(focus).toHaveText("u");
  expect(Math.abs((await centreOf()) - spot)).toBeLessThan(2);
});

test("pauses a little longer at the end of each sentence", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();

  // "The ferry left at dawn." at 200 ms a word: "dawn." shows at 800 ms and stays an extra word's time.
  expect(await after(page, 800)).toBe("dawn.");
  expect(await after(page, 399)).toBe("dawn.");
  expect(await after(page, 1)).toBe("Mara");
  // "Mara counted seven gulls on the rail!" ends with "!", and pauses too.
  expect(await after(page, 200 * 6)).toBe("rail!");
  expect(await after(page, 399)).toBe("rail!");
  expect(await after(page, 1)).toBe("Nobody");
});

test("pauses, goes back a sentence and skips ahead, from buttons or keys", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();
  expect(await after(page, 1400)).toBe("counted"); // four words, "dawn." for 400 ms, "Mara"

  await panel(page).getByRole("button", { name: "Pause" }).click();
  expect(await after(page, 5000)).toBe("counted");
  await panel(page).getByRole("button", { name: "Resume" }).click();
  expect(await after(page, 200)).toBe("seven");

  // Back to the start of this sentence, then once more to the sentence before.
  await panel(page).getByRole("button", { name: "Back a sentence" }).click();
  await expect(shown(page)).toHaveText("Mara");
  await panel(page).getByRole("button", { name: "Back a sentence" }).click();
  await expect(shown(page)).toHaveText("The");
  expect(await after(page, 200)).toBe("ferry");

  await panel(page).getByRole("button", { name: "Skip ahead" }).click();
  await expect(shown(page)).toHaveText("Mara");
  await panel(page).getByRole("button", { name: "Skip ahead" }).click();
  await expect(shown(page)).toHaveText("Nobody");

  // The same from the keyboard, once focus is off the buttons.
  await shown(page).click();
  await page.keyboard.press("Space");
  await expect(panel(page).getByRole("button", { name: "Resume" })).toBeVisible();
  expect(await after(page, 5000)).toBe("Nobody");
  await page.keyboard.press("ArrowLeft");
  await expect(shown(page)).toHaveText("Mara");
  await page.keyboard.press("ArrowRight");
  await expect(shown(page)).toHaveText("Nobody");
  await page.keyboard.press("Space");
  expect(await after(page, 200)).toBe("spoke.");
});

test("shows whole sentences at my pace, from 100 to 1,000 words per minute, remembered on my other devices", async ({ page, browser }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();
  await panel(page).getByRole("button", { name: "Pause" }).click();

  const pace = panel(page).getByRole("slider", { name: "Pace" });
  await expect(pace).toHaveAttribute("min", "100");
  await expect(pace).toHaveAttribute("max", "1000");
  await pace.fill("600"); // 100 ms a word
  await expect(panel(page).getByText("600 words per minute")).toBeVisible();
  const saved = page.waitForResponse((r) => r.url().includes("/api/preferences") && r.request().method() === "PATCH");
  await panel(page).getByRole("radio", { name: "Sentence" }).check();
  await saved;

  await expect(shown(page)).toHaveText("The ferry left at dawn.");
  await panel(page).getByRole("button", { name: "Resume" }).click();
  // Five words and the pause at its end: 600 ms.
  expect(await after(page, 599)).toBe("The ferry left at dawn.");
  expect(await after(page, 1)).toBe("Mara counted seven gulls on the rail!");
  expect(await after(page, 800)).toBe("Nobody spoke.");

  // The slider's ends: 1,000 and 100 words per minute.
  await pace.press("End");
  await expect(panel(page).getByText("1000 words per minute")).toBeVisible();
  await pace.press("Home");
  await expect(panel(page).getByText("100 words per minute")).toBeVisible();
  await pace.fill("700");
  await expect(panel(page).getByText("700 words per minute")).toBeVisible();

  const otherDevice = await browser.newContext({ viewport: { width: 800, height: 900 } });
  const other = await otherDevice.newPage();
  await openChapter(other, "Chapter 1: Crossing");
  await other.getByRole("button", { name: "Swift Reading" }).click();
  await expect(panel(other).getByRole("radio", { name: "Sentence" })).toBeChecked();
  await expect(panel(other).getByRole("slider", { name: "Pace" })).toHaveValue("700");
  await otherDevice.close();

  // Back to the defaults for the tests that follow.
  await panel(page).getByRole("radio", { name: "Word" }).check();
  const reset = page.waitForResponse((r) => r.url().includes("/api/preferences") && r.request().method() === "PATCH");
  await pace.fill("300");
  await reset;
});

/** The text of the paragraphs I can see in the reader now, as one line. */
function visibleText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="Chapter text"]')!;
    const view = frame.contentWindow!;
    return [...frame.contentDocument!.querySelectorAll("p")]
      .filter((p) => [...p.getClientRects()].some((r) => r.right > 1 && r.left < view.innerWidth - 1 && r.bottom > 1 && r.top < view.innerHeight - 1))
      .map((p) => p.textContent ?? "")
      .join(" ")
      .replace(/\s+/g, " ");
  });
}

/** The next three words Swift Reading shows (word mode, 300 words per minute), as one line. */
async function nextThreeWords(page: Page): Promise<string> {
  const words = [await showing(page)];
  while (words.length < 3) words.push(await after(page, /[.!?]$/.test(words.at(-1)!) ? 400 : 200));
  return words.join(" ");
}

const status = (page: Page) => page.getByRole("status", { name: "Where I am" });

async function andSaved(page: Page, action: () => Promise<void>) {
  const saved = page.waitForResponse((r) => r.url().includes("/reading-position") && r.request().method() === "PUT");
  await action();
  await saved;
}

test("starts at my Reading Position, and stopping moves my Reading Position to where I stopped", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  // From the first page, wherever an earlier run of this test stopped.
  await expect(status(page)).toHaveText(/Page \d+ of \d+/);
  const previousPage = page.getByRole("button", { name: "Previous page" });
  while (await previousPage.isEnabled()) await andSaved(page, () => previousPage.click());
  for (let i = 0; i < 2; i++) await andSaved(page, () => page.getByRole("button", { name: "Next page" }).click());
  await expect(status(page)).toHaveText(/Page 3 of/);
  await stopTime(page);

  await page.getByRole("button", { name: "Swift Reading" }).click();
  const first = await nextThreeWords(page);
  expect(first).not.toContain("ferry left");
  expect(await visibleText(page)).toContain(first);

  for (let i = 0; i < 40; i++) await panel(page).getByRole("button", { name: "Skip ahead" }).click();
  const later = await nextThreeWords(page);
  await andSaved(page, () => panel(page).getByRole("button", { name: "Stop" }).click());
  await expect(panel(page)).toHaveCount(0);
  await expect(status(page)).not.toHaveText(/Page 3 of/);
  expect(await visibleText(page)).toContain(later);
  const stoppedAt = await status(page).textContent();

  await page.reload();
  await expect(text(page).getByText("[1.2]", { exact: false })).toBeAttached();
  await expect(status(page)).toHaveText(stoppedAt!);
  expect(await visibleText(page)).toContain(later);
});

test("goes on into the next Chapter, and stopping there opens it in the reader", async ({ page }) => {
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  const nextPage = page.getByRole("button", { name: "Next page" });
  const toLastPage = async () => {
    await expect(status(page)).toHaveText(/Page \d+ of \d+/);
    while (await nextPage.isEnabled()) await nextPage.click();
  };
  await toLastPage();
  await stopTime(page);

  await page.getByRole("button", { name: "Swift Reading" }).click();
  await expect(panel(page).getByText("Chapter 1: Crossing")).toBeVisible();
  const skip = panel(page).getByRole("button", { name: "Skip ahead" });
  // Skip to the last sentence, "The bell rang twice.", then let it play out.
  for (let i = 0; i < 80 && (await after(page, 200)) !== "bell"; i++) await skip.click();
  expect(await showing(page)).toBe("bell");
  expect(await after(page, 200)).toBe("rang");
  expect(await after(page, 200)).toBe("twice.");
  await page.clock.runFor(400);
  await expect(panel(page).getByText("Chapter 2: Fog")).toBeVisible();
  await expect(shown(page)).toHaveText("Fog");
  expect(await after(page, 200)).toBe("lay");

  await panel(page).getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2: Fog" })).toBeVisible();
  await expect(text(page).getByText("[2.2]", { exact: false })).toBeAttached();
  await expect(status(page)).toHaveText(/Page 1 of/);

  // The Chapter it read to the end is marked read.
  await page.getByRole("link", { name: "Crossing at Dusk" }).click();
  const row = (name: string) => page.getByRole("list", { name: "Chapter List" }).getByRole("listitem").filter({ hasText: name });
  await expect(row("Chapter 1").getByText("Read", { exact: true })).toBeVisible();
  await expect(row("Chapter 2").getByText("Read", { exact: true })).toHaveCount(0);

  // At the end of the last Chapter it says so and stops.
  await row("Chapter 2").getByRole("link", { name: /Chapter 2/ }).click();
  await toLastPage();
  await page.getByRole("button", { name: "Swift Reading" }).click();
  for (let i = 0; i < 80 && (await skip.isEnabled()); i++) await skip.click();
  await expect(panel(page).getByText("There is no next Chapter to read on into.")).toBeVisible();
  await expect(shown(page)).toHaveText("");
});

test("goes on into a downloaded next Chapter with no connection", async ({ page, context }) => {
  await installClock(page);
  // The app shell works offline once the service worker controls the page.
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await openCrossing(page);
  const row = (name: string) => page.getByRole("list", { name: "Chapter List" }).getByRole("listitem").filter({ hasText: name });
  for (const chapter of ["Chapter 1", "Chapter 2"]) {
    await row(chapter).getByRole("button", { name: /^Download Chapter/ }).click();
    await expect(row(chapter).getByText("Downloaded", { exact: true })).toBeVisible();
  }
  const chapterOne = (await row("Chapter 1").getByRole("link", { name: /Chapter 1/ }).getAttribute("href"))!;

  await context.setOffline(true);
  await page.goto(chapterOne);
  await expect(text(page).getByText("[1.2]", { exact: false })).toBeAttached();
  await expect(status(page)).toHaveText(/Page \d+ of \d+/);
  const nextPage = page.getByRole("button", { name: "Next page" });
  while (await nextPage.isEnabled()) await nextPage.click();
  await stopTime(page);

  await page.getByRole("button", { name: "Swift Reading" }).click();
  await expect(panel(page).getByText("Chapter 1: Crossing")).toBeVisible();
  const skip = panel(page).getByRole("button", { name: "Skip ahead" });
  for (let i = 0; i < 80 && (await after(page, 200)) !== "bell"; i++) await skip.click();
  expect(await after(page, 200)).toBe("rang");
  expect(await after(page, 200)).toBe("twice.");
  await page.clock.runFor(400);
  await expect(panel(page).getByText("Chapter 2: Fog")).toBeVisible();
  await expect(shown(page)).toHaveText("Fog");
  expect(await after(page, 200)).toBe("lay");

  // Stopping well into Chapter 2 opens it there, still with no connection.
  for (let i = 0; i < 40; i++) await skip.click();
  const later = await nextThreeWords(page);
  await panel(page).getByRole("button", { name: "Stop" }).click();
  await expect(page.getByRole("heading", { name: "Chapter 2: Fog" })).toBeVisible();
  await expect(text(page).getByText("[2.2]", { exact: false })).toBeAttached();
  await expect(status(page)).toHaveText(/Page \d+ of/);
  await expect(status(page)).not.toHaveText(/Page 1 of/);
  expect(await visibleText(page)).toContain(later);
});

test("never makes a sound", async ({ page }) => {
  await page.addInitScript(() => {
    const heard: string[] = [];
    (window as unknown as { heard: string[] }).heard = heard;
    if ("speechSynthesis" in window) window.speechSynthesis.speak = () => void heard.push("speech");
    HTMLMediaElement.prototype.play = function () {
      heard.push("media");
      return Promise.resolve();
    };
    for (const name of ["AudioContext", "webkitAudioContext", "OfflineAudioContext"] as const) {
      if (name in window) (window as unknown as Record<string, unknown>)[name] = class { constructor() { heard.push(name); } };
    }
  });
  await installClock(page);
  await openChapter(page, "Chapter 1: Crossing");
  await stopTime(page);
  await page.getByRole("button", { name: "Swift Reading" }).click();
  await page.clock.runFor(10_000);
  await panel(page).getByRole("radio", { name: "Sentence" }).check();
  await page.clock.runFor(10_000);
  await panel(page).getByRole("radio", { name: "Word" }).check();

  expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([]);
  await expect(page.locator("audio, video")).toHaveCount(0);
  // Not a live region either, so a screen reader doesn't read each word aloud.
  await expect(shown(page)).not.toHaveAttribute("aria-live", /polite|assertive/);
  expect(await shown(page).evaluate((e) => e.closest("[aria-live='polite'], [aria-live='assertive']"))).toBeNull();
});

test("reads a PDF with selectable text from the page I'm on, and never a scanned one", async ({ page }) => {
  await installClock(page);
  await page.goto("/");
  if (await page.getByLabel("Passphrase").isVisible()) {
    await page.getByLabel("Passphrase").fill(E2E_PASSPHRASE);
    await page.getByRole("button", { name: "Unlock" }).click();
  }
  await page.getByRole("searchbox", { name: "Search" }).fill("harbour pilot");
  await page.getByRole("button", { name: "Search" }).click();
  await page.getByRole("list", { name: "Titles found" }).getByRole("link", { name: "The Harbour Pilot's Notebook" }).click();
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name: "Chapter 1: Soundings" }).click();
  // Wherever the PDF opens (other tests read it too), go to page 2.
  await expect(page.getByText(/Page \d of 3/)).toBeVisible();
  if (await page.getByText(/Page 1 of 3/).isVisible()) await andSaved(page, () => page.getByRole("button", { name: "Next page" }).click());
  if (await page.getByText(/Page 3 of 3/).isVisible()) await andSaved(page, () => page.getByRole("button", { name: "Previous page" }).click());
  await expect(page.getByText(/Page 2 of 3/)).toBeVisible();
  await stopTime(page);

  // Lines are marked "[p2.1]" for page 2, line 1.
  await page.getByRole("button", { name: "Swift Reading" }).click();
  await expect(panel(page).getByText("Chapter 1: Soundings")).toBeVisible();
  const words: string[] = [];
  for (let i = 0; i < 12; i++) words.push(await after(page, i === 0 ? 0 : /[.!?]$/.test(words.at(-1)!) ? 400 : 200));
  expect(words).toContain("[p2.1]");
  expect(words.join(" ")).not.toContain("[p1.");

  // Stopping on page 3 opens the PDF there.
  for (let i = 0; i < 40 && !/^\[p3\./.test(await showing(page)); i++) await panel(page).getByRole("button", { name: "Skip ahead" }).click();
  await expect(shown(page)).toHaveText(/^\[p3\./);
  await panel(page).getByRole("button", { name: "Stop" }).click();
  await expect(panel(page)).toHaveCount(0);
  await expect(page.getByText(/Page 3 of 3/)).toBeVisible();

  await page.getByRole("link", { name: "The Harbour Pilot's Notebook" }).click();
  await page.getByRole("list", { name: "Chapter List" }).getByRole("link", { name: "Chapter 2: Old Charts" }).click();
  await expect(page.getByText(/Page 1 of 2/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Swift Reading" })).toHaveCount(0);
});
