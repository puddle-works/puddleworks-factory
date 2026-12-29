/**
 * Tests for prefilling an app spec from an agreed outcome spec.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/prefill_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { prefillAppSpec, slugFrom, type StarterSpec } from "./prefill.ts";
import { parseAppSpec } from "../contracts/app_spec_v1.ts";
import {
  type OutcomeSpec,
  parseOutcomeSpec,
} from "../contracts/outcome_spec_v1.ts";

const parsed = parseOutcomeSpec(
  JSON.parse(
    await Deno.readTextFile(
      new URL(
        "../../docs/contracts/outcome-spec.v1.example.json",
        import.meta.url,
      ),
    ),
  ),
);
if (!parsed.ok) throw new Error(parsed.problems.join("\n"));
const OUTCOME: OutcomeSpec = parsed.spec;

/** What a builder decides on top of the prefill for the example. */
function decide(spec: StarterSpec): StarterSpec {
  const s = structuredClone(spec);
  s.specification.inputs = [
    {
      name: "itemCode",
      type: "string",
      description: "Item counted",
      required: true,
    },
  ];
  s.specification.output = "The reorder list.";
  s.delivery.method = "packaged_script";
  return s;
}

Deno.test("prefill: does not offer the deprecated workflow_form", () => {
  const { toDecide } = prefillAppSpec(OUTCOME);
  const method = toDecide.find((t) => t.startsWith("delivery.method:"))!;
  assertStringIncludes(method, "packaged_script");
  assertEquals(method.includes("workflow_form"), false);
});

Deno.test("prefill: copies what the outcome spec says", () => {
  const { spec } = prefillAppSpec(OUTCOME);
  assertEquals(spec.apiVersion, "puddleworks.dev/app-spec/v1");
  assertEquals(spec.kind, "AppSpec");
  assertEquals(spec.name, "weekly-stock-count-and-reorder-list");
  assertEquals(spec.title, "Weekly stock count and reorder list");
  assertEquals(
    spec.specification.purpose,
    OUTCOME.specification.desiredOutcome,
  );
  assertEquals(spec.specification.outOfScope, [
    "Sending orders to suppliers",
    "Prices and invoices",
  ]);
  // A role, never a name or an email: the app's repo goes public (ADR 0008).
  assertEquals(spec.specification.recordedBy, "Owner");
  assertEquals(spec.specification.recordedAt, "2026-10-07T08:45:00.000Z");
});

Deno.test("prefill: links back to where the spec was agreed", () => {
  const { spec } = prefillAppSpec(OUTCOME);
  assertEquals(spec.source, {
    url: OUTCOME.request.url,
    version: 1,
    specHash: OUTCOME.agreement.specHash,
  });
});

Deno.test("prefill: leaves inputs, output, settings and delivery to the builder", () => {
  const { spec, toDecide } = prefillAppSpec(OUTCOME);
  assertEquals(spec.specification.inputs, []);
  assertEquals(spec.specification.output, "");
  assertEquals(spec.specification.settings, []);
  assertEquals(spec.delivery.method, "");
  const fields = toDecide.map((t) => t.split(":")[0]);
  assertEquals(fields, [
    "name",
    "specification.purpose",
    "specification.inputs",
    "specification.output",
    "specification.settings",
    "delivery.method",
  ]);
});

Deno.test("prefill: a suggested name with a reserved prefix is flagged to change", () => {
  for (const prefix of ["prefill", "build-result", "visibility", "readiness"]) {
    const outcome = structuredClone(OUTCOME);
    outcome.request.title = `${prefix.replace("-", " ")} for stock`;
    const { spec, toDecide } = prefillAppSpec(outcome);
    assertEquals(spec.name, `${prefix}-for-stock`);
    const name = toDecide.find((t) => t.startsWith("name:"))!;
    assertStringIncludes(name, `"${prefix}-"`);
    assertStringIncludes(name, "pick another name");
  }
});

Deno.test("prefill: a suggested name of latest, which swamp keeps, is flagged", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.request.title = "Latest";
  const { spec, toDecide } = prefillAppSpec(outcome);
  assertEquals(spec.name, "latest");
  const name = toDecide.find((t) => t.startsWith("name:"))!;
  assertStringIncludes(name, "swamp keeps for itself");
});

Deno.test("prefill: a suggested name a built-in recipe has is flagged to change", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.request.title = "Git status";
  const { spec, toDecide } = prefillAppSpec(outcome);
  assertEquals(spec.name, "git-status");
  const name = toDecide.find((t) => t.startsWith("name:"))!;
  assertStringIncludes(name, "recipe engine ships with");
  assertStringIncludes(name, "pick another name");
});

