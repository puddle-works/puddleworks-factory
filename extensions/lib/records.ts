/**
 * The records the draft model keeps for each app, one resource each: the
 * prefill, the draft, the plan review, the visibility check and the readiness
 * check. The build
 * result is a puddleworks.dev/build-result/v1 (contracts/build_result_v1.ts).
 *
 * An app changed by a later request (the `extend` method) has one `requests`
 * record saying which request is being built. That request's plan review,
 * visibility, review rounds, readiness and build result are records of their
 * own, beside the first request's (lib/requests.ts).
 *
 * The draft model writes them and the viewer reads them, so both use these
 * schemas.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { SpecSourceSchema } from "../contracts/app_spec_v1.ts";
import { BuildExamplesSchema } from "../contracts/build_result_v1.ts";
import { CandidateSchema, MatchSchema, VERDICTS } from "./assess.ts";

export const DraftSchema = z.object({
  /** The app spec's name. */
  name: z.string(),
  /** `inline`, or the path or URL the spec was read from. */
  specSource: z.string(),
  /** Where the spec was agreed, when it said. */
  source: SpecSourceSchema.optional(),
  targetDir: z.string(),
  /** The app's repository, when the draft was given one. */
  repository: z.string().optional(),
  /** The manifest's visibility, when the draft recorded it. */
  visibility: z.enum(["public", "private"]).optional(),
  modelType: z.string(),
  entryPointRef: z.string(),
  /** Paths written, relative to targetDir. */
  files: z.array(z.string()),
  /** Paths that already existed and were replaced (overwrite=true only). */
  overwrote: z.array(z.string()),
  /** The recipe the spec asked for: what was written, or why it wasn't. */
  recipe: z.object({
    /** The phrases agreed in the spec. */
    examples: z.array(z.string()),
    /** The names of the recipe's pieces. */
    pieces: z.array(z.string()),
    /** The recipe workflow written, relative to targetDir. */
    workflow: z.string().optional(),
    /** Why none was written. */
    reason: z.string().optional(),
  }).optional(),
  /** When render drafted it, or revise last changed it. Absent when adopted. */
  renderedAt: z.iso.datetime().optional(),
  /**
   * An app of ours this model never drafted, which extend adopted on the
   * user's yes (adopt=true, #231): when, the manifest's version then, and
   * where each field of this record came from.
   */
  adopted: z.object({
    adoptedAt: z.iso.datetime(),
    version: z.string().min(1),
    from: z.record(z.string(), z.string()),
  }).optional(),
}).refine(
  (d) => d.renderedAt !== undefined || d.adopted !== undefined,
  "a draft was either rendered (renderedAt) or adopted",
);

/**
 * A build that writes a recipe or workflow into a repo Factory didn't build
 * (a reuse verdict): what stands in for its draft, so visibility, round and
 * result have something to work from. Written once, by `reuse`.
 */
export const ReuseSchema = z.object({
  /** The build's name: the build result's `name`, and its records' suffix. */
  name: z.string(),
  /** The assessment's verdict the user said yes to. */
  verdict: z.string(),
  /** The package the recipe or workflow goes into. */
  extension: z.string(),
  /** The workflow written: the build result's `entryPointRef`. */
  entryPointRef: z.string(),
  repository: z.string(),
  /** The checkout of that repository the build is in. */
  targetDir: z.string(),
  /**
   * The folder, outside the checkout, of the request's outcome spec and
   * acceptance map: the run's scratch folder.
   */
  specDir: z.string(),
  /** The request's id. */
  request: z.string(),
  /** Where the outcome spec was agreed. */
  source: SpecSourceSchema,
  recordedAt: z.iso.datetime(),
});

/**
 * Which factory builds a request, from its outcome spec's
 * specification.change (lib/prefill.ts, ADR 0036).
 */
export const RouteSchema = z.object({
  change: z.enum(["new", "update", "unknown"]),
  extension: z.string().nullable(),
  /**
   * Where the updated extension's own factory lives; null when it has none.
   * Absent on records written before the ownFactories setting.
   */
  factory: z.string().nullable().optional(),
  /** The extension being updated has no factory of its own yet. */
  needsOwnFactory: z.boolean(),
});

