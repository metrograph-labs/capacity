import { X509Certificate, createPrivateKey } from "node:crypto";
import { describe, expect, it } from "vitest";
import { selfSigned } from "./certificate.ts";

describe("selfSigned", () => {
  it("gives a certificate that Node reads, with the name, the times and the signature of its own key", () => {
    const at = new Date("2026-12-22T10:20:30.000Z");
    const { key, cert } = selfSigned("a-subject", at);
    const read = new X509Certificate(cert);
    expect([read.subject, read.issuer, read.subjectAltName]).toEqual(["CN=a-subject", "CN=a-subject", "DNS:a-subject"]);
    expect([read.checkHost("a-subject"), read.checkHost("another-subject")]).toEqual(["a-subject", undefined]);
    expect([new Date(read.validFrom).toISOString(), new Date(read.validTo).toISOString()]).toEqual(["2026-12-21T10:20:30.000Z", "2027-01-21T10:20:30.000Z"]);
    expect(read.verify(read.publicKey)).toBe(true);
    expect(read.checkPrivateKey(createPrivateKey(key))).toBe(true);
  });

  it("writes a content of more than 255 bytes, and makes a new key each time", () => {
    const long = selfSigned("n".repeat(300));
    expect(new X509Certificate(long.cert).subject).toBe(`CN=${"n".repeat(300)}`);
    expect(selfSigned("a-subject").key).not.toBe(selfSigned("a-subject").key);
  });
});
