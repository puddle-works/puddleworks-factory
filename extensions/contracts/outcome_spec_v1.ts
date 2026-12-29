/**
 * puddleworks.dev/outcome-spec/v1 — what was agreed, by whom.
 *
 * An outcome spec records a request once its specification is agreed. It
 * says what success looks like, not how to build it: it has no app name, typed inputs, settings or delivery method.
 * Factory reads it to prefill an app-spec/v1, and the builder adds the rest.
 *
 * This is Factory's own copy of the contract. docs/contracts/outcome-spec.md
 * describes the shape. Factory only reads it, so this copy checks less than a
 * writer should.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { RecipeSchema } from "./app_spec_v1.ts";

/** The `format` every v1 outcome spec carries. */
export const OUTCOME_SPEC_V1 = "puddleworks.dev/outcome-spec/v1";

const PersonSchema = z.object({ name: z.string(), email: z.string() });

/** A new extension, or an update to the one it names. */
const ChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("new") }),
  z.object({
    kind: z.literal("update"),
    extension: z.string().regex(/^@[a-z0-9-]+(\/[a-z0-9-]+)+$/, {
      message: "must be an extension's name, such as @<scope>/<name>",
    }),
  }),
]);

/** One agreed outcome spec, as exported. */
export const OutcomeSpecSchema = z.object({
  format: z.literal(OUTCOME_SPEC_V1),
  request: z.object({
    id: z.string(),
    title: z.string(),
    initialDescription: z.string(),
    currentProcess: z.string(),
    /** The request's page, where the discussion and agreement are. */
    url: z.url({ protocol: /^https?$/ }),
  }),
  specification: z.object({
    /** Which agreed version of the specification this is. */
    version: z.number().int().positive(),
    problemStatement: z.string(),
    desiredOutcome: z.string(),
    scope: z.object({ in: z.array(z.string()), out: z.array(z.string()) }),
    constraints: z.array(z.string()),
    assumptions: z.array(z.string()),
    acceptanceCriteria: z.array(z.object({ id: z.string(), text: z.string() })),
    /**
     * Why this version differs from the one before it, when the revision
     * said. Optional: missing on v1, on older exports, and on a revision made
     * without a reason, so its absence doesn't mean version 1.
     */
    changeSummary: z.string().optional(),
    /**
     * What was agreed: a chat `recipe`, or an `app`. Optional: older specs
     * have none, and none means `recipe`.
     */
    kind: z.enum(["recipe", "app"]).optional(),
    /**
     * Capture's Define fields, in proportion to the request. All optional:
     * older specs have none, and Factory doesn't act on them yet.
     */
    risk: z.enum(["low", "medium", "high"]).optional(),
    complexity: z.enum(["small", "large"]).optional(),
    security: z.array(z.string()).optional(),
    approvers: z.array(z.string()).optional(),
    environment: z.string().optional(),
    operationalExpectations: z.array(z.string()).optional(),
    /**
     * The phrases that must reach the app. Optional: older specs and app
     * specs may have none.
     */
    recipe: RecipeSchema.optional(),
    /**
     * Whether the build makes a `new` extension or is an `update` to the
     * published `extension` it names, `@<scope>/<name>`. Optional: older
     * specs have none, and none means unknown, not new.
     */
    change: ChangeSchema.optional(),
  }),
  agreement: z.object({
    agreedBy: PersonSchema,
    agreedAt: z.string(),
    specHash: z.string().min(1),
  }),
  participants: z.array(PersonSchema.extend({ role: z.string() })),
  openQuestions: z.array(
    z.object({
      question: z.string(),
      askedBy: z.string(),
      askedAt: z.string(),
    }),
  ),
  exportedAt: z.string(),
});

/** A parsed `puddleworks.dev/outcome-spec/v1`. */
export type OutcomeSpec = z.infer<typeof OutcomeSpecSchema>;

/** Read an outcome spec from parsed JSON or YAML. Problems are plain language. */
export function parseOutcomeSpec(
  value: unknown,
): { ok: true; spec: OutcomeSpec } | { ok: false; problems: string[] } {
  const parsed = OutcomeSpecSchema.safeParse(value);
  if (parsed.success) return { ok: true, spec: parsed.data };
  const wrongFormat = parsed.error.issues.some((i) => i.path[0] === "format");
  if (wrongFormat) {
    return { ok: false, problems: [`format must be "${OUTCOME_SPEC_V1}".`] };
  }
  return {
    ok: false,
    problems: parsed.error.issues.map((issue) =>
      `${issue.path.join(".") || "(top level)"}: ${issue.message}`
    ),
  };
}

/** An email address anywhere in a piece of text. */
// The domain's last part starts with two letters, so a version such as
// npm:zod@3.22.4, react@18.x or node@v18.x is not taken for one.
const EMAIL =
  /[^\s@<>,;:()]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}[A-Za-z0-9-]*/g;

