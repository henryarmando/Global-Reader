// The app's only way to reach the server. Holds this device's token.
import type { Listing, MediaType } from "@global-reader/domain";

const TOKEN_KEY = "global-reader.device-token";

export class UnauthorizedError extends Error {
  constructor() {
    super("This device needs to be unlocked with the passphrase.");
    this.name = "UnauthorizedError";
  }
}

export function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function forgetToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage unavailable: nothing to forget.
  }
}

/** Exchanges the passphrase for a device token and remembers it. */
export async function unlock(passphrase: string): Promise<string> {
  const res = await fetch("/api/session", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ passphrase }),
  });
  if (res.status === 401) throw new UnauthorizedError();
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  const { token } = (await res.json()) as { token: string };
  localStorage.setItem(TOKEN_KEY, token);
  return token;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = storedToken();
  const res = await fetch(path, {
    ...init,
    headers: { ...init.headers, ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  if (res.status === 401) {
    forgetToken();
    throw new UnauthorizedError();
  }
  if (!res.ok) throw new Error(`The server answered ${res.status}.`);
  return (await res.json()) as T;
}

export async function search(text: string, mediaTypes: MediaType[] = []): Promise<Listing[]> {
  const params = new URLSearchParams({ q: text });
  for (const type of mediaTypes) params.append("mediaType", type);
  const { listings } = await call<{ listings: Listing[] }>(`/api/search?${params}`);
  return listings;
}
