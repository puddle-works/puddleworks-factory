/**
 * Tests for Factory's copy of the app definition contract,
 * puddleworks.dev/app-definition/v1, and its check against a type.
 *
 * Run with:
 *   ~/.swamp/deno/deno test --allow-read extensions/contracts/app_definition_v1_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  APP_DEFINITION_V1,
  definitionTypeProblems,
  parseAppDefinition,
} from "./app_definition_v1.ts";

/** Distribution's example, copied unchanged (ADR-001: no shared code). */
const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/app-definition.v1.example.json",
      import.meta.url,
    ),
  ),
);

function problemsOf(value: unknown): string[] {
  const result = parseAppDefinition(value);
  return result.ok ? [] : result.problems;
}

Deno.test("app-definition: Distribution's example parses", () => {
  const result = parseAppDefinition(EXAMPLE);
  assertEquals(result.ok, true);
  if (result.ok) {
    assertEquals(result.definition.apiVersion, APP_DEFINITION_V1);
    assertEquals(
      result.definition.settings.map((s) => [s.name, s.sensitive]),
      [["vaultPath", false], ["apiToken", true]],
    );
  }
});

Deno.test("app-definition: no workflow and no settings is still a definition", () => {
  const { workflow: _w, ...rest } = EXAMPLE;
  assertEquals(problemsOf({ ...rest, settings: [] }), []);
});

Deno.test("app-definition: another apiVersion, or a setting listed twice, is refused", () => {
  const other = problemsOf({
    ...EXAMPLE,
    apiVersion: "puddleworks.dev/app-definition/v2",
  });
  assertEquals(other.length, 1);
  assertStringIncludes(other[0], APP_DEFINITION_V1);
  const twice = problemsOf({
    ...EXAMPLE,
    settings: [EXAMPLE.settings[0], EXAMPLE.settings[0]],
  });
  assertEquals(twice.length, 1);
  assertStringIncludes(twice[0], '"vaultPath" is listed more than once');
});

/** Global arguments as `swamp behavior type describe --json` gives them. */
const TYPE = {
  properties: {
    vaultPath: {},
    apiToken: { sensitive: true },
    verbose: {},
  },
  required: ["vaultPath", "apiToken"],
};

Deno.test("app-definition: one that matches the type has no problems; an optional argument may be left out", () => {
  const result = parseAppDefinition(EXAMPLE);
  if (!result.ok) throw new Error(result.problems.join("; "));
  assertEquals(definitionTypeProblems(result.definition, TYPE), []);
});

Deno.test("app-definition: every way it can disagree with the type is named", () => {
  const result = parseAppDefinition({
    ...EXAMPLE,
    settings: [
      { name: "apiToken", description: "Token.", sensitive: false },
      { name: "verbose", description: "More.", sensitive: true },
      { name: "colour", description: "Colour.", sensitive: false },
    ],
  });
  if (!result.ok) throw new Error(result.problems.join("; "));
  assertEquals(definitionTypeProblems(result.definition, TYPE), [
    "apiToken is sensitive in the type but not in the app definition",
    "verbose is sensitive in the app definition but not in the type",
    "colour is in the app definition but is not a global argument of the type",
    "vaultPath is a required global argument of the type, but the app definition does not list it",
  ]);
});
