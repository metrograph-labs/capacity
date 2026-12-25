// The body maker of a class of HTTP: a body of a correct format, at each count of bytes. The contract gives the texts of
// the body as data, thus the lab needs no code of the app.

import type { BodyContent } from "./app.ts";

/**
 * These counts are the characters of the value of each token of a body. Each value has the same count of characters in
 * each request, thus the bytes of a body do not change.
 */
export const BODY_TOKENS = { "time.ns": 19, "request.id": 32, "item.id": 16 } as const;

/** The name of a token of a body. */
export type BodyToken = keyof typeof BODY_TOKENS;

/** A token is lower-case words joined by `.` between braces. An object of JSON has a quote after its brace, thus it is not a token. */
const TOKEN = /\{([a-z]+(?:\.[a-z]+)*)\}/g;

/** A text of a body has only the printable characters of ASCII. Thus one character is one byte in each encoding of a body. */
const PRINTABLE = /^[\x20-\x7e]*$/;

/** A media type, with its parameters. */
const MEDIA_TYPE = /^[a-z]+\/[a-z0-9][a-z0-9.+-]*(?:; ?[a-z]+=[A-Za-z0-9.-]+)*$/;

/** This function tells if a name is the name of a token of a body. */
const isToken = (name: string): name is BodyToken => Object.hasOwn(BODY_TOKENS, name);

/** This function gives the names of the tokens in a text of a body, in their order. */
const tokensOf = (text: string): readonly string[] => [...text.matchAll(TOKEN)].map((match) => match[1] ?? "");

/** This function gives the bytes of a text after its tokens have their values. */
const bytesOf = (text: string): number =>
  tokensOf(text).reduce((bytes, name) => bytes + (isToken(name) ? BODY_TOKENS[name] - (name.length + 2) : 0), text.length);

/** This function gives the bytes of the smallest body of a content: the body with one item. */
export const smallestBody = (content: BodyContent): number => bytesOf(content.open) + bytesOf(content.item) + bytesOf(content.close);

/**
 * This function gives what is not correct in a content, as the name of the field and a message. The type is a media type.
 * Each text has only printable characters of ASCII and the tokens of `BODY_TOKENS`. Only an item holds `{item.id}`.
 */
export const contentFaults = (content: BodyContent): readonly { readonly field: keyof BodyContent; readonly message: string }[] => {
  const faults: { readonly field: keyof BodyContent; readonly message: string }[] = [];
  if (!MEDIA_TYPE.test(content.type)) faults.push({ field: "type", message: `The type "${content.type}" is not a media type, for example "application/json".` });
  if (content.item === "") faults.push({ field: "item", message: "The item of the body is empty." });
  for (const field of ["open", "item", "between", "close"] as const) {
    const text = content[field];
    if (!PRINTABLE.test(text)) faults.push({ field, message: `The text "${field}" of the body has a character that is not a printable character of ASCII.` });
    for (const name of tokensOf(text)) {
      if (!isToken(name)) faults.push({ field, message: `The text "${field}" of the body cannot hold the token "{${name}}".` });
      else if (name === "item.id" && field !== "item") faults.push({ field, message: `Only the item of the body can hold the token "{item.id}", not the text "${field}".` });
    }
  }
  return faults;
};

/** A request of a body maker: its number in the load from 0, and the time of its send in milliseconds from the epoch. */
export interface BodyRequest {
  readonly index: number;
  readonly ms: number;
}

/** A body maker gives the bodies of the requests of one class at one count of bytes. */
export interface BodyMaker {
  /** This count is the items of each body. */
  readonly items: number;
  /** This function gives the body of one request. Each body has the bytes of the maker. */
  readonly bodyOf: (request: BodyRequest) => string;
}

/** This function gives a number as hexadecimal digits with zeros before them. */
const hex = (value: number, digits: number): string => value.toString(16).padStart(digits, "0");

/**
 * This function gives the maker of the bodies of a content at a count of bytes, or undefined when one item does not fit.
 *
 * A body has as many whole items as fit. Spaces before `close` fill the rest, thus the body has the exact count of bytes.
 * The ids of the requests and of the items start at 1, and no two items of a load have the same id.
 */
export const bodyMaker = (content: BodyContent, bytes: number): BodyMaker | undefined => {
  const least = smallestBody(content);
  if (!Number.isSafeInteger(bytes) || bytes < least) return undefined;
  const more = Math.floor((bytes - least) / (bytesOf(content.between) + bytesOf(content.item)));
  const items = 1 + more;
  const rest = " ".repeat(bytes - least - more * (bytesOf(content.between) + bytesOf(content.item)));
  return {
    items,
    bodyOf: ({ index, ms }) => {
      const shared = (text: string): string => text.replaceAll("{time.ns}", () => `${Math.trunc(ms)}000000`).replaceAll("{request.id}", () => hex(index + 1, BODY_TOKENS["request.id"]));
      const between = shared(content.between);
      // The item splits one time at its id. A body of 8 MiB has thousands of items, thus a search in each item costs time.
      const parts = shared(content.item).split("{item.id}");
      let text = shared(content.open);
      for (let item = 0; item < items; item += 1) {
        if (item > 0) text += between;
        text += parts.join(hex(index * items + item + 1, BODY_TOKENS["item.id"]));
      }
      return text + rest + shared(content.close);
    },
  };
};
