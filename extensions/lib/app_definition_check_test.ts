/**
 * Tests for the app definition check readiness makes before publishing: each
 * way the file a desk reads can be wrong, and swamp failing to load the type
 * it is checked against.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/app_definition_check_test.ts
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { appDefinitionBlockers } from "./app_definition_check.ts";
import type { SwampRun } from "./recipe_check.ts";

const PKG = "@puddleworks/obsidian-puddle-scanner";
const FILE = "obsidian-puddle-scanner.app-definition.json";
const EXAMPLE = await Deno.readTextFile(
  new URL(
    "../../docs/contracts/app-definition.v1.example.json",
    import.meta.url,
  ),
);
const MANIFEST = `name: "${PKG}"\nadditionalFiles:\n  - ${FILE}\n`;

/** swamp, loading a type with the example's two settings. */
function swamp(describe?: () => ReturnType<SwampRun>) {
  const calls: string[][] = [];
  const dirs = new Set<string>();
  const run: SwampRun = (args, dir) => {
    calls.push(args);
    dirs.add(dir);
    if (args[2] === "describe" && describe) return describe();
    return Promise.resolve({
      code: 0,
      stdout: JSON.stringify({
        globalArguments: {
          properties: { vaultPath: {}, apiToken: { sensitive: true } },
          required: ["vaultPath", "apiToken"],
        },
      }),
      stderr: "",
    });
  };
  return { run, calls, dirs };
}

const blockers = (definition: string, run: SwampRun, manifest = MANIFEST) =>
  appDefinitionBlockers("/checkout", [
    { path: "manifest.yaml", text: manifest },
    { path: FILE, text: definition },
  ], run);

Deno.test("app definition check: one that matches the type as swamp loads it has no blocker", async () => {
  const { run, calls, dirs } = swamp();
  assertEquals(await blockers(EXAMPLE, run), []);
  assertEquals(calls, [
    ["repo", "init"],
    ["extension", "source", "add", "/checkout", "--json"],
    ["behavior", "type", "describe", PKG, "--json"],
  ]);
  // In a throwaway repo, which is gone afterwards.
  assertEquals(dirs.size, 1);
  for (const dir of dirs) {
    assertEquals(await Deno.stat(dir).then(() => true, () => false), false);
  }
});

Deno.test("app definition check: a file that isn't JSON blocks, and swamp isn't started", async () => {
  const { run, calls } = swamp();
  assertEquals(await blockers("{ not json", run), [`${FILE} is not JSON.`]);
  assertEquals(calls, []);
});

Deno.test("app definition check: a file that isn't a valid definition blocks with each problem", async () => {
  const { run, calls } = swamp();
  const wrong = JSON.parse(EXAMPLE);
  wrong.apiVersion = "puddleworks.dev/app-definition/v0";
  wrong.settings[0].sensitive = "no";
  assertEquals(await blockers(JSON.stringify(wrong), run), [
    `${FILE}: apiVersion must be "puddleworks.dev/app-definition/v1".`,
    `${FILE}: settings.0.sensitive: Invalid input: expected boolean, received string`,
  ]);
  assertEquals(calls, []);
});

Deno.test("app definition check: a definition for another package blocks, and is still checked against the type", async () => {
  const { run, calls } = swamp();
  const other = JSON.parse(EXAMPLE);
  other.extension = "@puddleworks/another-app";
  other.settings.pop();
  assertEquals(await blockers(JSON.stringify(other), run), [
    `${FILE} is for @puddleworks/another-app, but the manifest publishes ${PKG}.`,
    `${FILE}: apiToken is a required global argument of the type, but the app definition does not list it`,
  ]);
  // The type loaded is the manifest's, not the one the file names.
  assertEquals(calls.at(-1), ["behavior", "type", "describe", PKG, "--json"]);
});

Deno.test("app definition check: swamp failing to load the type blocks, saying what swamp said", async () => {
  const failed = swamp(() =>
    Promise.resolve({ code: 1, stdout: "", stderr: "Unknown type" })
  );
  assertEquals(await blockers(EXAMPLE, failed.run), [
    `${FILE} could not be checked against the type: swamp behavior type exited 1: Unknown type`,
  ]);
  for (const dir of failed.dirs) {
    assertEquals(await Deno.stat(dir).then(() => true, () => false), false);
  }
  // An answer that isn't JSON, and a swamp that gives none in time.
  const garbled = swamp(() =>
    Promise.resolve({ code: 0, stdout: "not json", stderr: "" })
  );
  const [said] = await blockers(EXAMPLE, garbled.run);
  assertEquals(
    said.startsWith(`${FILE} could not be checked against the type: `),
    true,
    said,
  );
  const stalled = swamp(() =>
    Promise.reject(new Error("swamp gave no answer in 120 s"))
  );
  assertEquals(await blockers(EXAMPLE, stalled.run), [
    `${FILE} could not be checked against the type: swamp gave no answer in 120 s`,
  ]);
  // What the manifest lacks is said beside it.
  assertEquals(
    await blockers(EXAMPLE, failed.run, `name: "${PKG}"\n`),
    [
      `The manifest's additionalFiles doesn't list ${FILE}, so the package would go out without it.`,
      `${FILE} could not be checked against the type: swamp behavior type exited 1: Unknown type`,
    ],
  );
});

// puddleworks-factory#180: an app with finished code has no draft to render
// again, so the way out is to write the file.
Deno.test("app definition check: a missing file says to write one, not to render the draft again", async () => {
  const { run, calls } = swamp();
  const got = await appDefinitionBlockers("/checkout", [
    { path: "manifest.yaml", text: MANIFEST },
  ], run);
  assertEquals(got.length, 1);
  assertEquals(got[0].startsWith(`There is no ${FILE}`), true, got[0]);
  assertEquals(got[0].includes("render the draft again"), false, got[0]);
  assertEquals(got[0].includes("write one"), true, got[0]);
  assertEquals(calls, []);
});
