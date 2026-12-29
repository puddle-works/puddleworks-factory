/**
 * What changed between two agreed versions of one request's outcome spec, and
 * the change plan the builder works from to take an existing app to the new
 * version; and the plan for a later request that changes an app another
 * request built. Nothing here does I/O.
 *
 * @module
 */
import type { OutcomeSpec } from "../contracts/outcome_spec_v1.ts";
import { requestDir } from "./requests.ts";
import { FIT_CHECK_TEXT, FIT_CHECKS } from "./assess.ts";
import { noFactoryYet, routeOf } from "./prefill.ts";
import type { FactoryProfile } from "../contracts/factory_profile_v1.ts";

/**
 * The app's builder profile as extend found it (#232, Y338): one that was
 * there and parses, a starter extend has just written, or one that was there
 * and doesn't parse.
 */
export type PlanProfile =
  | { kind: "kept"; profile: FactoryProfile }
  | { kind: "starter"; profile: FactoryProfile }
  | { kind: "broken" };

/** The change plan's section on the builder profile. */
function profileSection(found: PlanProfile, id: string): string[] {
  const head = ["## The builder profile", ""];
  if (found.kind === "broken") {
    return [
      ...head,
      "spec/factory.json doesn't parse as a builder profile, so this plan " +
      "quotes nothing from it. Fix it first; readiness names what is wrong.",
      "",
    ];
  }
  const p = found.profile;
  if (found.kind === "starter") {
    return [
      ...head,
      "extend wrote a starter spec/factory.json: complete it before planning, " +
      "as the Factory's docs/contracts/factory-profile.md says, then plan " +
      "where the change goes from it. Nothing in it has been checked against " +
      "the code yet:",
      "",
      `- home.for (unfinished): ${p.home.for}`,
      ...p.methods.map((m) =>
        `- method ${m.name} (unfinished): ${m.model}, serves ${
          m.serves.join(", ") || "no request"
        }`
      ),
      `- newMethods.model (unfinished): ${p.newMethods.model}`,
      `- newMethods.workflow (unfinished): ${p.newMethods.workflow}`,
      `- newMethods.tests (unfinished): ${p.newMethods.tests}`,
      "- reuse and fixtures (unfinished): none listed yet",
      ...p.invariants.map((i) => `- ${i.id} (unfinished): ${i.text}`),
      "",
    ];
  }
  return [
    ...head,
    "From spec/factory.json:",
    "",
    `- New methods' model: ${p.newMethods.model}`,
    `- New methods' workflow: ${p.newMethods.workflow}`,
    `- New methods' tests: ${p.newMethods.tests}`,
    ...(p.reuse.length
      ? p.reuse.map((r) => `- Reuse ${r.path}: ${r.what}`)
      : ["- Nothing to reuse is listed."]),
    ...p.fixtures.map((f) => `- Fixture ${f.path}: ${f.what}`),
    "",
    "Its invariants, each of which keeps its test:",
    "",
    ...bullets(p.invariants.map((i) => `${i.id}: ${i.text}`), "None listed."),
    "",
    `Add request ${id} to the serves of each method that does what it asks, ` +
    "and any new method, reuse, fixture or invariant, in spec/factory.json.",
    "",
  ];
}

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
    "Write a test (or a manual check) for each added or changed criterion first, and drop the tests of a removed one. The acceptance map beside this request's outcome spec (acceptance.json) is rewritten in review.",
  "recipe.examples":
    "spec/app-spec.json's recipe now follows it. Widen or narrow the recipe workflow's pattern; readiness checks each phrase again.",
};

/**
 * What a change asks of the builder when the request is a later one. revise
 * brings spec/app-spec.json's out-of-scope list and phrases up to the request
 * the app was built for only: a later request's stay in its own outcome spec.
 */
const WHAT_TO_DO_LATER: Record<string, string> = {
  "scope.out":
    "spec/app-spec.json's outOfScope is the whole app's and was not changed. If the app's own list should change with it, agree that with the user and write it there. Anything this request lists must not be built for it; anything it no longer lists may now be built.",
  "recipe.examples":
    "spec/app-spec.json's recipe holds the phrases of the request the app was built for and was not changed. This request's phrases are in its outcome spec: add a recipe workflow for a new one, or widen or narrow the pattern of the one that answers them; readiness checks each phrase again.",
};

/** What a change to a field with no entry in WHAT_TO_DO asks. */
const OTHER =
  "Check spec/app-spec.json, the code and its tests still match it, and agree any change it needs with the user.";

