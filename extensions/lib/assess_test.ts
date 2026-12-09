/**
 * Tests for the reuse check: which verdict the candidates lead to.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/assess_test.ts
 *
 * @module
 */
import { assertEquals, assertThrows } from "jsr:@std/assert@1.0.19";
import { assess, type Candidate, CandidateSchema, ownerOf } from "./assess.ts";

/** Puddleworks' own instance's collectives. */
const OURS = ["@puddleworks", "@mesgme"];

const ALL = {
  wholeJob: true,
  readOnly: true,
  inputs: true,
  settings: true,
  output: true,
};

const candidate = (
  extension: string,
  checks: Partial<typeof ALL> = {},
): Candidate => ({
  extension,
  type: `${extension}/model`,
  method: "list",
  checks: { ...ALL, ...checks },
  note: "",
});

Deno.test("assess: ours by collective, not by a name that starts the same", () => {
  assertEquals(ownerOf("@puddleworks/recipes", OURS), "ours");
  assertEquals(ownerOf("@mesgme/puddleworks-capture", OURS), "ours");
  assertEquals(ownerOf("@puddleworksx/recipes", OURS), "external");
  assertEquals(ownerOf("@webframp/github", OURS), "external");
});

// puddleworks-factory#186: which collectives are ours is the instance's
// setting, not Puddleworks' for every team.
Deno.test("assess: only the collectives it is given are ours", () => {
  const fits = [candidate("@puddleworks/notes")];
  const acme = assess(fits, "packaged_script", [], ["@acme"]);
  assertEquals(acme.verdict, "recipe-in-pack");
  assertEquals(acme.candidates[0].owner, "external");
  const none = assess(fits, "packaged_script");
  assertEquals(none.candidates[0].owner, "external");
  assertEquals(ownerOf("@puddleworks/notes", ["@acme"]), "external");
});

Deno.test("assess: a candidate's extension may have two or more parts, never an empty or .. one", () => {
  const named = (extension: string) =>
    CandidateSchema.safeParse(candidate(extension)).success;
  for (const ok of ["@webframp/github", "@swamp/aws/ec2", "@a.b/c-d/e_f/g"]) {
    assertEquals(named(ok), true, ok);
  }
  for (
    const refused of [
      "swamp/aws/ec2",
      "@swamp",
      "@swamp/",
      "@swamp/aws/",
      "@swamp//ec2",
      "@swamp/..",
      "@swamp/../ec2",
      "@swamp/aws/.",
      "@../aws",
    ]
  ) {
    assertEquals(named(refused), false, refused);
  }
});

Deno.test("assess: a nested name's owner is its scope alone", () => {
  const ours = ["@puddleworks"];
  assertEquals(ownerOf("@puddleworks/aws/ec2", ours), "ours");
  assertEquals(ownerOf("@swamp/aws/ec2", ours), "external");
  assertEquals(ownerOf("@swamp/puddleworks/ec2", ours), "external");
});

Deno.test("assess: no candidate, or none that fits every check, means build it", () => {
  assertEquals(assess([], "packaged_script").verdict, "build-functionality");
  const a = assess(
    [candidate("@webframp/github", { output: false })],
    "packaged_script",
  );
  assertEquals(a.verdict, "build-functionality");
  assertEquals(a.chosen, null);
  assertEquals(a.candidates[0].failed, ["output"]);
  assertEquals(a.candidates[0].fits, false);
});

Deno.test("assess: our own exact fit wins over an external one listed first", () => {
  const a = assess(
    [candidate("@webframp/github"), candidate("@puddleworks/notes")],
    "packaged_script",
    [],
    OURS,
  );
  assertEquals(a.verdict, "recipe-in-our-extension");
  assertEquals(a.chosen?.extension, "@puddleworks/notes");
});

Deno.test("assess: an external exact fit is a recipe in the external pack", () => {
  const a = assess([candidate("@webframp/github")], "packaged_script");
  assertEquals(a.verdict, "recipe-in-pack");
  assertEquals(a.candidates[0].owner, "external");
});

Deno.test("assess: a recipe needs a read-only method, a schedule doesn't", () => {
  const writes = [candidate("@webframp/github", { readOnly: false })];
  assertEquals(
    assess(writes, "packaged_script").verdict,
    "build-functionality",
  );
  assertEquals(assess(writes, "scheduled_workflow").verdict, "workflow-app");
  assertEquals(
    assess(
      [candidate("@mesgme/x", { readOnly: false })],
      "scheduled_workflow",
      [],
      OURS,
    ).verdict,
    "workflow-in-our-extension",
  );
});

const match = (phrase: string, recipe: string | null) => ({
  phrase,
  recipe,
  extension: recipe ? "@webframp/github" : null,
});

Deno.test("assess: done when one existing recipe answers every phrasing", () => {
  const a = assess(
    [candidate("@puddleworks/notes")],
    "packaged_script",
    [
      match("open prs in a/b", "github-open-prs"),
      match("prs for a/b", "github-open-prs"),
    ],
  );
  assertEquals(a.verdict, "done");
  assertEquals(a.matches.length, 2);
});

Deno.test("assess: not done when a phrasing is unmatched or two recipes split them", () => {
  const fit = [candidate("@puddleworks/notes")];
  for (
    const matches of [
      [match("one", "github-open-prs"), match("two", null)],
      [match("one", "github-open-prs"), match("two", "git-status")],
    ]
  ) {
    assertEquals(
      assess(fit, "packaged_script", matches, OURS).verdict,
      "recipe-in-our-extension",
    );
  }
});

Deno.test("assess: a recipe doesn't serve a schedule", () => {
  assertEquals(
    assess([], "scheduled_workflow", [match("one", "github-open-prs")]).verdict,
    "build-functionality",
  );
});

Deno.test("assess: with no fit and one of our extensions named, extend it", () => {
  const a = assess(
    [candidate("@puddleworks/exchange", { wholeJob: false })],
    "packaged_script",
    [{ phrase: "start a lead for 12", recipe: null, extension: null }],
    OURS,
    "@puddleworks/exchange",
  );
  assertEquals(a.verdict, "extend-our-extension");
  // The type is the one looked at; the method doesn't exist yet.
  assertEquals(a.chosen, {
    extension: "@puddleworks/exchange",
    type: "@puddleworks/exchange/model",
    method: null,
  });
  assertEquals(a.reason.includes("@puddleworks/exchange"), true);
  // No candidate of it was looked at, so no type is known either.
  assertEquals(
    assess([], "scheduled_workflow", [], OURS, "@mesgme/notes").chosen,
    { extension: "@mesgme/notes", type: null, method: null },
  );
});

Deno.test("assess: without an extension to extend, no fit still means build it", () => {
  const a = assess(
    [candidate("@puddleworks/exchange", { wholeJob: false })],
    "packaged_script",
  );
  assertEquals(a.verdict, "build-functionality");
  assertEquals(a.chosen, null);
});

Deno.test("assess: an exact fit, or a recipe that already answers, wins over extending", () => {
  const fit = assess(
    [candidate("@webframp/github")],
    "packaged_script",
    [],
    OURS,
    "@puddleworks/exchange",
  );
  assertEquals(fit.verdict, "recipe-in-pack");
  const done = assess(
    [],
    "packaged_script",
    [{ phrase: "open prs", recipe: "github-open-prs", extension: null }],
    OURS,
    "@puddleworks/exchange",
  );
  assertEquals(done.verdict, "done");
});

Deno.test("assess: only one of our own extensions can be extended", () => {
  assertThrows(
    () => assess([], "packaged_script", [], OURS, "@webframp/github"),
    Error,
    "not in one of our collectives",
  );
});
