import { useState } from "react";
import { storedToken } from "./api";
import { SearchPage } from "./SearchPage";
import { UnlockPage } from "./UnlockPage";

export function App() {
  const [unlocked, setUnlocked] = useState(() => storedToken() !== null);
  return (
    <div className="app">
      <header className="app-header">
        <h1>Global Reader</h1>
      </header>
      <main>
        {unlocked ? (
          <SearchPage onLocked={() => setUnlocked(false)} />
        ) : (
          <UnlockPage onUnlocked={() => setUnlocked(true)} />
        )}
      </main>
    </div>
  );
}
