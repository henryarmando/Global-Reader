import { useState } from "react";
import { storedToken } from "./api";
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
        ) : route.page === "title" ? (
          <TitlePage key={route.listings.join("&")} listings={route.listings} onLocked={lock} />
        ) : (
          <SearchPage onLocked={lock} />
        )}
      </main>
    </div>
  );
}
