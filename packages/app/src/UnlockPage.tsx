import { useState, type FormEvent } from "react";
import { UnauthorizedError, unlock } from "./api";

export function UnlockPage({ onUnlocked }: { onUnlocked: () => void }) {
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await unlock(passphrase);
      onUnlocked();
    } catch (e) {
      setError(
        e instanceof UnauthorizedError
          ? "That passphrase didn't work. Try again."
          : "Couldn't reach your server. Check that it's running.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="unlock" onSubmit={submit}>
      <p className="lede">Enter your server passphrase to use this device.</p>
      <label className="field">
        <span>Passphrase</span>
        <input
          type="password"
          autoComplete="current-password"
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
          required
        />
      </label>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy}>
        Unlock
      </button>
    </form>
  );
}
