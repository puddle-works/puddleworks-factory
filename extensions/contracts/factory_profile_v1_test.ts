/**
 * Tests for the builder profile contract, puddleworks.dev/factory-profile/v1:
 * what an app repo's spec/factory.json may hold, and the plain-language
 * problems a broken one gives.
 *
 * Run with:
 *   ~/.swamp/deno/deno test --allow-read extensions/contracts/factory_profile_v1_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  FACTORY_PROFILE_V1,
  parseFactoryProfile,
} from "./factory_profile_v1.ts";

const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/factory-profile.v1.example.json",
      import.meta.url,
    ),
  ),
);

function problemsOf(value: unknown): string[] {
  const result = parseFactoryProfile(value);
  return result.ok ? [] : result.problems;
}

/** The example with one change made to a deep copy of it. */
function edited(edit: (p: typeof EXAMPLE) => void): unknown {
  const copy = structuredClone(EXAMPLE);
  edit(copy);
  return copy;
}

Deno.test("factory-profile: the example parses, with what each part holds", () => {
  const result = parseFactoryProfile(EXAMPLE);
  assertEquals(result.ok, true, result.ok ? "" : result.problems.join("\n"));
  if (!result.ok) return;
  const p = result.profile;
  assertEquals(p.apiVersion, FACTORY_PROFILE_V1);
  assertEquals(p.extension, "@puddleworks/obsidian-puddle-scanner");
  assertEquals(p.home.never.length, 3);
  assertEquals(
    p.methods.map((m) => [m.name, m.readOnly, m.serves]),
    [["run", true, ["00000000-0000-4000-8000-000000000001"]]],
  );
  assertEquals(p.invariants.map((i) => i.id), ["INV1", "INV2"]);
});

// Review F4: the example's app has no outcome spec among the examples, so its
// serves id is a placeholder, not another example's request id.
Deno.test("factory-profile: the example serves a placeholder request id, not another example's", async () => {
  const outcome = JSON.parse(
    await Deno.readTextFile(
      new URL(
        "../../docs/contracts/outcome-spec.v1.example.json",
        import.meta.url,
      ),
    ),
  );
  const ids = EXAMPLE.methods.flatMap((m: { serves: string[] }) => m.serves);
  assertEquals(ids.includes(outcome.request.id), false);
  const doc = await Deno.readTextFile(
    new URL("../../docs/contracts/factory-profile.md", import.meta.url),
  );
  assertStringIncludes(doc.replace(/\s+/g, " "), "is a placeholder");
});

Deno.test("factory-profile: a starter with nothing to reuse, no fixtures, no invariants and no workflow parses", () => {
  assertEquals(
    problemsOf(edited((p) => {
      p.reuse = [];
      p.fixtures = [];
      p.invariants = [];
      p.home.never = [];
      delete p.methods[0].workflow;
      p.methods[0].serves = [];
    })),
    [],
  );
  // A recipe is a method's optional third file.
  assertEquals(
    problemsOf(edited((p) => {
      p.methods[0].recipe = "workflows/workflow-obsidian-scan-recipe.yaml";
    })),
    [],
  );
});

Deno.test("factory-profile: another apiVersion or kind is refused, naming v1", () => {
  const other = problemsOf(edited((p) => {
    p.apiVersion = "puddleworks.dev/factory-profile/v2";
  }));
  assertEquals(other.length, 1);
  assertStringIncludes(other[0], FACTORY_PROFILE_V1);
  assertEquals(
    problemsOf(edited((p) => {
      p.kind = "AppSpec";
    })).length,
    1,
  );
});

