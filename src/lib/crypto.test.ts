import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { aesGcmOpen, aesGcmSeal, decryptField, encryptField } from "./crypto";

describe("aesGcmOpen", () => {
  const key = randomBytes(32);

  it("opens what aesGcmSeal sealed", () => {
    const sealed = aesGcmSeal(key, Buffer.from("household income"));
    expect(aesGcmOpen(key, sealed).toString("utf8")).toBe("household income");
  });

  it("refuses a shortened authentication tag", () => {
    const sealed = aesGcmSeal(key, Buffer.from("household income"));
    for (const bytes of [4, 8, 12, 15]) {
      expect(() => aesGcmOpen(key, { ...sealed, tag: sealed.tag.subarray(0, bytes) })).toThrow("Invalid authentication tag");
    }
  });

  it("refuses a changed tag or ciphertext", () => {
    const sealed = aesGcmSeal(key, Buffer.from("household income"));
    const tag = Buffer.from(sealed.tag);
    tag[0] ^= 1;
    expect(() => aesGcmOpen(key, { ...sealed, tag })).toThrow();
    const ciphertext = Buffer.from(sealed.ciphertext);
    ciphertext[0] ^= 1;
    expect(() => aesGcmOpen(key, { ...sealed, ciphertext })).toThrow();
  });
});

describe("decryptField", () => {
  it("round-trips and refuses a value whose tag was cut short", () => {
    const value = encryptField("2014-03-09");
    expect(decryptField(value)).toBe("2014-03-09");
    const parts = value.split(".");
    parts[3] = Buffer.from(parts[3]!, "base64url").subarray(0, 4).toString("base64url");
    expect(() => decryptField(parts.join("."))).toThrow();
  });
});
