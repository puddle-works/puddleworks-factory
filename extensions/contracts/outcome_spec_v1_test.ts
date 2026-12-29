/**
 * Tests for Factory's copy of the outcome spec contract,
 * puddleworks.dev/outcome-spec/v1.
 *
 * Run with:
 *   ~/.swamp/deno/deno test --allow-read extensions/contracts/outcome_spec_v1_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  OUTCOME_SPEC_V1,
  parseOutcomeSpec,
  withoutPeople,
} from "./outcome_spec_v1.ts";

/** The contract's example. */
const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/outcome-spec.v1.example.json",
      import.meta.url,
    ),
  ),
);

function problemsOf(value: unknown): string[] {
  const result = parseOutcomeSpec(value);
  return result.ok ? [] : result.problems;
}

Deno.test("outcome-spec: the example parses", () => {
  const result = parseOutcomeSpec(EXAMPLE);
  assertEquals(result.ok, true);
  if (result.ok) {
    assertEquals(result.spec.format, OUTCOME_SPEC_V1);
    assertEquals(result.spec.specification.version, 1);
    assertEquals(result.spec.specification.acceptanceCriteria.length, 4);
  }
});

Deno.test("outcome-spec: another format is refused by name", () => {
  const problems = problemsOf({
    ...EXAMPLE,
    format: "puddleworks.dev/outcome-spec/v2",
  });
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], OUTCOME_SPEC_V1);
});

Deno.test("outcome-spec: an app spec is refused as not an outcome spec", () => {
  const problems = problemsOf({
    apiVersion: "puddleworks.dev/app-spec/v1",
    kind: "AppSpec",
  });
  assertStringIncludes(problems.join(" "), OUTCOME_SPEC_V1);
});

Deno.test("outcome-spec: the request link is required", () => {
  const spec = structuredClone(EXAMPLE);
  delete spec.request.url;
  const problems = problemsOf(spec);
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "request.url");
});

Deno.test("outcome-spec: the agreed version and hash are required", () => {
  const spec = structuredClone(EXAMPLE);
  delete spec.specification.version;
  delete spec.agreement.specHash;
  const problems = problemsOf(spec);
  assertEquals(problems.length, 2);
  assertStringIncludes(problems.join(" "), "specification.version");
  assertStringIncludes(problems.join(" "), "agreement.specHash");
});

Deno.test("outcome-spec: a v1 reader ignores fields it does not know", () => {
  const result = parseOutcomeSpec({ ...EXAMPLE, priority: "high" });
  assertEquals(result.ok, true);
  if (result.ok) assertEquals("priority" in result.spec, false);
});

Deno.test("outcome-spec: the example shows the optional fields; Factory keeps the recipe it uses", () => {
  assertEquals(typeof EXAMPLE.request.requestedPhrase, "string");
  assertEquals(typeof EXAMPLE.specification.recipe, "object");
  const result = parseOutcomeSpec(EXAMPLE);
  assertEquals(result.ok, true);
  if (result.ok) {
    assertEquals("requestedPhrase" in result.spec.request, false);
    const recipe = result.spec.specification.recipe!;
    assertEquals(
      recipe.examples.map((e) => e.phrase),
      EXAMPLE.specification.recipe.examples.map((e: { phrase: string }) =>
        e.phrase
      ),
    );
    assertEquals("candidateExtensions" in recipe, false);
  }
});

Deno.test("outcome-spec: a recipe piece has a known shape", () => {
  const spec = structuredClone(EXAMPLE);
  spec.specification.recipe.pieces = [{ name: "n", shape: "colour" }];
  assertEquals(parseOutcomeSpec(spec).ok, false);
});

Deno.test("outcome-spec: a spec without the optional fields still parses", () => {
  const spec = structuredClone(EXAMPLE);
  delete spec.request.requestedPhrase;
  delete spec.specification.recipe;
  assertEquals(parseOutcomeSpec(spec).ok, true);
});

