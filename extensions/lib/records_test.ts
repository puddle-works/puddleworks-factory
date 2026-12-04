/**
 * Tests for the records the draft behavior keeps.
 *
 * Run with:
 *   ~/.swamp/deno/deno test extensions/lib/records_test.ts
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { RequestsSchema } from "./records.ts";

const entry = (id: string) => ({
  id,
  source: { url: `https://capture.example.com/requests/${id}`, version: 1 },
  examples: [],
  pieces: [],
  targetDir: "/apps/stock",
  recordedAt: "2026-12-04T12:00:00.000Z",
});

// A later request's records are named by its id, so two entries with one id
// would share every record.
Deno.test("records: the requests record lists each later request once, by its id", () => {
  const record = (ids: string[]) =>
    RequestsSchema.safeParse({
      name: "stock",
      first: null,
      building: ids[0],
      requests: ids.map(entry),
    });
  assertEquals(record(["b", "c"]).success, true);
  const twice = record(["b", "c", "b"]);
  assertEquals(twice.success, false);
  assertEquals(
    twice.success ? "" : twice.error.issues[0].message,
    "each later request is listed once, by its id",
  );
});
