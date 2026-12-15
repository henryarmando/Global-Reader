// Starts the shared server the browser tests run against (see playwright.config.ts).
import { startServer } from "./server";

await startServer(Number(process.env.PORT));