// Capture's spec kinds (F6a): an app needn't have a recipe.
Deno.test("outcome-spec: an app spec's kind is kept, and it needs no recipe", () => {
  const spec = structuredClone(EXAMPLE);
  spec.specification.kind = "app";
  delete spec.specification.recipe;
  const result = parseOutcomeSpec(spec);
  assertEquals(result.ok, true);
  if (result.ok) assertEquals(result.spec.specification.kind, "app");
  const recipe = parseOutcomeSpec(EXAMPLE);
  if (recipe.ok) assertEquals(recipe.spec.specification.kind, undefined);
});

// Capture's item 3: proportionate Define fields, all optional.
const DEFINE = {
  risk: "medium",
  complexity: "large",
  security: ["Reads the vault only"],
  approvers: ["Priya Shah"],
  environment: "the owner's desk",
  operationalExpectations: ["Runs daily before 9am"],
};

Deno.test("outcome-spec: Capture's risk, complexity and other Define fields are kept", () => {
  const spec = structuredClone(EXAMPLE);
  Object.assign(spec.specification, DEFINE);
  const result = parseOutcomeSpec(spec);
  assertEquals(result.ok, true);
  if (result.ok) {
    const kept: Record<string, unknown> = result.spec.specification;
    for (const [field, value] of Object.entries(DEFINE)) {
      assertEquals(kept[field], value, field);
    }
  }
  for (
    const [field, value] of [["risk", "extreme"], ["complexity", "medium"]]
  ) {
    const bad = structuredClone(spec);
    bad.specification[field] = value;
    const problems = problemsOf(bad);
    assertEquals(problems.length, 1, field);
    assertStringIncludes(problems[0], `specification.${field}`);
  }
});

Deno.test("outcome-spec: a kind that isn't recipe or app is refused", () => {
  const spec = structuredClone(EXAMPLE);
  spec.specification.kind = "service";
  const problems = problemsOf(spec);
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "specification.kind");
});

// BUILD-TARGET a: Capture records whether a build is new or an update, and
// which extension an update changes.
Deno.test("outcome-spec: a change is new, or an update naming its extension", () => {
  for (
    const change of [
      { kind: "new" },
      { kind: "update", extension: "@puddleworks/stock-count" },
      { kind: "update", extension: "@puddleworks/stock/count" },
    ]
  ) {
    const spec = structuredClone(EXAMPLE);
    spec.specification.change = change;
    const result = parseOutcomeSpec(spec);
    assertEquals(result.ok, true, JSON.stringify(change));
    if (result.ok) {
      assertEquals<unknown>(result.spec.specification.change, change);
    }
  }
  for (
    const change of [
      { kind: "update" },
      { kind: "update", extension: "stock-count" },
      { kind: "update", extension: "@puddleworks/" },
      { kind: "update", extension: "@puddleworks/Stock count" },
      { kind: "rewrite" },
      "update",
    ]
  ) {
    const spec = structuredClone(EXAMPLE);
    spec.specification.change = change;
    const problems = problemsOf(spec);
    assertEquals(problems.length, 1, JSON.stringify(change));
    assertStringIncludes(problems[0], "specification.change");
  }
});

Deno.test("outcome-spec: the contract doc says which fields are optional", async () => {
  const doc = (await Deno.readTextFile(
    new URL("../../docs/contracts/outcome-spec.md", import.meta.url),
  )).replace(/\s+/g, " ");
  assertStringIncludes(doc, "`request.requestedPhrase`");
  assertStringIncludes(doc, "`specification.recipe`");
  assertStringIncludes(doc, "`specification.kind`");
  assertStringIncludes(doc, "`specification.change`");
  for (const field of Object.keys(DEFINE)) {
    assertStringIncludes(doc, `\`specification.${field}\``);
  }
  assertEquals(doc.includes("Every field is required."), false);
  assertEquals(doc.includes("does not read them yet"), false);
});

Deno.test("outcome-spec: the request link is an http or https URL", () => {
  for (const url of ["ftp://capture.acme.io/r/1", "javascript:alert(1)"]) {
    const spec = structuredClone(EXAMPLE);
    spec.request.url = url;
    const problems = problemsOf(spec);
    assertEquals(problems.length, 1, url);
    assertStringIncludes(problems[0], "request.url");
  }
});