Deno.test("factory-profile: every path must stay inside the app repo, in every field that holds one", () => {
  const paths: Array<[string, (p: typeof EXAMPLE, v: string) => void]> = [
    ["methods.0.model", (p, v) => p.methods[0].model = v],
    ["methods.0.workflow", (p, v) => p.methods[0].workflow = v],
    ["methods.0.recipe", (p, v) => p.methods[0].recipe = v],
    ["newMethods.model", (p, v) => p.newMethods.model = v],
    ["newMethods.workflow", (p, v) => p.newMethods.workflow = v],
    ["newMethods.tests", (p, v) => p.newMethods.tests = v],
    ["reuse.0.path", (p, v) => p.reuse[0].path = v],
    ["fixtures.0.path", (p, v) => p.fixtures[0].path = v],
  ];
  for (const [where, set] of paths) {
    for (
      const bad of [
        "/etc/passwd",
        "../other-app/x.ts",
        "a/../../b",
        "a\\b",
        // Review F2: absolute or drive-relative on Windows, NUL, an option
        // to git, untrimmed, and the repo root itself.
        "C:/Windows/x",
        "C:x",
        "c:",
        "a\u0000b",
        "-rf",
        " ",
        " a.ts",
        "a.ts ",
        ".",
        "./",
        // Review F6, F7: empty, and other spellings of the repo root.
        "",
        "./.",
        ".//",
      ]
    ) {
      const problems = problemsOf(edited((p) => set(p, bad)));
      assertEquals(problems.length, 1, `${where} = ${bad}: ${problems}`);
      assertStringIncludes(problems[0], where);
      assertStringIncludes(problems[0], "inside the app repo");
    }
    // A name with dots in it is not a way out.
    assertEquals(problemsOf(edited((p) => set(p, "a/..b/c..d.ts"))), [], where);
    // A dash or colon later in a name, or a folder of the root, is fine.
    for (const good of ["a/-b.ts", "a/c:d.ts", "./a.ts", "docs/"]) {
      assertEquals(
        problemsOf(edited((p) => set(p, good))),
        [],
        `${where} = ${good}`,
      );
    }
  }
});

Deno.test("factory-profile: a method or an invariant listed twice is refused, naming the second", () => {
  const method = problemsOf(edited((p) => {
    p.methods.push({ ...p.methods[0], serves: [] });
  }));
  assertEquals(method, ['methods.1.name: "run" is listed more than once']);
  const invariant = problemsOf(edited((p) => {
    p.invariants[1].id = "INV1";
  }));
  assertEquals(invariant, ['invariants.1.id: "INV1" is listed more than once']);
  // The same request served by two methods is fine: one can read, one write.
  assertEquals(
    problemsOf(edited((p) => {
      p.methods.push({ ...p.methods[0], name: "sendOrders", readOnly: false });
    })),
    [],
  );
});

Deno.test("factory-profile: a field it doesn't know is refused, not dropped", () => {
  // A misspelt field would otherwise vanish, and a fact the app spec holds
  // (its purpose, its name) isn't repeated here.
  for (
    const [where, edit] of [
      ["(top level)", (p: typeof EXAMPLE) => p.invariant = []],
      ["(top level)", (p: typeof EXAMPLE) => p.purpose = "x"],
      ["methods.0", (p: typeof EXAMPLE) => p.methods[0].readonly = true],
      ["home", (p: typeof EXAMPLE) => p.home.Never = []],
      // Review F1: every nested object is strict.
      ["newMethods", (p: typeof EXAMPLE) => p.newMethods.test = "x"],
      ["reuse.0", (p: typeof EXAMPLE) => p.reuse[0].why = "x"],
      ["fixtures.0", (p: typeof EXAMPLE) => p.fixtures[0].why = "x"],
      ["invariants.0", (p: typeof EXAMPLE) => p.invariants[0].test = "x"],
    ] as const
  ) {
    const problems = problemsOf(edited(edit));
    assertEquals(problems.length, 1, `${where}: ${problems}`);
    assertStringIncludes(problems[0], where);
  }
});

Deno.test("factory-profile: what a builder must fill in can't be left out or blank", () => {
  for (
    const [where, edit] of [
      ["methods", (p: typeof EXAMPLE) => p.methods = []],
      [
        "methods.0.readOnly",
        (p: typeof EXAMPLE) => delete p.methods[0].readOnly,
      ],
      ["home.for", (p: typeof EXAMPLE) => p.home.for = "  "],
      ["invariants.0.text", (p: typeof EXAMPLE) => p.invariants[0].text = ""],
      ["reuse.0.what", (p: typeof EXAMPLE) => p.reuse[0].what = " "],
      ["home.never.0", (p: typeof EXAMPLE) => p.home.never[0] = " "],
      [
        "extension",
        (p: typeof EXAMPLE) => p.extension = "obsidian-puddle-scanner",
      ],
      ["methods.0.name", (p: typeof EXAMPLE) => p.methods[0].name = "Run it"],
      ["methods.0.serves.0", (p: typeof EXAMPLE) => p.methods[0].serves = [""]],
    ] as const
  ) {
    const problems = problemsOf(edited(edit));
    assertEquals(problems.length, 1, `${where}: ${problems}`);
    assertStringIncludes(problems[0], where);
  }
});

Deno.test("factory-profile: what isn't an object at all is one problem at the top level", () => {
  for (const value of [null, [], "spec/factory.json", 3]) {
    const problems = problemsOf(value);
    assertEquals(problems.length, 1, String(value));
    assertStringIncludes(problems[0], "(top level)");
  }
});