/**
 * The change plan, as Markdown, that the builder works from. `later` says the
 * request is not the one the app was built for, so only its entry in the app
 * spec's `requests` was brought up to the new version.
 */
export function changePlan(
  name: string,
  old: OutcomeSpec,
  now: OutcomeSpec,
  changes: SpecChange[],
  options: { later?: boolean } = {},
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
    lines.push(
      `- ${section}: ${
        (options.later && WHAT_TO_DO_LATER[section]) || WHAT_TO_DO[section] ||
        OTHER
      }`,
    );
  }
  lines.push(
    "",
    "## Every revision",
    "",
    ...(options.later
      ? [
        "- This request changes an app another request built: only its entry in spec/app-spec.json's requests was brought up to this version. Everything the app does for its other requests must keep working.",
      ]
      : []),
    "- Agree with the user any change to inputs, settings, output or delivery in spec/app-spec.json; do not guess.",
    "- Update the app's section of CLAUDE.md (purpose, inputs, settings, out of scope) and the README to match.",
    `- Keep ${name}.app-definition.json, at the repo's root, in step with the app's settings: it lists each one and whether it is secret, ships in the package (the manifest's additionalFiles), and readiness checks it against the type. An app built before app definitions has none: write it as docs/contracts/app-definition.md in the Factory says, and list it in additionalFiles.`,
    "- Bump the manifest's version.",
    "- Change the finished code only where this plan says; keep everything else as it is.",
  );
  return lines.join("\n") + "\n";
}

const bullets = (items: string[], none: string): string[] =>
  items.length ? items.map((i) => `- ${i}`) : [none];

/**
 * Where step 2's assessment says a change goes (#168): the extension, its
 * closest method, null when the change adds one, and the fit checks that
 * method failed, which are what the change must fix.
 */
export interface ChangeAt {
  extension: string;
  method: string | null;
  failed: string[];
}

/** What each failed fit check means the change is. */
function kindsOfChange(at: ChangeAt): string[] {
  const m = at.method;
  if (m === null) return ["A new method."];
  const kinds: Record<(typeof FIT_CHECKS)[number], string> = {
    wholeJob: `A new method, or a broader ${m}: say which, and why.`,
    readOnly:
      `${m} changes something, and a recipe runs only a read-only method: add a read-only one.`,
    inputs: `A new input on ${m}.`,
    settings: "A new setting.",
    output: `A broader output from ${m}.`,
  };
  return FIT_CHECKS.filter((c) => at.failed.includes(c)).map((c) => kinds[c]);
}

/**
 * The plan's lines on which factory builds the request, from the outcome
 * spec's specification.change; none when the spec doesn't say.
 */
function factorySection(
  name: string,
  extension: string | undefined,
  now: OutcomeSpec,
): string[] {
  const route = routeOf(now);
  if (route.change === "unknown") return [];
  const text = route.change === "new"
    ? `The spec says this request is for a new extension, not a change to ${name}. ` +
      "Agree with the user whether to build a new app instead before planning."
    : route.extension !== extension
    ? `The spec says this request updates ${route.extension}, not ${name}. ` +
      "Agree with the user which extension it changes before planning."
    : `The spec says this request updates ${route.extension}. ` +
      `${noFactoryYet(route.extension!)} Say so when you report the build.`;
  return ["## Which factory builds it", "", text, ""];
}

/**
 * The plan, as Markdown, for a later request that changes an app another
 * request built: what the request asks for, what the app is today, where the
 * change goes, what must stay compatible, the app's invariants, and what that
 * means for the builder. `app` is the app's own spec as it stands, with its
 * package name; `at` is
 * step 2's assessment, or null when none was named; `profile` is the app's
 * builder profile, or null for an app with none.
 */
