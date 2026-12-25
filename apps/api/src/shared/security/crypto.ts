import crypto from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const VERSION_PREFIX = "v1";
const DEV_FALLBACK_SEED = "aeroshield-dev-only-key-do-not-use-in-production";

let warnedFallback = false;

function resolveEncryptionKey(overrideKey?: string): Buffer {
  const raw = (overrideKey ?? process.env.AEROSHIELD_ENCRYPTION_KEY ?? "").trim();
  if (raw && !raw.includes("REPLACE_WITH") && !raw.includes("PASTE_YOUR")) {
    return crypto.createHash("sha256").update(raw).digest();
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "AEROSHIELD_ENCRYPTION_KEY is required in production to protect sensitive AeroShield records.",
    );
  }
  if (!warnedFallback && process.env.NODE_ENV !== "test") {
    warnedFallback = true;
    console.warn(
      "[AeroShield crypto] AEROSHIELD_ENCRYPTION_KEY is unset; using non-production fallback key.",
    );
  }
  return crypto.createHash("sha256").update(DEV_FALLBACK_SEED).digest();
}

/**
 * Encrypts sensitive plaintext (trusted-contact phone/email, companion full name)
 * using AES-256-GCM. Format: `v1:<iv_b64url>:<tag_b64url>:<ciphertext_b64url>`.
 */
export function encryptSensitiveText(plaintext: string, keyOverride?: string): string {
  const key = resolveEncryptionKey(keyOverride);
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${VERSION_PREFIX}:${iv.toString("base64url")}:${tag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSensitiveText(ciphertext: string, keyOverride?: string): string {
  const parts = ciphertext.split(":");
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error("Invalid AeroShield encrypted payload format.");
  }
  const key = resolveEncryptionKey(keyOverride);
  const iv = Buffer.from(parts[1]!, "base64url");
  const tag = Buffer.from(parts[2]!, "base64url");
  const data = Buffer.from(parts[3]!, "base64url");
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

/**
 * Masks an email address without exposing the full local part.
 * Example: "asha.mehta@example.com" -> "as***@example.com"
 */
export function maskEmailAddress(email: string | null | undefined): string {
  const cleaned = (email ?? "").trim();
  if (!cleaned) return "";
  const atIdx = cleaned.indexOf("@");
  if (atIdx <= 0) return "***";
  const local = cleaned.slice(0, atIdx);
  const domain = cleaned.slice(atIdx);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***${domain}`;
}
