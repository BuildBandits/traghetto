import { describe, expect, it } from "vitest";
import {
  base64UrlDecode,
  base64UrlEncode,
  createPkcePair,
  pkceChallenge,
  createSecretBox,
  randomToken,
  secretEquals,
  sha256Hex,
} from "./index";

const ROOT = "test-root-secret-0123456789abcdefghijklmnop";

describe("encoding and hashing", () => {
  it("base64url round-trips arbitrary bytes", () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(base64UrlDecode(base64UrlEncode(bytes))).toEqual(bytes);
    expect(base64UrlEncode(bytes)).not.toMatch(/[+/=]/);
  });

  it("randomToken has the requested entropy and is unique", () => {
    expect(base64UrlDecode(randomToken(32))).toHaveLength(32);
    expect(randomToken()).not.toBe(randomToken());
  });

  it("sha256Hex matches a known vector", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });

  it("secretEquals compares values", async () => {
    expect(await secretEquals("correct horse", "correct horse")).toBe(true);
    expect(await secretEquals("correct horse", "correct horsf")).toBe(false);
    expect(await secretEquals("", "x")).toBe(false);
  });

  it("PKCE challenge is base64url(SHA-256(verifier)), cross-checked with Node crypto", async () => {
    expect(await pkceChallenge("dBjftJeZ4CVP-mJ92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe(
      "ngF5GsXcbwljx6u133FFr3Xht9xooA_DuaX_3QwODtc",
    );
    const { verifier, challenge } = await createPkcePair();
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(challenge).toBe(await pkceChallenge(verifier));
  });
});

describe("secret box", () => {
  it("round-trips and uses a fresh nonce each time", async () => {
    const box = await createSecretBox(ROOT, "k1");
    const a = await box.encrypt("refresh-token", "oauth-token", "oauth_tokens:c1");
    const b = await box.encrypt("refresh-token", "oauth-token", "oauth_tokens:c1");
    expect(a).not.toBe(b);
    expect(a.startsWith("v1.k1.")).toBe(true);
    expect(a).not.toContain("refresh-token");
    expect(await box.decrypt(a, "oauth-token", "oauth_tokens:c1")).toBe("refresh-token");
  });

  it("rejects a ciphertext moved to another record", async () => {
    const box = await createSecretBox(ROOT, "k1");
    const sealed = await box.encrypt("secret", "oauth-token", "oauth_tokens:c1");
    await expect(box.decrypt(sealed, "oauth-token", "oauth_tokens:c2")).rejects.toThrow();
  });

  it("rejects decryption under another purpose", async () => {
    const box = await createSecretBox(ROOT, "k1");
    const sealed = await box.encrypt("secret", "oauth-token", "x");
    await expect(box.decrypt(sealed, "oauth-client", "x")).rejects.toThrow();
  });

  it("rejects tampering and other keys", async () => {
    const box = await createSecretBox(ROOT, "k1");
    const sealed = await box.encrypt("secret", "oauth-token", "x");
    const parts = sealed.split(".");
    const ct = base64UrlDecode(parts[3]!);
    ct[0]! ^= 1;
    parts[3] = base64UrlEncode(ct);
    await expect(box.decrypt(parts.join("."), "oauth-token", "x")).rejects.toThrow();

    const other = await createSecretBox(ROOT + "-other", "k1");
    await expect(other.decrypt(sealed, "oauth-token", "x")).rejects.toThrow();

    const otherId = await createSecretBox(ROOT, "k2");
    await expect(otherId.decrypt(sealed, "oauth-token", "x")).rejects.toThrow(/key id/);
  });

  it("refuses a short root secret", async () => {
    await expect(createSecretBox("short", "k1")).rejects.toThrow(/at least/);
  });
});
