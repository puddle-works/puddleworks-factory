/**
 * Tests for the requests library: where each request's spec files and
 * records live.
 *
 * Run with:
 *   ~/.swamp/deno/deno test extensions/lib/requests_test.ts
 *
 * @module
 */
import { assertEquals, assertThrows } from "jsr:@std/assert@1.0.19";
import {
  FLAT_FILE,
  recordName,
  requestDir,
  requestKey,
  specDirOf,
  splitRecordName,
} from "./requests.ts";

const ID = "8f0c6a52-3d1e-4b8a-9f62-0b7d4e6c2a11";

const outcome = (dir: string, version = 1) => ({
  path: `${dir}/outcome-spec.v${version}.json`,
  text: "{}",
});

Deno.test("requests: an id of letters, digits, hyphens and underscores is its own key", () => {
  assertEquals(requestKey(ID), ID);
  assertEquals(requestKey("REQ_12"), "REQ_12");
  assertEquals(requestDir(ID), `spec/requests/${ID}`);
});

Deno.test("requests: any other character in an id is written as its bytes, so the key is one plain folder name", () => {
  assertEquals(requestKey("a/b"), "a~2fb");
  assertEquals(requestKey(".."), "~2e~2e");
  assertEquals(requestKey("req 1.2"), "req~201~2e2");
  assertEquals(requestKey("a~b"), "a~7eb");
  assertEquals(requestKey("é"), "~c3~a9");
  // Two ids never share a key.
  assertEquals(requestKey("a.b") === requestKey("a~2eb"), false);
});

Deno.test("requests: an empty id, or one too long for a name, is refused", () => {
  assertThrows(() => requestKey(""), Error, "request.id is empty");
  assertThrows(() => requestKey("x".repeat(121)), Error, "too long");
});

Deno.test("requests: the first request keeps the app's own record names, a later one adds its key", () => {
  assertEquals(recordName("readiness-", "stock", null), "readiness-stock");
  assertEquals(
    recordName("readiness-", "stock", ID),
    `readiness-stock.${ID}`,
  );
  assertEquals(recordName("", "stock", "a/b"), "stock.a~2fb");
});

Deno.test("requests: a record's name splits back into the app and the request's key", () => {
  assertEquals(splitRecordName("stock"), { name: "stock", key: null });
  assertEquals(splitRecordName(`stock.${ID}`), { name: "stock", key: ID });
});

Deno.test("requests: a later request's files are in its own folder", () => {
  assertEquals(specDirOf([], ID), { dir: `spec/requests/${ID}` });
});

Deno.test("requests: an app in the old layout keeps its first request's files in spec/", () => {
  const files = [outcome("spec"), { path: "spec/acceptance.json", text: "" }];
  assertEquals(specDirOf(files, null), { dir: "spec" });
  // Recorded as the first request, but its files were never moved.
  assertEquals(specDirOf(files, null, ID), { dir: "spec" });
  // Built from an app spec alone: no request, so nothing but spec/.
  assertEquals(specDirOf([], null, null), { dir: "spec" });
});

Deno.test("requests: the first request's folder is the recorded one, or the only one", () => {
  const files = [outcome(`spec/requests/${ID}`), outcome("spec/requests/b")];
  assertEquals(specDirOf(files, null, ID), { dir: `spec/requests/${ID}` });
  assertEquals(specDirOf([files[0]], null), { dir: `spec/requests/${ID}` });
});

Deno.test("requests: with nothing recorded, the first request is the one the app spec doesn't list as later", () => {
  const files = [
    outcome(`spec/requests/${ID}`),
    outcome("spec/requests/b"),
    {
      path: "spec/app-spec.json",
      text: JSON.stringify({ requests: [{ id: "b" }] }),
    },
  ];
  assertEquals(specDirOf(files, null), { dir: `spec/requests/${ID}` });
  const unlisted = specDirOf(files.slice(0, 2), null);
  assertEquals("problem" in unlisted, true);
  assertEquals(
    "problem" in unlisted && unlisted.problem.includes("spec/requests"),
    true,
  );
});

Deno.test("requests: the files of the old layout that belong to a request", () => {
  for (
    const name of [
      "outcome-spec.v1.json",
      "outcome-spec.v12.json",
      "acceptance.json",
      "change-plan.v2.md",
    ]
  ) assertEquals(FLAT_FILE.test(name), true, name);
  for (const name of ["app-spec.json", "notes.md", "outcome-spec.json.bak"]) {
    assertEquals(FLAT_FILE.test(name), false, name);
  }
});
