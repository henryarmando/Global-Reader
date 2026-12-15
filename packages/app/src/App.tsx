import { useState } from "react";
import { storedToken } from "./api";
import { DownloadsPage } from "./downloads/DownloadsPage";
import { LibraryPage } from "./LibraryPage";
import { ReaderPage } from "./ReaderPage";
import { followLink, useRoute } from "./router";
import { SearchPage } from "./SearchPage";
import { TitlePage } from "./TitlePage";
import { UnlockPage } from "./UnlockPage";

export function App() {
  const [unlocked, setUnlocked] = useState(() => storedToken() !== null);
  const route = useRoute();
  const lock = () => setUnlocked(false);
  return (
    <div className="app">
      <header className="app-header">
        <h1>Global Reader</h1>
        {unlocked && (
          <nav aria-label="Main">
            <a href="/" onClick={followLink} aria-current={route.page === "search" ? "page" : undefined}>
              Search
            </a>
            <a href="/library" onClick={followLink} aria-current={route.page === "library" ? "page" : undefined}>
              Library
            </a>
            <a href="/downloads" onClick={followLink} aria-current={route.page === "downloads" ? "page" : undefined}>
              Downloads
            </a>
          </nav>
        )}
      </header>
      <main>
        {!unlocked ? (
          <UnlockPage onUnlocked={() => setUnlocked(true)} />
        ) : route.page === "reader" ? (
          <ReaderPage
            key={`${route.titleId}/${route.sourceId}/${route.releaseId}`}
            titleId={route.titleId}
            release={{ sourceId: route.sourceId, id: route.releaseId }}
            onLocked={lock}
          />
        ) : route.page === "downloads" ? (
          <DownloadsPage onLocked={lock} />
        ) : route.page === "library" ? (
          <LibraryPage onLocked={lock} />
        ) : route.page === "title" ? (
          <TitlePage key={route.titleId} titleId={route.titleId} onLocked={lock} />
        ) : (
          <SearchPage onLocked={lock} />
        )}
      </main>
    </div>
  );
}
