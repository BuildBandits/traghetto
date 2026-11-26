import { describe, expect, it } from "vitest";
import {
  base32Decode,
  base32Encode,
  newRecoveryCodes,
  normalizeRecoveryCode,
  totpCode,
  verifyTotp,
} from "./totp";

// RFC 6238 Appendix B, SHA-1 column; the secret is ASCII "12345678901234567890".
const SECRET = new TextEncoder().encode("12345678901234567890");
const VECTORS: [number, string][] = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
  [20000000000, "65353130"],
];

describe("TOTP", () => {
  it("matches the RFC 6238 test vectors", async () => {
    for (const [seconds, code] of VECTORS) {
      expect(await totpCode(SECRET, Math.floor(seconds / 30), 8)).toBe(code);
    }
  });

  it("round-trips base32", () => {
    expect(base32Encode(SECRET)).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
    expect(base32Decode("gezd gnbv gy3t qojq gezd gnbv gy3t qojq")).toEqual(SECRET);
  });

  it("accepts one step of drift and refuses reuse", async () => {
    const secret = base32Encode(SECRET);
    const now = 1111111111_000;
    const step = Math.floor(1111111111 / 30);
    const code = (await totpCode(SECRET, step - 1)).padStart(6, "0");
    expect(await verifyTotp(secret, code, now, 0)).toBe(step - 1);
    expect(await verifyTotp(secret, code, now, step - 1)).toBeNull();
    const old = await totpCode(SECRET, step - 2);
    expect(await verifyTotp(secret, old, now, 0)).toBeNull();
    expect(await verifyTotp(secret, "12345", now, 0)).toBeNull();
  });
});

describe("recovery codes", () => {
  it("are ten distinct codes that normalize without separators", () => {
    const codes = newRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[a-z2-7]{4}-[a-z2-7]{4}$/);
    expect(normalizeRecoveryCode(" K7D2-3XQ4 ")).toBe("k7d23xq4");
  });
});
