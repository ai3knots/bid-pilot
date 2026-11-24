import { z } from "zod";
import { ValidationError } from "../errors/appError.js";

// Opaque keyset cursors for append-heavy lists (the project feed, bid history): a position is a (time, id) pair, so a page
// boundary stays put while new rows arrive at the front, unlike an offset.
const schema = z.object({ t: z.number().int(), i: z.number().int().positive() });

export const encodeKeyset = (at: Date, id: number): string => Buffer.from(JSON.stringify({ t: at.getTime(), i: id })).toString("base64url");

export function decodeKeyset(cursor: string): { at: Date; id: number } {
  try {
    const parsed = schema.parse(JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")));
    return { at: new Date(parsed.t), id: parsed.i };
  } catch {
    throw new ValidationError([{ path: "cursor", message: "is not a valid cursor" }]);
  }
}
