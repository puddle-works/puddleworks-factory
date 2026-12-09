/**
 * Tests for the build result contract, puddleworks.dev/build-result/v2.
 *
 * Run with:
 *   ~/.swamp/deno/deno test --allow-read extensions/contracts/build_result_v2_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  AnyBuildResultSchema,
  BUILD_RESULT_V2,
  parseBuildResultV2,
} from "./build_result_v2.ts";

const read = async (file: string) =>
  JSON.parse(
    await Deno.readTextFile(
      new URL(`../../docs/contracts/${file}`, import.meta.url),
    ),
  );
const EXAMPLE = await read("build-result.v2.example.json");

function problemsOf(value: unknown): string[] {
  const result = parseBuildResultV2(value);
  return result.ok ? [] : result.problems;
}

Deno.test("build-result v2: the documented example parses, with its recipe", () => {
  const result = parseBuildResultV2(EXAMPLE);
  assertEquals(result.ok ? [] : result.problems, []);
  if (result.ok) {
    assertEquals(result.result.apiVersion, BUILD_RESULT_V2);
    assertEquals(result.result.recipe?.empty, "No notes need a request.");
  }
});

Deno.test("build-result v2: a v1 result is refused by its apiVersion", async () => {
  const problems = problemsOf(await read("build-result.v1.example.json"));
  assertEquals(problems, [`apiVersion must be "${BUILD_RESULT_V2}".`]);
});

Deno.test("build-result v2: an example's router or recipeId is not part of it", () => {
  const parsed = parseBuildResultV2({
    ...EXAMPLE,
    examples: [{
      phrase: "x",
      passed: true,
      recipeId: "r",
      router: { version: "1" },
    }],
  });
  assertEquals(parsed.ok ? parsed.result.examples : parsed.problems, [
    { phrase: "x", passed: true },
  ]);
});

Deno.test("build-result v2: the recipe is optional until there is one", () => {
  const { recipe: _r, ...rest } = EXAMPLE;
  assertEquals(problemsOf(rest), []);
});

Deno.test("build-result v2: a recipe needs an id, a phrase and an empty answer that isn't blank", () => {
  const recipe = EXAMPLE.recipe;
  for (
    const [where, bad] of [
      ["recipe.empty", { ...recipe, empty: "" }],
      ["recipe.empty", { ...recipe, empty: "   " }],
      ["recipe.empty", { id: recipe.id, phrases: recipe.phrases }],
      ["recipe.phrases", { ...recipe, phrases: [] }],
      ["recipe.phrases.0", { ...recipe, phrases: [" "] }],
      ["recipe.id", { ...recipe, id: "" }],
      ["recipe.id", { ...recipe, id: "r".repeat(201) }],
    ] as const
  ) {
    const problems = problemsOf({ ...EXAMPLE, recipe: bad });
    assertEquals(problems.length, 1, JSON.stringify(bad).slice(0, 60));
    assertStringIncludes(problems[0], where);
  }
});

Deno.test("build-result v2: the contract doc names the recipe and who tests through the router", async () => {
  const doc = (await Deno.readTextFile(
    new URL("../../docs/contracts/build-result-v2.md", import.meta.url),
  )).replace(/\s+/g, " ");
  for (const field of ["`recipe.id`", "`recipe.phrases`", "`recipe.empty`"]) {
    assertStringIncludes(doc, field);
  }
  assertStringIncludes(doc, "outcome owner");
});

// ADR-004: a build result names the app definition that ships with the package.
Deno.test("build-result v2: an optional appDefinition names the definition's file", () => {
  assertEquals(
    parseBuildResultV2({
      ...EXAMPLE,
      appDefinition: "my-app.app-definition.json",
    }).ok,
    true,
  );
  for (
    const file of [
      "../secret.json",
      "my-app.json",
      "/tmp/my-app.app-definition.json",
    ]
  ) {
    const result = parseBuildResultV2({ ...EXAMPLE, appDefinition: file });
    assertEquals(result.ok, false, file);
    if (!result.ok) {
      assertStringIncludes(result.problems.join(" "), "appDefinition");
    }
  }
});

const SEVERAL = await read("build-result.v2.recipes.example.json");

Deno.test("build-result v2: the documented example with several recipes parses", () => {
  const result = parseBuildResultV2(SEVERAL);
  assertEquals(result.ok ? [] : result.problems, []);
  if (result.ok) {
    assertEquals(result.result.recipe, undefined);
    assertEquals(result.result.recipes?.map((r) => r.id), [
      "obsidian-puddle-scanner-list",
      "obsidian-puddle-scanner-count",
    ]);
  }
  assertEquals(AnyBuildResultSchema.safeParse(SEVERAL).success, true);
  assertEquals(AnyBuildResultSchema.safeParse(EXAMPLE).success, true);
});

Deno.test("build-result v2: recipe and recipes are never both given", () => {
  const problems = problemsOf({ ...SEVERAL, recipe: EXAMPLE.recipe });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "recipes");
  assertStringIncludes(problems[0], "recipe");
  assertEquals(
    AnyBuildResultSchema.safeParse({ ...SEVERAL, recipe: EXAMPLE.recipe })
      .success,
    false,
  );
});

Deno.test("build-result v2: recipes holds 2 to 20 recipes with unique ids", () => {
  const [a, b] = SEVERAL.recipes;
  const many = Array.from({ length: 21 }, (_, i) => ({ ...a, id: `r${i}` }));
  for (
    const bad of [
      [a],
      [],
      many,
      [a, { ...b, id: a.id }],
      [a, { ...b, empty: " " }],
    ]
  ) {
    const problems = problemsOf({ ...SEVERAL, recipes: bad });
    assertEquals(problems.length, 1, JSON.stringify(bad).slice(0, 60));
    assertStringIncludes(problems[0], "recipes");
  }
  assertEquals(problemsOf({ ...SEVERAL, recipes: many.slice(0, 20) }), []);
});

Deno.test("build-result v2: the contract doc names recipes and how a reader checks them", async () => {
  const doc = (await Deno.readTextFile(
    new URL("../../docs/contracts/build-result-v2.md", import.meta.url),
  )).replace(/\s+/g, " ");
  for (
    const text of [
      "`recipes`",
      "build-result.v2.recipes.example.json",
      "never both present",
      "every agreed phrase",
      "answers no agreed phrase",
    ]
  ) assertStringIncludes(doc, text);
});

// puddleworks-factory#184: v2 takes its names from v1.
Deno.test("build-result v2: the extension and entry point may be nested names", () => {
  assertEquals(
    problemsOf({
      ...EXAMPLE,
      extension: "@swamp/aws/ec2",
      entryPointRef: "@acme/aws/ec2-amis",
    }),
    [],
  );
  const problems = problemsOf({ ...EXAMPLE, extension: "@swamp/aws/" });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "extension");
});
