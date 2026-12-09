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
function hideEmails(value: unknown): unknown {
  if (typeof value === "string") {
    return hideEmailsIn(value);
  }
  if (Array.isArray(value)) return value.map(hideEmails);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, hideEmails(v)]),
    );
  }
  return value;
}

/**
 * The outcome spec as an app repo keeps it, with every person's email blank,
 * since the repo may be public one day (#145). Names stay, and so does every
 * other field, those this copy of the contract doesn't know included, with any
 * email written into free text (an approver, operationalExpectations) shown as
 * "(email hidden)". Pass the spec as read, not as parsed: parsing drops fields
 * such as `candidateExtensions` that `agreement.specHash` covers. A copy with
 * no email in its specification still hashes to specHash; one with a hidden
 * email doesn't, and nothing needs it to: revise reads specHash from the field.
 */
export function withoutEmails(spec: OutcomeSpec): OutcomeSpec {
  const hidden = hideEmails(spec) as OutcomeSpec;
  return {
    ...hidden,
    agreement: {
      ...hidden.agreement,
      agreedBy: { ...hidden.agreement.agreedBy, email: "" },
    },
    participants: hidden.participants.map((p) => ({ ...p, email: "" })),
  };
}
