// The certificate of the TLS subject. The program makes its key and its certificate when it starts, thus the repository holds no
// key. Node can make a key, but it cannot make a certificate. This file writes the small part of DER that one certificate needs.

import { generateKeyPairSync, sign } from "node:crypto";

/** The key and the certificate of a server, each as PEM text. */
export interface Identity {
  readonly key: string;
  readonly cert: string;
}

/** This function writes one DER value: its tag, the length of its content, and its content. */
const der = (tag: number, ...parts: readonly Uint8Array[]): Buffer => {
  const content = Buffer.concat(parts);
  if (content.length < 128) return Buffer.concat([Buffer.from([tag, content.length]), content]);
  const length = Buffer.from(content.length.toString(16).padStart(content.length > 255 ? 4 : 2, "0"), "hex");
  return Buffer.concat([Buffer.from([tag, 0x80 + length.length]), length, content]);
};

const sequence = (...parts: readonly Uint8Array[]): Buffer => der(0x30, ...parts);

/** This function writes a time of a certificate, for example `261222093000Z`. The form is correct for the years 1950 to 2049. */
const utcTime = (at: Date): Buffer => der(0x17, Buffer.from(`${at.toISOString().slice(2, 19).replaceAll(/[-:T]/g, "")}Z`));

/** This value is the algorithm `ecdsa-with-SHA256` (1.2.840.10045.4.3.2). */
const ECDSA_SHA256 = sequence(der(0x06, Buffer.from("2a8648ce3d040302", "hex")));

const DAY = 86_400_000;

/**
 * This function makes a new P-256 key and a certificate that the key signs itself. The certificate is correct from one day before
 * `at` to 30 days after it. It proves no name: the driver of the lab does not check it.
 */
export const selfSigned = (name = "lab-subject", at: Date = new Date()): Identity => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  // the attribute commonName is 2.5.4.3
  const holder = sequence(der(0x31, sequence(der(0x06, Buffer.from("550403", "hex")), der(0x0c, Buffer.from(name)))));
  const validity = sequence(utcTime(new Date(at.getTime() - DAY)), utcTime(new Date(at.getTime() + 30 * DAY)));
  const facts = sequence(der(0x02, Buffer.from([1])), ECDSA_SHA256, holder, validity, holder, publicKey.export({ type: "spki", format: "der" }));
  const signature = sign("sha256", facts, privateKey);
  const whole = sequence(facts, ECDSA_SHA256, der(0x03, Buffer.from([0]), signature));
  const lines = whole.toString("base64").replaceAll(/.{64}(?=.)/g, "$&\n");
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }), cert: `-----BEGIN CERTIFICATE-----\n${lines}\n-----END CERTIFICATE-----\n` };
};
