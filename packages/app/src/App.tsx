import { useState } from "react";
import { storedToken } from "./api";
import { ReaderPage } from "./ReaderPage";
import { useRoute } from "./router";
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
        ) : route.page === "title" ? (
          <TitlePage key={route.titleId} titleId={route.titleId} onLocked={lock} />
        ) : (
          <SearchPage onLocked={lock} />
        )}
      </main>
    </div>
  );
}