export function extensionPlan(
  name: string,
  app: {
    purpose: string;
    outOfScope: string[];
    inputs?: string[];
    settings?: string[];
    /** The app's package, `@<scope>/<name>`, to compare with the spec's change. */
    extension?: string;
  },
  now: OutcomeSpec,
  at: ChangeAt | null = null,
  profile: PlanProfile | null = null,
): string {
  const s = now.specification;
  const dir = requestDir(now.request.id);
  const examples = s.recipe?.examples ?? [];
  const whenEmpty = s.recipe?.whenEmpty?.trim();
  const lines = [
    `# Change plan: ${name}, for another request`,
    "",
    `Request: ${now.request.title} (version ${s.version})`,
    "",
    now.request.url,
    "",
    `${name} is already built. This request changes it; it does not replace ` +
    "it, and everything the app does for the requests before this one must " +
    "keep working.",
    "",
    ...factorySection(name, app.extension, now),
    "## What the request asks for",
    "",
    `Problem: ${s.problemStatement}`,
    "",
    `Desired outcome: ${s.desiredOutcome}`,
    "",
    "In scope:",
    "",
    ...bullets(s.scope.in, "Nothing is listed."),
    "",
    "Out of scope:",
    "",
    ...bullets(s.scope.out, "Nothing is listed."),
    "",
    "Constraints:",
    "",
    ...bullets(s.constraints, "None."),
    "",
    "Assumptions:",
    "",
    ...bullets(s.assumptions, "None."),
    "",
    "## Acceptance criteria",
    "",
    ...bullets(
      s.acceptanceCriteria.map((c) => `${c.id}: ${c.text}`),
      "No acceptance criteria were agreed.",
    ),
    "",
    "## Phrases to answer",
    "",
    ...bullets(
      examples.map((e) => `${JSON.stringify(e.phrase)}: ${e.answer}`),
      "No phrases were agreed.",
    ),
    ...(examples.length && whenEmpty
      ? ["", `With nothing to show, the answer is: ${whenEmpty}`]
      : []),
    "",
    "## The app as it is",
    "",
    `Purpose: ${app.purpose}`,
    "",
    "Out of scope today:",
    "",
    ...bullets(app.outOfScope, "Nothing is listed."),
    "",
    "## Where the change goes",
    "",
    ...(at
      ? [
        `Closest method: ${
          at.method === null
            ? "none, so the change adds one"
            : `${at.extension} ${at.method}`
        }`,
        "",
        ...(at.method === null ? [] : [
          "Fit checks it failed, which the change must fix:",
          "",
          ...bullets(
            FIT_CHECKS.filter((c) => at.failed.includes(c)).map((c) =>
              `${c}: ${FIT_CHECK_TEXT[c]}`
            ),
            "None.",
          ),
          "",
        ]),
        "What the change is:",
        "",
        ...bullets(kindsOfChange(at), "Say what it is."),
      ]
      : [
        "No assessment was named, so name here the closest method, the fit " +
        "checks it fails, and whether the change is a new method, a new input " +
        "or a broader output, before planning the build.",
      ]),
    "",
    "Say where the new code goes and which helpers and test fixtures it reuses.",
    "",
    ...(profile ? profileSection(profile, now.request.id) : []),
    "## Compatibility",
    "",
    "Existing methods, inputs, settings and workflows keep their names and " +
    "behaviour. Today's inputs:",
    "",
    ...bullets((app.inputs ?? []).map((i) => `\`${i}\``), "No inputs."),
    "",
    "Today's settings:",
    "",
    ...bullets((app.settings ?? []).map((i) => `\`${i}\``), "No settings."),
    "",
    "A new required setting, or a new required input on an existing method, " +
    "is breaking: call it out here and agree it with the user before building it.",
    "",
    "## Invariants",
    "",
    "Each of these needs a test that keeps it, named here:",
    "",
    ...app.outOfScope.map((o) => `- Never ${o}`),
    "- Existing methods, inputs, settings and workflows keep their names and behaviour.",
    "",
    "## What it affects",
    "",
    "- Agree with the user any change to the purpose, inputs, settings, output, out of scope or delivery in spec/app-spec.json; do not guess. Something this request puts in scope may be on the app's out-of-scope list today: agree taking it off.",
    `- Write a test (or a manual check) for each acceptance criterion first. The reviewer maps them in ${dir}/acceptance.json; the requests before this one keep their own maps.`,
    "- A phrase needs a recipe that answers it: a recipe workflow of its own for a new method, listed in the manifest, or a wider pattern on one that is there. Readiness checks this request's phrases and every other request's, so a change can't break one the app already answers, and this request's build result reports the recipes that answer its own.",
    "- Update the app's section of CLAUDE.md (purpose, inputs, settings, out of scope) and the README to match.",
    `- Keep ${name}.app-definition.json, at the repo's root, in step with the app's settings: it lists each one and whether it is secret, ships in the package (the manifest's additionalFiles), and readiness checks it against the type. An app built before app definitions has none: write it as docs/contracts/app-definition.md in the Factory says, and list it in additionalFiles.`,
    "- Bump the manifest's version.",
    "- Change the finished code only where this request needs it; keep everything else as it is.",
  ];
  return lines.join("\n") + "\n";
}