Deno.test("outcome-spec: the agreement has a spec hash", () => {
  const spec = structuredClone(EXAMPLE);
  spec.agreement.specHash = "";
  const problems = problemsOf(spec);
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "agreement.specHash");
});

// The copy goes in the app's repo, which goes public with its whole history.
Deno.test("outcome-spec: the copy for the app's repo names nobody, and keeps the phrases", () => {
  const spec = structuredClone(EXAMPLE);
  spec.participants.push({ role: "team_lead", name: "Mo", email: "" });
  spec.request.initialDescription = "Priya Shah and Tom Reyes asked. Mode: all";
  spec.specification.approvers = ["Priya Shah", "Ann Other"];
  spec.specification.recipe.examples[0].phrase = "stock for Priya Shah";
  const copy = withoutPeople(spec);
  assertEquals(copy.agreement.agreedBy, { name: "Owner", email: "" });
  assertEquals(
    copy.participants.map((p: { name: string }) => p.name),
    ["Owner", "Builder", "Team lead"],
  );
  // #233 (ADR 0030): the request's own words stay on its page.
  assertEquals(copy.request.initialDescription, "(on the request's page)");
  // deno-lint-ignore no-explicit-any
  const kept = copy.specification as any;
  assertEquals(kept.approvers, ["Owner", "Ann Other"]);
  // An agreed phrase is what a recipe must answer, so it stays as agreed; the
  // names check refuses it, and a person decides.
  assertEquals(kept.recipe.examples[0].phrase, "stock for Priya Shah");
  // Copying a copy changes nothing more.
  assertEquals(withoutPeople(copy), copy);
});

// #233: whoever asked an open question is named in the copy by their role, a
// participant by their own role and anyone else as "Participant", so no name
// reaches the app's repo through askedBy, a one-word name included.
Deno.test("outcome-spec: the copy names each open question's asker by role only", () => {
  const spec = structuredClone(EXAMPLE);
  spec.participants.push({ role: "team_lead", name: "Mo", email: "mo@x.io" });
  spec.agreement.agreedBy = { name: "Dana Lee", email: "dana@x.io" };
  spec.request.currentProcess = "Mo counts the shelves, then Dana checks.";
  const asked = ["Tom Reyes", " Priya Shah ", "Mo", "Dana Lee", "Ann Other"];
  spec.openQuestions = asked.map((askedBy, i) => ({
    question: `Question ${i}?`,
    askedBy,
    askedAt: "2026-10-07T08:45:00.000Z",
  }));
  const copy = withoutPeople(spec);
  assertEquals(
    copy.openQuestions.map((q: { askedBy: string }) => q.askedBy),
    ["Builder", "Owner", "Team lead", "Owner", "Participant"],
  );
  assertEquals(
    copy.openQuestions.map((q: { question: string }) => q.question),
    asked.map((_, i) => `Question ${i}?`),
  );
  // The request's own words stay on its page (Y342 a).
  assertEquals(
    [copy.request.initialDescription, copy.request.currentProcess],
    ["(on the request's page)", "(on the request's page)"],
  );
  assertEquals(parseOutcomeSpec(copy).ok, true);
  // No participant's name, nor the agreeing person's, nor any email, is in
  // a field that names a person.
  const named = [
    ...copy.participants.flatMap((p: { name: string; email: string }) => [
      p.name,
      p.email,
    ]),
    copy.agreement.agreedBy.name,
    copy.agreement.agreedBy.email,
    ...copy.openQuestions.map((q: { askedBy: string }) => q.askedBy),
  ].join("\n");
  for (
    const who of ["Priya", "Shah", "Tom", "Reyes", "Mo", "Dana", "Ann", "@"]
  ) {
    assertEquals(named.includes(who), false, `${who} in ${named}`);
  }
  // Copying a copy changes nothing more.
  assertEquals(withoutPeople(copy), copy);
});