Deno.test("prefill: a suggested name that reads as a secret is flagged to change", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.request.title = "xoxb team reminders";
  const { spec, toDecide } = prefillAppSpec(outcome);
  assertEquals(spec.name, "xoxb-team-reminders");
  const name = toDecide.find((t) => t.startsWith("name:"))!;
  assertStringIncludes(name, "reads as a secret");
  assertStringIncludes(name, "pick another name");
});

Deno.test("prefill: an ordinary suggested name is not flagged", () => {
  const { toDecide } = prefillAppSpec(OUTCOME);
  const name = toDecide.find((t) => t.startsWith("name:"))!;
  assertEquals(name.includes("pick another name"), false);
});

Deno.test("prefill: the starter is not buildable until the builder decides", () => {
  const { spec } = prefillAppSpec(OUTCOME);
  assertEquals(parseAppSpec(spec).ok, false);
});

Deno.test("prefill: once the builder decides, it is a valid app spec that keeps the link", () => {
  const result = parseAppSpec(decide(prefillAppSpec(OUTCOME).spec));
  assertEquals(result.ok, true, JSON.stringify(result));
  if (result.ok) assertEquals(result.spec.source?.version, 1);
});

Deno.test("prefill: an agreement with no usable time is left to the builder", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.agreement.agreedAt = "last week";
  const { spec, toDecide } = prefillAppSpec(outcome);
  assertEquals(spec.specification.recordedAt, "");
  const fields = toDecide.map((t) => t.split(":")[0]);
  assertEquals(fields.includes("specification.recordedAt"), true);
});

Deno.test("prefill: nobody the agreement names is in the app spec", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.agreement.agreedBy.email = "priya.shah@acme-stores.co.uk";
  const result = parseAppSpec(decide(prefillAppSpec(outcome).spec));
  assertEquals(result.ok, true, JSON.stringify(result));
  if (result.ok) {
    assertEquals(result.spec.specification.recordedBy, "Owner");
  }
  const text = JSON.stringify(prefillAppSpec(outcome));
  assertEquals(/acme-stores|Priya|Tom Reyes/.test(text), false, text);
});

Deno.test("prefill: open questions and missing acceptance criteria are warned about", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.openQuestions = [
    {
      question: "Which phones?",
      askedBy: "Tom Reyes",
      askedAt: "2026-10-07T08:00:00.000Z",
    },
  ];
  outcome.specification.acceptanceCriteria = [];
  const { warnings } = prefillAppSpec(outcome);
  assertEquals(warnings.length, 2);
  assertStringIncludes(warnings.join(" "), "Which phones?");
  assertStringIncludes(warnings.join(" "), "acceptance criteria");
});

Deno.test("prefill: the example has nothing to warn about", () => {
  assertEquals(prefillAppSpec(OUTCOME).warnings, []);
});

// BUILD-TARGET a: specification.change says which factory builds it. No
// extension has a factory of its own yet, so an update is built by the main
// Factory in the extension's repo, and recorded as needing one.
Deno.test("prefill: a spec with no change, or a new one, goes to the main Factory as before", () => {
  const unknown = prefillAppSpec(OUTCOME);
  assertEquals(unknown.route, {
    change: "unknown",
    extension: null,
    factory: null,
    needsOwnFactory: false,
  });
  const outcome = structuredClone(OUTCOME);
  outcome.specification.change = { kind: "new" };
  const fresh = prefillAppSpec(outcome);
  assertEquals(fresh.route, {
    change: "new",
    extension: null,
    factory: null,
    needsOwnFactory: false,
  });
  assertEquals(fresh.warnings, []);
  assertEquals(fresh.spec, unknown.spec);
});

Deno.test("prefill: an update says the extension has no factory yet and is changed in its own repo", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.specification.change = {
    kind: "update",
    extension: "@puddleworks/stock-count",
  };
  const { route, warnings, spec } = prefillAppSpec(outcome);
  assertEquals(route, {
    change: "update",
    extension: "@puddleworks/stock-count",
    factory: null,
    needsOwnFactory: true,
  });
  assertEquals(warnings.length, 1);
  for (
    const want of [
      "updates @puddleworks/stock-count",
      "build no new app",
      "Changing an app for another request",
      "@puddleworks/stock-count has no factory of its own yet",
      "in @puddleworks/stock-count's own repo",
      "needs a factory of its own",
    ]
  ) assertStringIncludes(warnings[0], want);
  // The build isn't refused: the starter is written as before.
  assertEquals(spec, prefillAppSpec(OUTCOME).spec);
});