/** The text with each email in it shown as "(email hidden)". */
export function hideEmailsIn(text: string): string {
  return text.replace(EMAIL, "(email hidden)");
}

/** Every string in a JSON value, at any depth, with its emails hidden. */
const hideEmails = (value: unknown) => mapStrings(value, hideEmailsIn);

/** A role as a name: `outcome_owner` is "Owner", `team_lead` is "Team lead". */
function roleName(role: string): string {
  const words = (role === "outcome_owner" ? "owner" : role || "participant")
    .replaceAll("_", " ");
  return words[0].toUpperCase() + words.slice(1);
}

/** Every string in a JSON value, at any depth, changed by `change`. */
function mapStrings(value: unknown, change: (s: string) => string): unknown {
  if (typeof value === "string") return change(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, change));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, mapStrings(v, change)]),
    );
  }
  return value;
}

/**
 * Whitespace as jq's `\s` takes it, which step 3 of the factory-build skill
 * trims and tests names with: U+0085 counts and U+FEFF doesn't, unlike
 * JavaScript's own `\s` and `trim()`.
 */
const JQ_WHITESPACE =
  "[\\t-\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const JQ_SPACE = new RegExp(`^${JQ_WHITESPACE}+|${JQ_WHITESPACE}+$`, "g");
const HAS_JQ_SPACE = new RegExp(JQ_WHITESPACE);

/** A name trimmed as step 3's jq trims it; none is "". */
const trimmed = (name: string | null | undefined) =>
  (name ?? "").replace(JQ_SPACE, "");

/** What the copy for an app's repo says in place of the request's own words. */
export const ON_PAGE = "(on the request's page)";

/**
 * The outcome spec as an app repo keeps it, naming nobody, since the repo goes
 * public with its whole history (ADR 0008). Each person's email is blank and
 * their name is their role ("Owner"), here and where their full name is written
 * in text; a name of one word is left in text, where it may be an ordinary
 * word. Whoever asked an open question is named by their role, or as
 * "Participant" when they have none, and the request's `initialDescription`
 * and `currentProcess` say "(on the request's page)" (#233, ADR 0030).
 * `specification.recipe` keeps its names: a recipe must answer the agreed
 * phrases as they are, so the names check refuses one and a person decides. An
 * email in any text shows as "(email hidden)". Every other field stays, those
 * this copy of the contract doesn't know included. Pass the spec as read, not
 * as parsed: parsing drops fields such as `candidateExtensions`. A copy whose
 * specification was changed no longer hashes to specHash, and nothing needs it
 * to: revise reads specHash from the field.
 */
export function withoutPeople(spec: OutcomeSpec): OutcomeSpec {
  const people = [
    ...spec.participants.map((p) => [trimmed(p.name), roleName(p.role)]),
    [trimmed(spec.agreement.agreedBy.name), "Owner"],
  ].filter(([name]) => HAS_JQ_SPACE.test(name));
  const named = mapStrings(
    spec,
    (text) =>
      people.reduce((t, [name, role]) => t.replaceAll(name, role), text),
  ) as OutcomeSpec;
  const { recipe } = spec.specification;
  const hidden = hideEmails({
    ...named,
    specification: { ...named.specification, ...(recipe ? { recipe } : {}) },
  }) as OutcomeSpec;
  // Whoever asked an open question is named by role, as the people list
  // names them, and anyone else as "Participant" (#233, ADR 0030).
  // Trimmed as step 3's jq trims, so both name an asker alike. When two
  // people share a name, the first wins: participants in listed order, then
  // the agreeing person.
  const roles = [
    ...spec.participants.map((p) => [trimmed(p.name), roleName(p.role)]),
    [trimmed(spec.agreement.agreedBy.name), "Owner"],
  ];
  const roleOf = (name: string | null | undefined) =>
    roles.find(([n]) => n === trimmed(name))?.[1] ?? "Participant";
  return {
    ...hidden,
    // The request's own words, how the requester works today included, stay
    // on its page: nothing here reads them (#233, ADR 0030).
    request: {
      ...hidden.request,
      initialDescription: ON_PAGE,
      currentProcess: ON_PAGE,
    },
    ...(spec.openQuestions
      ? {
        openQuestions: hidden.openQuestions.map((q, i) => ({
          ...q,
          askedBy: roleOf(spec.openQuestions[i].askedBy),
        })),
      }
      : {}),
    agreement: {
      ...hidden.agreement,
      agreedBy: { ...hidden.agreement.agreedBy, name: "Owner", email: "" },
    },
    participants: hidden.participants.map((p) => ({
      ...p,
      name: roleName(p.role),
      email: "",
    })),
  };
}
