import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

const sha256 = (text: string) => createHash("sha256").update(text).digest();

/** One passphrase unlocks the server; each device then keeps a long-lived token. */
export class DeviceTokens {
  readonly #db: DatabaseSync;
  readonly #passphraseHash: Buffer;

  constructor(db: DatabaseSync, passphrase: string) {
    if (!passphrase) throw new Error("a passphrase is required");
    this.#db = db;
    this.#passphraseHash = sha256(passphrase);
  }

  /** Returns a new device token, or undefined if the passphrase is wrong. */
  issue(passphrase: string): string | undefined {
    if (!timingSafeEqual(sha256(passphrase), this.#passphraseHash)) return undefined;
    const token = randomBytes(32).toString("base64url");
    this.#db
      .prepare("INSERT INTO device_tokens (token_hash, created_at) VALUES (?, ?)")
      .run(sha256(token).toString("hex"), new Date().toISOString());
    return token;
  }

  isValid(token: string): boolean {
    const row = this.#db
      .prepare("SELECT 1 FROM device_tokens WHERE token_hash = ?")
      .get(sha256(token).toString("hex"));
    return row !== undefined;
  }
}
