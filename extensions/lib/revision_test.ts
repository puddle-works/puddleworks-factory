/**
 * Tests for what changed between two versions of an outcome spec, and the
 * change plan built from it.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/revision_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  type OutcomeSpec,
  parseOutcomeSpec,
} from "../contracts/outcome_spec_v1.ts";
import { changePlan, extensionPlan, specChanges } from "./revision.ts";

const V1 = (() => {
  const p = parseOutcomeSpec(JSON.parse(Deno.readTextFileSync(
    new URL(
      "../../docs/contracts/outcome-spec.v1.example.json",
      import.meta.url,
    ),
  )));
  if (!p.ok) throw new Error(p.problems.join("; "));
  return p.spec;
})();

function v2(edit: (s: OutcomeSpec["specification"]) => void): OutcomeSpec {
  const next = structuredClone(V1);
  next.specification.version = 2;
  edit(next.specification);
  return next;
}

Deno.test("revision: the same spec at a new version has no changes", () => {
  assertEquals(specChanges(V1, v2(() => {})), []);
  assertStringIncludes(
    changePlan("app", V1, v2(() => {}), []),
    "Nothing in the specification changed",
  );
});

Deno.test("revision: an item moved into scope is added there and removed from out", () => {
  const now = v2((s) => {
    s.scope.out = ["Prices and invoices"];
    s.scope.in.push("Sending orders to suppliers");
  });
  assertEquals(specChanges(V1, now), [
    { section: "scope.in", kind: "added", text: "Sending orders to suppliers" },
    {
      section: "scope.out",
      kind: "removed",
      text: "Sending orders to suppliers",
    },
  ]);
});

Deno.test("revision: a criterion keeps its id, so rewording it is a change", () => {
  const now = v2((s) => {
    s.acceptanceCriteria[0].text = "A count can be entered in under 20 seconds";
    s.acceptanceCriteria = s.acceptanceCriteria.filter((c) => c.id !== "AC3");
    s.acceptanceCriteria.push({ id: "AC4", text: "Two stockrooms" });
  });
  const changes = specChanges(V1, now);
  assertEquals(changes.map((c) => [c.kind, c.text.split(":")[0]]), [
    ["changed", "AC1"],
    ["added", "AC4"],
    ["removed", "AC3"],
  ]);
  assertEquals(
    changes[0].was,
    "AC1: A count for one item can be entered in under 30 seconds",
  );
});

Deno.test("revision: the plan quotes the reason and says what each change affects", () => {
  const now = v2((s) => {
    s.changeSummary = "The owner wants orders sent too.";
    s.recipe!.examples.push({
      phrase: "what do we order",
      answer: "The list.",
    });
  });
  const plan = changePlan("stock", V1, now, specChanges(V1, now));
  assertStringIncludes(plan, "spec version 1 to 2");
  assertStringIncludes(
    plan,
    "Why it changed: The owner wants orders sent too.",
  );
  assertStringIncludes(plan, "- recipe.examples, added: what do we order");
  assertStringIncludes(plan, "Widen or narrow the recipe workflow's pattern");
  assertEquals(plan.includes("- scope.in:"), false);
});

Deno.test("revision: a missing reason is said, not left blank", () => {
  assertStringIncludes(
    changePlan("stock", V1, v2(() => {}), []),
    "Why it changed: (the export doesn't say)",
  );
});

// revise brings spec/app-spec.json's out-of-scope list and phrases up to the
// request the app was built for. A later request's it leaves alone, and the
// plan must not say otherwise.
Deno.test("revision: the plan for a later request's new version doesn't say the app spec follows it", () => {
  const now = v2((s) => {
    s.scope.out = ["Prices"];
    s.recipe!.examples.push({ phrase: "what do we order", answer: "A list." });
  });
  const changes = specChanges(V1, now);
  const first = changePlan("stock", V1, now, changes);
  assertStringIncludes(first, "spec/app-spec.json's outOfScope now follows it");
  assertStringIncludes(first, "spec/app-spec.json's recipe now follows it");
  const later = changePlan("stock", V1, now, changes, { later: true });
  assertEquals(later.includes("now follows it"), false, later);
  assertStringIncludes(
    later,
    "- scope.out: spec/app-spec.json's outOfScope is the whole app's and was not changed.",
  );
  assertStringIncludes(
    later,
    "- recipe.examples: spec/app-spec.json's recipe holds the phrases of the request the app was built for and was not changed.",
  );
  assertStringIncludes(later, "its entry in spec/app-spec.json's requests");
  // What the builder does about the code is the same.
  assertStringIncludes(later, "readiness checks each phrase again");
});

// A later request changes an app that is already built: the plan says what
// the request adds, beside what the app is today.
Deno.test("revision: the plan for another request says what it asks and what the app is today", () => {
  const b = structuredClone(V1);
  b.request.id = "req-b";
  b.request.title = "Start a lead for a handoff";
  b.request.url = "https://capture.example.com/requests/req-b";
  b.specification.scope.in = ["A startLead method"];
  b.specification.acceptanceCriteria = [{ id: "L1", text: "A lead starts" }];
  b.specification.recipe = {
    examples: [{ phrase: "start a lead for 12", answer: "The lead's name." }],
    pieces: [],
    whenEmpty: "No handoff with that number.",
  };
  const plan = extensionPlan(
    "stock",
    { purpose: "Count the stock.", outOfScope: ["Sending orders"] },
    b,
  );
  assertStringIncludes(plan, "# Change plan: stock, for another request");
  assertStringIncludes(plan, "Start a lead for a handoff (version 1)");
  assertStringIncludes(plan, "https://capture.example.com/requests/req-b");
  assertStringIncludes(plan, "- A startLead method");
  assertStringIncludes(plan, "- L1: A lead starts");
  assertStringIncludes(plan, '- "start a lead for 12": The lead\'s name.');
  assertStringIncludes(plan, "No handoff with that number.");
  // The app as it is, so a clash with what it rules out is seen.
  assertStringIncludes(plan, "Count the stock.");
  assertStringIncludes(plan, "- Sending orders");
  assertStringIncludes(plan, "spec/requests/req-b/acceptance.json");
  assertStringIncludes(plan, "keep everything else as it is");
});

// puddleworks-factory#168: the plan says where the change goes, what it must
// keep working, and what the app must never do, each with a test.
Deno.test("revision: the plan for another request says where the change goes, what stays compatible and the invariants", () => {
  const b = structuredClone(V1);
  b.request.id = "req-b";
  const app = {
    purpose: "Count the stock.",
    outOfScope: ["Sending orders", "Writing to the till"],
    inputs: ["store", "week"],
    settings: ["apiToken"],
  };
  const plan = extensionPlan("stock", app, b, {
    extension: "@puddleworks/stock",
    method: "count",
    failed: ["wholeJob", "settings"],
  });
  const where = plan.slice(
    plan.indexOf("## Where the change goes"),
    plan.indexOf("## Compatibility"),
  );
  assertStringIncludes(where, "Closest method: @puddleworks/stock count");
  assertStringIncludes(where, "- wholeJob: ");
  assertStringIncludes(where, "- settings: ");
  assertEquals(where.includes("- output: "), false, where);
  assertStringIncludes(where, "A new method, or a broader count");
  assertStringIncludes(where, "A new setting");
  assertEquals(where.includes("A new input on"), false, where);
  const compatible = plan.slice(
    plan.indexOf("## Compatibility"),
    plan.indexOf("## Invariants"),
  );
  for (const name of ["`store`", "`week`", "`apiToken`", "breaking"]) {
    assertStringIncludes(compatible, name);
  }
  const invariants = plan.slice(plan.indexOf("## Invariants"));
  assertStringIncludes(invariants, "- Never Sending orders");
  assertStringIncludes(invariants, "- Never Writing to the till");
  assertStringIncludes(invariants, "keep their names and behaviour");
  assertStringIncludes(invariants, "a test");

  // A new method: no closest one, so nothing failed.
  const adds = extensionPlan("stock", app, b, {
    extension: "@puddleworks/stock",
    method: null,
    failed: [],
  });
  assertStringIncludes(adds, "Closest method: none, so the change adds one");
  assertStringIncludes(adds, "A new method");
  // No assessment named, and an app with no inputs, settings or out of scope.
  const bare = extensionPlan("stock", { purpose: "P", outOfScope: [] }, b);
  assertStringIncludes(bare, "No assessment was named");
  assertStringIncludes(bare, "No inputs.");
  assertStringIncludes(bare, "No settings.");
  assertStringIncludes(bare, "## Invariants");
});

// BUILD-TARGET a: the plan says which factory builds the request, from
// specification.change, and says nothing when the spec doesn't say.
Deno.test("revision: the plan for another request says which factory builds it", () => {
  const app = {
    purpose: "Count.",
    outOfScope: [],
    extension: "@puddleworks/stock",
  };
  const b = structuredClone(V1);
  b.request.id = "req-b";
  const section = (plan: string) =>
    plan.includes("## Which factory builds it")
      ? plan.slice(
        plan.indexOf("## Which factory builds it"),
        plan.indexOf("## What the request asks for"),
      )
      : "";
  assertEquals(section(extensionPlan("stock", app, b)), "");

  b.specification.change = { kind: "update", extension: "@puddleworks/stock" };
  const own = section(extensionPlan("stock", app, b));
  assertStringIncludes(own, "updates @puddleworks/stock.");
  assertStringIncludes(own, "@puddleworks/stock has no factory of its own yet");
  assertStringIncludes(own, "needs a factory of its own");
  assertStringIncludes(own, "Say so when you report the build.");

  b.specification.change = { kind: "update", extension: "@puddleworks/till" };
  const other = section(extensionPlan("stock", app, b));
  assertStringIncludes(other, "updates @puddleworks/till, not stock");
  assertEquals(other.includes("no factory of its own"), false, other);

  // The same name in another scope is another extension.
  b.specification.change = { kind: "update", extension: "@other/stock" };
  const scope = section(extensionPlan("stock", app, b));
  assertStringIncludes(scope, "updates @other/stock, not stock");
  assertEquals(scope.includes("no factory of its own"), false, scope);

  b.specification.change = { kind: "new" };
  const fresh = section(extensionPlan("stock", app, b));
  assertStringIncludes(fresh, "for a new extension, not a change to stock");
});

Deno.test("revision: a request with no phrases or criteria says so in its plan", () => {
  const b = structuredClone(V1);
  b.specification.acceptanceCriteria = [];
  delete b.specification.recipe;
  const plan = extensionPlan("stock", { purpose: "P", outOfScope: [] }, b);
  assertStringIncludes(plan, "No acceptance criteria were agreed.");
  assertStringIncludes(plan, "No phrases were agreed.");
});

// The app definition (ADR 0004) is written by render with the draft. revise
// and extend write no code and no manifest, so their plans say who keeps it.
Deno.test("revision: both plans say to keep the app definition in step, or to write it for an older app", () => {
  const now = v2((s) => {
    s.scope.out.push("Sending orders");
  });
  const b = structuredClone(V1);
  b.request.id = "req-b";
  for (
    const plan of [
      changePlan("stock", V1, now, specChanges(V1, now)),
      changePlan("stock", V1, now, specChanges(V1, now), { later: true }),
      extensionPlan("stock", { purpose: "Count.", outOfScope: [] }, b),
    ]
  ) {
    assertStringIncludes(plan, "stock.app-definition.json");
    assertStringIncludes(plan, "additionalFiles");
    assertStringIncludes(plan, "docs/contracts/app-definition.md");
  }
});

// Capture's export has fields this copy of the contract doesn't name (security,
// kind, a recipe's whenEmpty). A change to one is still a change.
Deno.test("revision: a field the plan has no section for still shows as changed", () => {
  const now = v2((s) => {
    Object.assign(s, { security: ["Reads stock only"], kind: "app" });
    (s as Record<string, unknown>).recipe = {
      ...s.recipe,
      whenEmpty: "Nothing to reorder",
    };
  });
  const changes = specChanges(V1, now);
  assertEquals(changes, [
    {
      section: "recipe",
      kind: "changed",
      text: '{"whenEmpty":"Nothing to reorder"}',
      was: '{"whenEmpty":"Nothing needs reordering."}',
    },
    { section: "security", kind: "added", text: '["Reads stock only"]' },
    { section: "kind", kind: "added", text: "app" },
  ]);
  const plan = changePlan("app", V1, now, changes);
  assertStringIncludes(plan, '- security, added: ["Reads stock only"]');
  assertEquals(plan.includes("undefined"), false, plan);
});

// The copies hide emails, so a change to an address alone compares equal.
Deno.test("revision: says so when the hash moved but nothing it shows did", () => {
  const now = v2(() => {});
  now.agreement.specHash = "f".repeat(64);
  const plan = changePlan("app", V1, now, []);
  assertEquals(plan.includes("Nothing in the specification changed"), false);
  assertStringIncludes(plan, "this plan can't show");
});

// An example is {phrase, answer}, and revise writes the new answer into the
// app spec, so a changed answer is a change the plan must show.
Deno.test("revision: a recipe example's new answer shows, alone or with another change", () => {
  const answer = (s: OutcomeSpec["specification"]) => {
    s.recipe!.examples[0] = {
      ...s.recipe!.examples[0],
      answer:
        "Each item below its minimum, with how many to order and from whom.",
    };
  };
  const alone = specChanges(V1, v2(answer));
  assertEquals(alone, [{
    section: "recipe.examples",
    kind: "changed",
    text:
      "what needs reordering this week: Each item below its minimum, with how many to order and from whom.",
    was:
      "what needs reordering this week: Each item below its minimum level, with how many to order.",
  }]);
  const both = specChanges(
    V1,
    v2((s) => {
      answer(s);
      s.constraints.push("Runs offline");
    }),
  );
  assertEquals(both.map((c) => c.section), ["constraints", "recipe.examples"]);
});

// Equal objects with keys in another order are the same value.
Deno.test("revision: a field's keys in another order are no change", () => {
  const now = v2((s) => {
    const r = s.recipe as unknown as Record<string, unknown>;
    (s as Record<string, unknown>).recipe = Object.fromEntries(
      Object.entries(r).reverse(),
    );
    Object.assign(s, { effects: { kind: "read", changes: [] } });
  });
  const was = structuredClone(V1);
  Object.assign(was.specification, { effects: { changes: [], kind: "read" } });
  assertEquals(specChanges(was, now), []);
});

// A copy kept by an older Factory has no candidateExtensions or kind; empty
// and default values there are the same as none.
Deno.test("revision: a field the older copy lacks is no change when it is empty or the default", () => {
  const old = structuredClone(V1) as unknown as {
    specification: Record<string, unknown> & {
      recipe: Record<string, unknown>;
    };
  };
  delete old.specification.recipe.candidateExtensions;
  const now = v2((s) => Object.assign(s, { kind: "recipe", security: [] }));
  assertEquals(specChanges(old as unknown as OutcomeSpec, now), []);
});

// Only a hidden email is left that the plan can't show, but say it plainly.
Deno.test("revision: an unshowable change doesn't claim to be an address", () => {
  const now = v2(() => {});
  now.agreement.specHash = "f".repeat(64);
  const plan = changePlan("app", V1, now, []);
  assertEquals(plan.includes("it may be an address"), false, plan);
});
