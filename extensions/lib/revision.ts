/**
 * What changed between two agreed versions of one request's outcome spec, and
 * the change plan the builder works from to take an existing app to the new
 * version. Nothing here does I/O.
 *
 * @module
 */
import type { OutcomeSpec } from "../contracts/outcome_spec_v1.ts";

/** One change between the versions, in the section it is in. */
export interface SpecChange {
  section: string;
  kind: "added" | "removed" | "changed";
  /** The new text, or the removed text for a removal. */
  text: string;
  /** The text it replaces, for a change. */
  was?: string;
}

/** Added and removed items of a list, in the new and old order. */
function listChanges(
  section: string,
  was: string[],
  now: string[],
): SpecChange[] {
  return [
    ...now.filter((t) => !was.includes(t)).map((text) => ({
      section,
      kind: "added" as const,
      text,
    })),
    ...was.filter((t) => !now.includes(t)).map((text) => ({
      section,
      kind: "removed" as const,
      text,
    })),
  ];
}

/** Every change from the old version's specification to the new one's. */
export function specChanges(old: OutcomeSpec, now: OutcomeSpec): SpecChange[] {
  const a = old.specification;
  const b = now.specification;
  const out: SpecChange[] = [];
  for (const key of ["problemStatement", "desiredOutcome"] as const) {
    if (a[key] !== b[key]) {
      out.push({ section: key, kind: "changed", text: b[key], was: a[key] });
    }
  }
  out.push(...listChanges("scope.in", a.scope.in, b.scope.in));
  out.push(...listChanges("scope.out", a.scope.out, b.scope.out));
  out.push(...listChanges("constraints", a.constraints, b.constraints));
  out.push(...listChanges("assumptions", a.assumptions, b.assumptions));
  // Criteria keep their id across versions, so a reworded one is a change.
  const before = new Map(a.acceptanceCriteria.map((c) => [c.id, c.text]));
  const after = new Map(b.acceptanceCriteria.map((c) => [c.id, c.text]));
  for (const [id, text] of after) {
    const was = before.get(id);
    if (was === undefined) {
      out.push({
        section: "acceptanceCriteria",
        kind: "added",
        text: `${id}: ${text}`,
      });
    } else if (was !== text) {
      out.push({
        section: "acceptanceCriteria",
        kind: "changed",
        text: `${id}: ${text}`,
        was: `${id}: ${was}`,
      });
    }
  }
  for (const [id, text] of before) {
    if (!after.has(id)) {
      out.push({
        section: "acceptanceCriteria",
        kind: "removed",
        text: `${id}: ${text}`,
      });
    }
  }
  out.push(...listChanges(
    "recipe.examples",
    (a.recipe?.examples ?? []).map((e) => e.phrase),
    (b.recipe?.examples ?? []).map((e) => e.phrase),
  ));
  // An example is a phrase and its answer, and revise writes the new answer
  // into the app spec, so a phrase kept with a new answer is a change.
  const example = (e: unknown) => {
    const { phrase, answer, ...more } = e as Record<string, unknown>;
    const tail = answer === undefined ? canonical(more) : String(answer);
    return {
      phrase: String(phrase),
      text: `${phrase}: ${tail}`,
      all: canonical(e),
    };
  };
  const was = new Map(
    (a.recipe?.examples ?? []).map(example).map((e) => [e.phrase, e]),
  );
  for (const e of (b.recipe?.examples ?? []).map(example)) {
    const before = was.get(e.phrase);
    if (before && before.all !== e.all) {
      out.push({
        section: "recipe.examples",
        kind: "changed",
        text: e.text,
        was: before.text,
      });
    }
  }
  // Every other field, those this copy of the contract doesn't name included
  // (security, kind, a recipe's whenEmpty), compared as JSON.
  // An empty value is the same as none, and so is the default kind, so a copy
  // kept by an older Factory, which has neither, doesn't differ by them.
  const rest = (spec: unknown, drop: string[]) =>
    Object.fromEntries(
      Object.entries(spec && typeof spec === "object" ? spec : {})
        .filter(([k, v]) =>
          !drop.includes(k) && !isEmpty(v) && !(k === "kind" && v === "recipe")
        ),
    ) as Record<string, unknown>;
  const others = (s: unknown) => {
    const top = rest(s, KNOWN);
    const recipe = rest((s as { recipe?: unknown }).recipe, ["examples"]);
    if (Object.keys(recipe).length) top.recipe = recipe;
    return top;
  };
  const x = others(a);
  const y = others(b);
  const shown = (v: unknown) => typeof v === "string" ? v : canonical(v);
  for (const key of [...new Set([...Object.keys(x), ...Object.keys(y)])]) {
    if (!(key in x)) {
      out.push({ section: key, kind: "added", text: shown(y[key]) });
    } else if (!(key in y)) {
      out.push({ section: key, kind: "removed", text: shown(x[key]) });
    } else if (canonical(x[key]) !== canonical(y[key])) {
      out.push({
        section: key,
        kind: "changed",
        text: shown(y[key]),
        was: shown(x[key]),
      });
    }
  }
  return out;
}