export const PrefillSchema = z.object({
  /** The app name the starter suggests. */
  name: z.string(),
  /** `inline`, or the path or URL the outcome spec was read from. */
  specSource: z.string(),
  /** Where the starter app spec was written. */
  out: z.string(),
  /** Where the outcome spec was agreed. */
  source: SpecSourceSchema,
  /** Fields the builder must check or fill in, `<field>: <why>`. */
  toDecide: z.array(z.string()),
  /** Things in the outcome spec to sort out before building. */
  warnings: z.array(z.string()),
  /**
   * Which factory builds it, from the outcome spec's specification.change
   * (lib/prefill.ts). Absent on records written before the field.
   */
  route: RouteSchema.optional(),
  prefilledAt: z.iso.datetime(),
});

export const FindingSchema = z.object({
  file: z.string(),
  line: z.number().int(),
  kind: z.string(),
  text: z.string(),
});

/** Why a package stays private, in the three parts a private question gives. */
export const PrivateReasonSchema = z.object({
  /** The reason, for this extension. */
  reason: z.string(),
  /** How long it stays private. */
  until: z.string(),
  /** What would make it public. */
  publicWhen: z.string(),
});

export const VisibilitySchema = z.object({
  name: z.string(),
  targetDir: z.string(),
  /** Public is the normal outcome: `private` only while a required check fails. */
  recommendation: z.enum(["public", "private"]),
  /** Every required check passed, so public is allowed. */
  canBePublic: z.boolean(),
  manifestVisibility: z.enum(["public", "private"]).nullable(),
  repoVisibility: z.enum(["public", "private", "unknown"]),
  /**
   * The quality it was given, so readiness can check the files again as they
   * are then. Not in records written before 2026.10.30.1.
   */
  quality: z.number().optional(),
  /** The quality with the registry's provisional points; 0 when none were given. */
  provisionalQuality: z.number().optional(),
  /**
   * What was decided when it ran. Not in records written before ADR 0008,
   * whose checks left the history and the names out.
   */
  decision: z.enum(["public", "private"]).optional(),
  /** Why it stays private, or is pushed private first. */
  privateReason: PrivateReasonSchema.optional(),
  /** What is wrong with the decision itself, such as private with no reason. */
  problems: z.array(z.string()).optional(),
  /** The commit a public decision was checked at; null before the first. */
  commit: z.string().nullable().optional(),
  /** Where the names looked for are listed. The names are never recorded. */
  namesFile: z.string().optional(),
  checks: z.array(z.object({
    id: z.string(),
    role: z.enum(["required", "signal", "info"]),
    ok: z.boolean(),
    detail: z.string(),
  })),
  findings: z.array(FindingSchema),
  assessedAt: z.iso.datetime(),
});

/** One review round of an app, as the round method records it (lib/rounds.ts). */
export const ReviewRoundSchema = z.object({
  version: z.string(),
  kind: z.enum(["review", "carried", "committed"]),
  round: z.number().int(),
  contentHash: z.string(),
  commit: z.string(),
  file: z.string(),
  base: z.string().nullable(),
  changed: z.array(z.string()),
  granted: z.boolean(),
  carriedFrom: z.object({ version: z.string(), contentHash: z.string() })
    .nullable(),
  startedAt: z.iso.datetime(),
});

/** Every review round of an app, and what the latest one needs. */
export const ReviewRoundsSchema = z.object({
  name: z.string(),
  targetDir: z.string(),
  /** The later request these rounds are of; absent for the app's first. */
  request: z.string().optional(),
  /**
   * The folder, in the checkout, of the request's outcome spec, where the
   * reviewer writes its acceptance map. Absent on records before requests
   * had folders: `spec`.
   */
  specDir: z.string().optional(),
  rounds: z.array(ReviewRoundSchema),
  /**
   * The version last published, which `result` records here: the build in
   * progress is the rounds after it. Kept here, not read from the build
   * result, because the next build's first result has nothing published.
   */
  published: z.string().optional(),
  /**
   * How many rounds there were when `published` was recorded, when no round
   * reviewed that version: the build ended there all the same.
   */
  endedAfter: z.number().int().min(0).optional(),
  /** The round just asked for, with what its reviewer needs. */
  latest: ReviewRoundSchema.extend({
    /** The skeleton to write the report from, from the publish dry run. */
    skeleton: z.unknown(),
    /** The report of the round before, whose verdicts round 2 starts from. */
    previous: z.unknown().nullable(),
  }),
});

