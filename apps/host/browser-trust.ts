import { createPublicKey, randomBytes, verify } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { atomic } from "./folders.js";

function publicKey(key: string) {
  if (typeof key !== "string" || key.length > 160) throw Error();
  const parsed = createPublicKey({
    key: Buffer.from(key, "base64"),
    format: "der",
    type: "spki",
  });
  if (
    parsed.asymmetricKeyType !== "ec" ||
    parsed.asymmetricKeyDetails?.namedCurve !== "prime256v1"
  )
    throw Error();
  return parsed;
}

export class BrowserTrust {
  private file: string;
  private keys = new Set<string>();
  private challenges = new Map<string, { key: string; expiry: number }>();
  private unreadable = false;
  constructor(data: string) {
    this.file = join(data, "trusted-browsers.json");
    try {
      const keys = JSON.parse(readFileSync(this.file, "utf8"));
      if (!Array.isArray(keys)) throw Error();
      keys.forEach(publicKey);
      this.keys = new Set(keys);
    } catch (e) {
      this.unreadable = (e as NodeJS.ErrnoException).code !== "ENOENT";
    }
  }
  remember(key: string) {
    if (this.unreadable) throw Error();
    if (this.keys.has(key)) return;
    publicKey(key);
    atomic(this.file, [...this.keys, key]);
    this.keys.add(key);
  }
  challenge(key: string) {
    if (!this.keys.has(key)) return;
    const now = Date.now();
    for (const [id, item] of this.challenges)
      if (item.expiry <= now) this.challenges.delete(id);
    if (this.challenges.size >= 256) return;
    const challenge = randomBytes(32).toString("hex");
    this.challenges.set(challenge, { key, expiry: now + 30000 });
    return challenge;
  }
  accept(challenge: string, signature: string) {
    const item = this.challenges.get(challenge);
    this.challenges.delete(challenge);
    if (
      !item ||
      item.expiry <= Date.now() ||
      typeof signature !== "string" ||
      signature.length !== 88
    )
      return false;
    return verify(
      "sha256",
      Buffer.from(challenge),
      { key: publicKey(item.key), dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64"),
    );
  }
  revoke() {
    rmSync(this.file, { force: true });
    this.keys.clear();
    this.challenges.clear();
    this.unreadable = false;
  }
}