// Y1588 a: an update to an extension with a factory of its own is handed
// there; the route names where, and nothing says it needs one.
Deno.test("prefill: an update to an extension with its own factory names where that factory lives", () => {
  const outcome = structuredClone(OUTCOME);
  outcome.specification.change = {
    kind: "update",
    extension: "@puddleworks/stock-count",
  };
  const at = "https://ampcode.com/@puddleworks/stock-count";
  const listed = prefillAppSpec(outcome, [
    { extension: "@puddleworks/other", at: "https://github.com/x/other" },
    { extension: "@puddleworks/stock-count", at },
  ]);
  assertEquals(listed.route, {
    change: "update",
    extension: "@puddleworks/stock-count",
    factory: at,
    needsOwnFactory: false,
  });
  assertEquals(listed.warnings.length, 1);
  assertStringIncludes(listed.warnings[0], `has its own factory, at ${at}`);
  assertStringIncludes(listed.warnings[0], "not the main Factory");
  assertEquals(listed.warnings[0].includes("no factory of its own"), false);
  // Another extension listed changes nothing for this one.
  const unlisted = prefillAppSpec(outcome, [
    { extension: "@puddleworks/other", at: "https://github.com/x/other" },
  ]);
  assertEquals(unlisted.route.factory, null);
  assertEquals(unlisted.route.needsOwnFactory, true);
  // A new extension is never handed elsewhere.
  outcome.specification.change = { kind: "new" };
  assertEquals(
    prefillAppSpec(outcome, [{ extension: "@puddleworks/stock-count", at }])
      .route.factory,
    null,
  );
});

Deno.test("slug: titles become slugs the app spec accepts", () => {
  const cases: Array<[string, string]> = [
    ["Weekly stock count", "weekly-stock-count"],
    ["  Café: re-order -- list! ", "cafe-re-order-list"],
    ["2026 budget", "2026-budget"],
    [
      "A very long title that goes on and on well past forty characters",
      "a-very-long-title-that-goes-on-and-on",
    ],
    ["!!!", "app"],
  ];
  for (const [title, slug] of cases) {
    assertEquals(slugFrom(title), slug, title);
    assertEquals(/^[a-z0-9][a-z0-9-]*$/.test(slug), true, slug);
  }
});

Deno.test("prefill: the factory-build skill does not offer workflow_form either", async () => {
  const skill = await Deno.readTextFile(
    new URL("../../.claude/skills/factory-build/SKILL.md", import.meta.url),
  );
  assertEquals(skill.includes("workflow_form"), false);
  assertStringIncludes(skill, "usually `packaged_script`");
});

const WITH_PIECES: OutcomeSpec = {
  ...OUTCOME,
  specification: {
    ...OUTCOME.specification,
    recipe: {
      examples: [{ phrase: "show issue 42", answer: "Issue 42." }],
      pieces: [{ name: "number", shape: "int" }],
      whenEmpty: "Nothing.",
    },
  },
};

Deno.test("prefill: carries the agreed recipe into the starter", () => {
  const { spec } = prefillAppSpec(WITH_PIECES);
  assertEquals(
    spec.specification.recipe,
    WITH_PIECES.specification.recipe,
  );
});

Deno.test("prefill: says each piece needs an input of its name", () => {
  const { toDecide } = prefillAppSpec(WITH_PIECES);
  const line = toDecide.find((t) => t.startsWith("specification.recipe"));
  assertStringIncludes(line ?? "", "number");
  assertStringIncludes(line ?? "", "input");
});

Deno.test("prefill: a recipe with no phrases, or none at all, stays out", () => {
  for (
    const recipe of [undefined, { examples: [], pieces: [], whenEmpty: "" }]
  ) {
    const outcome = {
      ...OUTCOME,
      specification: { ...OUTCOME.specification, recipe },
    };
    const { spec, toDecide } = prefillAppSpec(outcome);
    assertEquals("recipe" in spec.specification, false);
    assertEquals(toDecide.some((t) => t.includes("recipe")), false);
  }
});

// puddleworks-factory#185: Capture releases an app on its outcome owner's
// acceptance test, never on a recipe, so an app spec gets none.
Deno.test("prefill: an app spec gets no recipe, even with phrases, and the warnings say why", () => {
  const app: OutcomeSpec = {
    ...WITH_PIECES,
    specification: { ...WITH_PIECES.specification, kind: "app" },
  };
  const { spec, toDecide, warnings } = prefillAppSpec(app);
  assertEquals("recipe" in spec.specification, false);
  assertEquals(toDecide.some((t) => t.includes("recipe")), false);
  const why = warnings.find((w) => w.includes("kind: app"));
  assertStringIncludes(why ?? "", "recipe was left out");
  assertStringIncludes(why ?? "", "acceptance test");
});

Deno.test("prefill: a recipe spec, or one with no kind, keeps its recipe and warns of nothing", () => {
  for (const kind of ["recipe", undefined] as const) {
    const outcome: OutcomeSpec = {
      ...WITH_PIECES,
      specification: { ...WITH_PIECES.specification, kind },
    };
    const { spec, warnings } = prefillAppSpec(outcome);
    assertEquals(spec.specification.recipe, WITH_PIECES.specification.recipe);
    assertEquals(warnings, [], String(kind));
  }
});
