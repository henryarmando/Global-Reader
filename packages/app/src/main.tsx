import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/literata/400.css";
import "@fontsource/literata/600.css";
import "./styles.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import { sendPendingPositions } from "./api";
import { App } from "./App";
import { keepPdfReaderDataForDownloads } from "./downloads/downloads";

registerSW({ immediate: true });
void sendPendingPositions();
void keepPdfReaderDataForDownloads();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
