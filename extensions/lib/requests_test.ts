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
  overLong,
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

Deno.test("requests: an id of lower-case letters, digits, hyphens and underscores is its own key", () => {
  assertEquals(requestKey(ID), ID);
  assertEquals(requestKey("req_12-b"), "req_12-b");
  assertEquals(requestDir(ID), `spec/requests/${ID}`);
});

// A disk that ignores case (macOS, Windows) would give `REQ-1` and `req-1` one
// folder, and one record each.
Deno.test("requests: ids that differ only in case never share a key, on any disk", () => {
  assertEquals(requestKey("REQ_12"), "~52~45~51_12");
  assertEquals(requestKey("Ab"), "~41b");
  const keys = ["req-1", "REQ-1", "Req-1", "~52eq-1"].map(requestKey);
  assertEquals(new Set(keys.map((k) => k.toLowerCase())).size, keys.length);
  // A key has no upper-case letter at all.
  for (const k of [...keys, requestKey("ÉA~Z")]) {
    assertEquals(k, k.toLowerCase(), k);
  }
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
  // How long an id is as a name, when that is past the limit.
  assertEquals(overLong("x".repeat(120)), null);
  assertEquals(overLong("x".repeat(121)), 121);
  assertEquals(overLong("ORDERS/2026/" + "A".repeat(50)), 178);
  // Fourteen characters of three bytes each.
  assertEquals(overLong("\u6ce8\u6587".repeat(7)), 126);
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

// A move from the old layout that stopped part way leaves some of the first
// request's files in spec/, where nothing reads them.
Deno.test("requests: files of the first request left in spec/ beside its folder are a problem", () => {
  const dir = `spec/requests/${ID}`;
  for (const left of ["outcome-spec.v2.json", "acceptance.json"]) {
    const files = [outcome(dir), { path: `spec/${left}`, text: "{}" }];
    for (const found of [specDirOf(files, null), specDirOf(files, null, ID)]) {
      assertEquals("problem" in found, true, left);
      const problem = "problem" in found ? found.problem : "";
      assertEquals(problem.includes(`spec/${left}`), true, problem);
      assertEquals(problem.includes(dir), true, problem);
      assertEquals(problem.includes("revise"), true, problem);
    }
    // A later request's own folder is not the first's to tidy.
    assertEquals(specDirOf(files, "b"), { dir: "spec/requests/b" });
  }
  // The app spec, and anything else in spec/, is where it belongs.
  assertEquals(
    specDirOf([outcome(dir), { path: "spec/app-spec.json", text: "{}" }], null),
    { dir },
  );
});

// writeSpec moves acceptance.json first. A move that stopped there leaves the
// outcome spec in spec/, so the app still reads as the old layout while its
// map sits in the folder, where nothing looks for it.
Deno.test("requests: a move that stopped after acceptance.json only is a problem too", () => {
  const dir = `spec/requests/${ID}`;
  const files = [
    outcome("spec"),
    { path: `${dir}/acceptance.json`, text: "{}" },
  ];
  for (const found of [specDirOf(files, null), specDirOf(files, null, ID)]) {
    assertEquals("problem" in found, true);
    const problem = "problem" in found ? found.problem : "";
    assertEquals(problem.includes(`${dir}/acceptance.json`), true, problem);
    assertEquals(problem.includes("spec/outcome-spec.v1.json"), true, problem);
    assertEquals(problem.includes("stopped part way"), true, problem);
    assertEquals(problem.includes("revise"), true, problem);
  }
  // A change plan moved alone is the same.
  assertEquals(
    "problem" in specDirOf(
      [outcome("spec"), { path: `${dir}/change-plan.v2.md`, text: "" }],
      null,
    ),
    true,
  );
  // A later request's folder is its own, with or without its outcome spec.
  const later = [
    ...files,
    {
      path: "spec/app-spec.json",
      text: JSON.stringify({ requests: [{ id: ID }] }),
    },
  ];
  assertEquals(specDirOf(later, null), { dir: "spec" });
  // Recorded as another request's, it is not the first's either.
  assertEquals(specDirOf(files, null, "another"), { dir: "spec" });
  // Built from an app spec alone, there is no first request to move.
  assertEquals(specDirOf(files, null, null), { dir: "spec" });
  // Nothing in spec/ to move: an empty folder map is not a part-way move.
  assertEquals(
    specDirOf([{ path: `${dir}/acceptance.json`, text: "{}" }], null),
    { dir: "spec" },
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