export const ReadinessSchema = z.object({
  name: z.string(),
  targetDir: z.string(),
  /** The later request this check is of; absent for the app's first. */
  request: z.string().optional(),
  /** No blockers: the review is complete and every acceptance criterion is checked. */
  ready: z.boolean(),
  package: z.string().nullable(),
  version: z.string().nullable(),
  /** The manifest's visibility. */
  visibility: z.enum(["public", "private"]).nullable(),
  /** What the visibility check recommended, or null when it has not run. */
  recommendation: z.enum(["public", "private"]).nullable(),
  /** What the visibility check was told is decided; absent before ADR 0008. */
  decision: z.enum(["public", "private"]).optional(),
  /** Why it stays private, or is pushed private first. */
  privateReason: PrivateReasonSchema.optional(),
  reviewFile: z.string(),
  review: z.object({
    file: z.string(),
    reviewedAt: z.string(),
    counts: z.object({
      pass: z.number().int(),
      na: z.number().int(),
      issue: z.number().int(),
      pending: z.number().int(),
    }),
    issues: z.array(z.object({ id: z.string(), note: z.string() })),
  }).nullable(),
  criteria: z.array(z.object({
    id: z.string(),
    text: z.string(),
    tests: z.array(z.string()),
    manual: z.string(),
    /** Who checked it by hand. */
    checkedBy: z.string().optional(),
    /** Its manual check runs on the published version, and hasn't yet. */
    afterPublish: z.boolean().optional(),
    ok: z.boolean(),
  })),
  /** Criteria checked by hand after publishing; absent before this was added. */
  afterPublish: z.array(z.string()).optional(),
  blockers: z.array(z.string()),
  /** The checks that don't apply to a reuse build's repo; absent for an app. */
  notApplicable: z.array(z.string()).optional(),
  /** The review round for this content, when one is recorded. */
  round: ReviewRoundSchema.nullable().optional(),
  /** The content hash the evidence is for; absent on records before #50. */
  contentHash: z.string().nullable().optional(),
  /** How the app's tests went when readiness ran them. */
  tests: z.object({ passed: z.number().int(), failed: z.number().int() })
    .nullable().optional(),
  /** How the recipe went, or why there is none; null when no phrase was agreed. */
  recipe: z.string().nullable().optional(),
  /** How each agreed phrase went. Left out when no check could run. */
  examples: BuildExamplesSchema.optional(),
  /** One screen of plain text to confirm publishing against. */
  summary: z.string(),
  pullRequest: z.string().nullable(),
  /** The reviewed commit pushed to the default branch; absent in older records. */
  pushedCommit: z.string().nullable().optional(),
  commit: z.string().nullable(),
  assessedAt: z.iso.datetime(),
});

export const PlanReviewSchema = z.object({
  name: z.string(),
  /** Where the plan was read from. */
  plan: z.string(),
  /** `sha256:` and the hex digest of the plan's text: the version reviewed. */
  planHash: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  /**
   * `pass`: the plan meets the spec and is a good plan. `concerns`: the
   * reviewer found something to change. `pending`: no review yet. `failed`:
   * the reviewer could not review it. Advisory: none of them stops the build.
   */
  verdict: z.enum(["pass", "concerns", "pending", "failed"]),
  /** What the reviewer replied, or why there is no review. */
  response: z.string(),
  reviewedAt: z.iso.datetime(),
});

export const AssessmentSchema = z.object({
  /** The app name the assessment is filed under. */
  name: z.string(),
  /** `inline`, or the path or URL the outcome spec was read from. */
  specSource: z.string(),
  delivery: z.enum(["packaged_script", "scheduled_workflow"]),
  verdict: z.enum(VERDICTS),
  /**
   * What the verdict uses, when it uses something: an existing method, or
   * for extend-our-extension the extension to change, at its closest home
   * method, or with method null (the change adds one) when the builder named
   * it with no home candidate; its type is then null when none was looked at.
   */
  chosen: z.object({
    extension: z.string(),
    type: z.string().nullable(),
    method: z.string().nullable(),
  }).nullable(),
  /** Every candidate looked at, whose it is, and the checks it failed. */
  candidates: z.array(CandidateSchema.extend({
    owner: z.enum(["ours", "external"]),
    fits: z.boolean(),
    failed: z.array(z.string()),
  })),
  /** What `match` picked for each example phrasing. */
  matches: z.array(MatchSchema),
  reason: z.string(),
  assessedAt: z.iso.datetime(),
});

