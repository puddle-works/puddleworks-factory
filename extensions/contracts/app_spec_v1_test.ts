/**
 * Tests for the portable app spec contract, puddleworks.dev/app-spec/v1.
 *
 * Run with:
 *   ~/.swamp/deno/deno test --allow-read extensions/contracts/app_spec_v1_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { APP_SPEC_V1, parseAppSpec } from "./app_spec_v1.ts";

const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
  ),
);

function problemsOf(value: unknown): string[] {
  const result = parseAppSpec(value);
  return result.ok ? [] : result.problems;
}

Deno.test("app-spec: the documented example parses", () => {
  const result = parseAppSpec(EXAMPLE);
  assertEquals(result.ok, true);
  if (result.ok) {
    assertEquals(result.spec.apiVersion, APP_SPEC_V1);
    assertEquals(result.spec.name, "obsidian-puddle-scanner");
  }
});

// A name, since the spec is kept in the app's repo (#145); an email from an
// older spec still parses, and a blank one does not.
Deno.test("app-spec: recordedBy takes a name, still takes an older spec's email, and not blank", () => {
  const by = (recordedBy: string) => ({
    ...EXAMPLE,
    specification: { ...EXAMPLE.specification, recordedBy },
  });
  assertEquals(problemsOf(by("Priya Shah")), []);
  assertEquals(problemsOf(by("priya@example.com")), []);
  for (const blank of ["", "   "]) {
    assertStringIncludes(problemsOf(by(blank)).join("\n"), "recordedBy");
  }
});

Deno.test("app-spec: the example uses packaged_script, not the deprecated workflow_form", () => {
  assertEquals(EXAMPLE.delivery.method, "packaged_script");
});

Deno.test("app-spec: workflow_form is deprecated but a v1 spec with it still parses", () => {
  const result = parseAppSpec({
    ...EXAMPLE,
    delivery: { method: "workflow_form" },
  });
  assertEquals(result.ok, true);
});

Deno.test("app-spec: another apiVersion is refused by name", () => {
  const problems = problemsOf({
    ...EXAMPLE,
    apiVersion: "puddleworks.dev/app-spec/v2",
  });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "apiVersion");
  assertStringIncludes(problems[0], APP_SPEC_V1);
});

Deno.test("app-spec: the name must be a slug", () => {
  const problems = problemsOf({ ...EXAMPLE, name: "Obsidian Scanner" });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "name");
});

Deno.test("app-spec: specification rules the schema cannot express are checked", () => {
  const spec = structuredClone(EXAMPLE);
  delete spec.specification.inputs[0].default;
  const problems = problemsOf(spec);
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "folder");
});

Deno.test("app-spec: a v1 reader ignores fields it does not know", () => {
  const result = parseAppSpec({ ...EXAMPLE, factory: "swamp-start" });
  assertEquals(result.ok, true);
  if (result.ok) assertEquals("factory" in result.spec, false);
});

const SOURCE = {
  url: "http://localhost:3001/requests/8f0c6a52-3d1e-4b8a-9f62-0b7d4e6c2a11",
  version: 2,
  specHash: "3736f9d309d3d1abf003b31f19e8244738da099f2c75731c769aa46ced758cc1",
};

Deno.test("app-spec: source is optional, and kept when given", () => {
  const result = parseAppSpec({ ...EXAMPLE, source: SOURCE });
  assertEquals(result.ok, true);
  if (result.ok) assertEquals(result.spec.source, SOURCE);
});

Deno.test("app-spec: source needs only a link; version and hash are optional", () => {
  const result = parseAppSpec({ ...EXAMPLE, source: { url: SOURCE.url } });
  assertEquals(result.ok, true);
});

Deno.test("app-spec: the source link must be a web address", () => {
  const problems = problemsOf({
    ...EXAMPLE,
    source: { ...SOURCE, url: "file:///etc/passwd" },
  });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "source.url");
});

Deno.test("app-spec: the source version is a positive whole number", () => {
  const problems = problemsOf({
    ...EXAMPLE,
    source: { ...SOURCE, version: 0 },
  });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "source.version");
});

Deno.test("app-spec: the recipe is optional, and a spec without one is as before", () => {
  const without = parseAppSpec(structuredClone(EXAMPLE));
  assertEquals(without.ok, true);
  if (without.ok) {
    assertEquals("recipe" in without.spec.specification, false);
  }
  const spec = structuredClone(EXAMPLE);
  (spec.specification as Record<string, unknown>).recipe = {
    examples: [{ phrase: " show issue 42 ", answer: "Issue 42." }],
    pieces: [{ name: "number", shape: "int" }],
  };
  const got = parseAppSpec(spec);
  assertEquals(got.ok, true);
  if (got.ok) {
    assertEquals(got.spec.specification.recipe, {
      examples: [{ phrase: "show issue 42", answer: "Issue 42." }],
      pieces: [{ name: "number", shape: "int" }],
      whenEmpty: "",
    });
  }
});

Deno.test("app-spec: a recipe's phrase has words and its pieces a known shape", () => {
  for (
    const recipe of [
      { examples: [{ phrase: "  ", answer: "" }] },
      {
        examples: [{ phrase: "go", answer: "" }],
        pieces: [{ name: "n", shape: "colour" }],
      },
      {
        examples: [{ phrase: "from 1 to 2", answer: "" }],
        pieces: [{ name: "n", shape: "int" }, { name: "n", shape: "int" }],
      },
    ]
  ) {
    const spec = structuredClone(EXAMPLE);
    (spec.specification as Record<string, unknown>).recipe = recipe;
    assertEquals(parseAppSpec(spec).ok, false, JSON.stringify(recipe));
  }
});

// An app built for one request may be changed by later ones (extend). Each
// is listed with its id; source stays the first request's.
Deno.test("app-spec: requests lists each later request that changed the app, by id", () => {
  const later = {
    id: "e2d6574b-9005-4253-874e-33c44647f0e5",
    url: "https://capture.example.com/requests/267",
    version: 1,
    specHash: "abc123",
  };
  const result = parseAppSpec({ ...EXAMPLE, requests: [later] });
  assertEquals(result.ok, true);
  if (result.ok) assertEquals(result.spec.requests, [later]);
  // Optional: a spec without it is as before.
  const without = parseAppSpec(EXAMPLE);
  assertEquals(without.ok && without.spec.requests, undefined);
});

Deno.test("app-spec: a later request needs an id and a link, and is listed once", () => {
  const url = "https://capture.example.com/requests/267";
  assertStringIncludes(
    problemsOf({ ...EXAMPLE, requests: [{ url }] }).join("\n"),
    "requests.0.id",
  );
  assertStringIncludes(
    problemsOf({ ...EXAMPLE, requests: [{ id: "r1" }] }).join("\n"),
    "requests.0.url",
  );
  assertStringIncludes(
    problemsOf({
      ...EXAMPLE,
      requests: [{ id: "r1", url }, { id: "r1", url }],
    }).join("\n"),
    "listed once",
  );
});
