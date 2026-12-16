// pdf.js's data files (character maps, fonts, image decoders, colour profiles) are
// not part of the app's offline install: about 4 MB that most readers never need.
// The service worker keeps each one the first time the PDF reader asks for it
// (vite.config.ts), and downloading a PDF Chapter keeps all of them, so it opens
// with no connection whatever is in it. The app also keeps them as it starts while
// a PDF Chapter is downloaded (keepPdfReaderDataForDownloads), for PDFs downloaded
// before it did, or after the browser dropped them.

/** Where the data files are served from; see vite.config.ts and pdf-document.ts. */
export const PDF_READER_DATA_PATH = "/pdfjs/";
/** The list of every data file, written into the build by vite.config.ts. */
export const PDF_READER_DATA_LIST = "files.json";
/** The service worker cache holding the data files. */
export const PDF_READER_DATA_CACHE = "pdf-reader-data";

/** Keeps every pdf.js data file in this browser, fetching those it doesn't have yet. */
export async function keepPdfReaderData(): Promise<void> {
  if (typeof caches === "undefined") return;
  const res = await fetch(PDF_READER_DATA_PATH + PDF_READER_DATA_LIST);
  if (!res.ok) throw new Error(`The PDF reader's data list answered ${res.status}.`);
  const files = (await res.json()) as string[];
  const cache = await caches.open(PDF_READER_DATA_CACHE);
  const missing: string[] = [];
  for (const file of files) {
    const url = PDF_READER_DATA_PATH + file;
    if (!(await cache.match(url))) missing.push(url);
  }
  await cache.addAll(missing);
}