/** A later request that changes an app, as extend or revise last recorded it. */
export const LaterRequestSchema = z.object({
  /** The request's id where it was agreed. */
  id: z.string().min(1),
  /** Where it was agreed, with the version and hash the app is built to. */
  source: SpecSourceSchema,
  /** The phrases it agreed. */
  examples: z.array(z.string()),
  /** The names of its recipe's pieces. */
  pieces: z.array(z.string()),
  /** The checkout it was recorded in. */
  targetDir: z.string(),
  /** When it was recorded: a readiness check from before is of another version. */
  recordedAt: z.iso.datetime(),
  /**
   * The app version `result` recorded as published for the request at this
   * version of its spec. Absent until then: extend and revise record a new
   * version of the request without it. A checkout that holds a request never
   * published is that request's work, whatever is being built.
   */
  published: z.string().optional(),
  /**
   * Which factory builds it, from its outcome spec's specification.change;
   * for an update, that the extension needs a factory of its own. Absent on
   * records written before the field.
   */
  route: RouteSchema.optional(),
});

/**
 * A build that was left unfinished when extend turned to another request, on
 * the builder's explicit yes (`leave`). It was not published.
 */
export const LeftBuildSchema = z.object({
  /**
   * The later request whose build was left, by its id; null for the build of
   * the request, or the app spec, the app was built for.
   */
  request: z.string().nullable(),
  /** The version of the request's spec the build was of, when it had one. */
  version: z.number().int().optional(),
  /** Its review rounds since its last publish. */
  rounds: z.number().int(),
  /** What the records said that made it an open build. */
  why: z.string(),
  /**
   * The request extend or revise then made the one being built; null for the
   * request the app was built for.
   */
  for: z.string().nullable(),
  leftAt: z.iso.datetime(),
});

/** The requests that changed an app after it was built, and the one being built. */
export const RequestsSchema = z.object({
  name: z.string(),
  /**
   * The id of the request the app was first built for, whose records keep
   * the app's own names; null when it was built from an app spec alone.
   */
  first: z.string().nullable(),
  /**
   * The later request being built: round, readiness, result, visibility and
   * planReview read and write its records. Null once the first request is
   * being revised again.
   */
  building: z.string().nullable(),
  /**
   * Each later request, oldest first, once: its records are named by its id.
   */
  requests: z.array(LaterRequestSchema).refine(
    (requests) => new Set(requests.map((r) => r.id)).size === requests.length,
    "each later request is listed once, by its id",
  ),
  /** Each build left unfinished and unpublished, oldest first. */
  left: z.array(LeftBuildSchema).optional(),
});

/** A later request, as the requests record holds it. */
export type LaterRequest = z.infer<typeof LaterRequestSchema>;
/** An app's requests record: its later requests and the one being built. */
export type RequestsRecord = z.infer<typeof RequestsSchema>;

/** An assessment record: what needs building, and the evidence. */
export type AssessmentRecord = z.infer<typeof AssessmentSchema>;

/** A draft record: which files were written where. */
export type DraftRecord = z.infer<typeof DraftSchema>;
/** A reuse record: what stands in for the draft on a reuse path. */
export type ReuseRecord = z.infer<typeof ReuseSchema>;
/** A prefill record: the starter app spec and what is left to decide. */
export type PrefillRecord = z.infer<typeof PrefillSchema>;
/** A plan review record: the verdict on one version of the build plan. */
export type PlanReviewRecord = z.infer<typeof PlanReviewSchema>;
/** A visibility record: the recommendation and its checks. */
export type VisibilityRecord = z.infer<typeof VisibilitySchema>;
/** A readiness record: the review, the criteria and the blockers. */
export type ReadinessRecord = z.infer<typeof ReadinessSchema>;
/** An app's review rounds, and the version its last finished build published. */
export type ReviewRoundsRecord = z.infer<typeof ReviewRoundsSchema>;