/** The specification fields compared above, or that change every version. */
const KNOWN = [
  "version",
  "changeSummary",
  "problemStatement",
  "desiredOutcome",
  "scope",
  "constraints",
  "assumptions",
  "acceptanceCriteria",
  "recipe",
];

/** Nothing, an empty string, list or object. */
function isEmpty(v: unknown): boolean {
  return v === undefined || v === null || v === "" ||
    (Array.isArray(v)
      ? v.length === 0
      : typeof v === "object" && Object.keys(v as object).length === 0);
}

/** JSON with object keys in order, so equal values compare equal. */
function canonical(v: unknown): string {
  return JSON.stringify(
    v,
    (_k, val) =>
      val && typeof val === "object" && !Array.isArray(val)
        ? Object.fromEntries(
          Object.entries(val).sort(([p], [q]) => p < q ? -1 : p > q ? 1 : 0),
        )
        : val,
  );
}

/** What each kind of change asks of the builder. */
const WHAT_TO_DO: Record<string, string> = {
  problemStatement:
    "Check the app's CLAUDE.md purpose and README still say what it is for.",
  desiredOutcome:
    "Check specification.purpose and output in spec/app-spec.json, and the app's CLAUDE.md and README, still match.",
  "scope.in":
    "New work in scope needs code and tests; work taken out of scope needs its code and tests removed.",
  "scope.out":
    "spec/app-spec.json's outOfScope now follows it. Anything it lists must not be in the app; anything it no longer lists may now be built.",
  constraints:
    "Check the code meets each constraint, and add tests where one can be tested.",
  assumptions: "Check the code doesn't rely on an assumption that was removed.",
  acceptanceCriteria:
    "Write a test (or a manual check) for each added or changed criterion first, and drop the tests of a removed one. spec/acceptance.json is rewritten in review.",
  "recipe.examples":
    "spec/app-spec.json's recipe now follows it. Widen or narrow the recipe workflow's pattern; readiness checks each phrase again.",
};

/** What a change to a field with no entry in WHAT_TO_DO asks. */
const OTHER =
  "Check spec/app-spec.json, the code and its tests still match it, and agree any change it needs with the user.";

/** The change plan, as Markdown, that the builder works from. */
export function changePlan(
  name: string,
  old: OutcomeSpec,
  now: OutcomeSpec,
  changes: SpecChange[],
): string {
  const from = old.specification.version;
  const to = now.specification.version;
  const lines = [
    `# Change plan: ${name}, spec version ${from} to ${to}`,
    "",
    `Request: ${now.request.url}`,
    "",
  ];
  const why = now.specification.changeSummary?.trim();
  lines.push(`Why it changed: ${why || "(the export doesn't say)"}`, "");
  if (!changes.length) {
    lines.push(
      old.agreement.specHash === now.agreement.specHash
        ? "Nothing in the specification changed. Only the version and hash the app meets do."
        : "Something changed that this plan can't show, such as an email, " +
          "which both copies hide. Compare the two versions in the tool the " +
          "request came from.",
    );
    return lines.join("\n") + "\n";
  }
  lines.push("## What changed", "");
  for (const c of changes) {
    lines.push(
      c.kind === "changed"
        ? `- ${c.section}, changed: ${c.text} (was: ${c.was})`
        : `- ${c.section}, ${c.kind}: ${c.text}`,
    );
  }
  lines.push("", "## What it affects", "");
  for (const section of [...new Set(changes.map((c) => c.section))]) {
    lines.push(`- ${section}: ${WHAT_TO_DO[section] ?? OTHER}`);
  }
  lines.push(
    "",
    "## Every revision",
    "",
    "- Agree with the user any change to inputs, settings, output or delivery in spec/app-spec.json; do not guess.",
    "- Update the app's section of CLAUDE.md (purpose, inputs, settings, out of scope) and the README to match.",
    "- Bump the manifest's version.",
    "- Change the finished code only where this plan says; keep everything else as it is.",
  );
  return lines.join("\n") + "\n";
}
