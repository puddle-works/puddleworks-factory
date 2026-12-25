/**
 * puddleworks.dev/factory-profile/v1 — what a builder needs to know about one
 * app before changing it: what the extension is the home for, its methods and
 * the requests each serves, where new code goes, what to reuse, its fixtures
 * and its invariants. It lives in the app repo as `spec/factory.json`.
 *
 * Factory owns this contract. It informs the builder (Y307 a): `assess` still
 * takes `home` as an input. It holds nothing `spec/app-spec.json` already
 * says, such as the app's name, purpose or settings.
 * docs/contracts/factory-profile.md describes it, with an example.
 *
 * @module
 */
import { z } from "npm:zod@4";

/** The `apiVersion` every v1 profile carries. */
export const FACTORY_PROFILE_V1 = "puddleworks.dev/factory-profile/v1";

/**
 * A path inside the app repo, relative to its root: never absolute (no
 * leading `/`, no drive letter), never through `..`, never the root itself
 * (empty, or only `.` and `/`), and with `/` between folders. A folder may
 * end in `/`. It can't start with `-`, which git would read as an option,
 * hold a NUL, or have spaces at either end.
 */
const RepoPath = z.string().refine(
  (p) =>
    !p.startsWith("/") && !p.includes("\\") && !p.split("/").includes("..") &&
    !/^[A-Za-z]:/.test(p) && !p.includes("\0") && !p.startsWith("-") &&
    p.trim() === p &&
    p.split("/").some((part) => part !== "" && part !== "."),
  "must be a path inside the app repo: relative, with no .. and no backslash, " +
    "no drive letter, not the repo root, no leading -, no NUL and no spaces " +
    "at either end",
);

/** Text a builder writes, which can't be blank. */
const Text = z.string().trim().min(1);

/** One method of the app, and the requests it serves. */
const MethodSchema = z.strictObject({
  /** The method's name on the model, such as `run` or `sendOrders`. */
  name: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  /** The model file that defines it. */
  model: RepoPath,
  /** The workflow that runs it, when it has one. */
  workflow: RepoPath.optional(),
  /** The recipe workflow that routes phrases to it, when it has one. */
  recipe: RepoPath.optional(),
  /** True when it changes nothing outside its own data. */
  readOnly: z.boolean(),
  /**
   * The id of each request it serves: the outcome spec's `request.id` for the
   * request the app was built for, and a later request's `requests[].id` in
   * spec/app-spec.json.
   */
  serves: z.array(Text),
});

/** One file to reuse, or one fixture, and what it is. */
const FileNoteSchema = z.strictObject({
  path: RepoPath,
  what: Text,
});

/** The builder profile of one app. */
export const FactoryProfileSchema = z.strictObject({
  apiVersion: z.literal(FACTORY_PROFILE_V1),
  kind: z.literal("FactoryProfile"),
  /** The package, `@<scope>/<name>`. */
  extension: z.string().regex(/^@[a-z0-9-]+\/[a-z0-9-]+$/),
  /** What the extension is the home for, and what never belongs in it. */
  home: z.strictObject({
    for: Text,
    never: z.array(Text),
  }),
  /** Every method the app has today. */
  methods: z.array(MethodSchema).min(1),
  /** Where a new method's model, workflow and tests go. */
  newMethods: z.strictObject({
    model: RepoPath,
    workflow: RepoPath,
    tests: RepoPath,
  }),
  /** Code a change should use rather than write again. */
  reuse: z.array(FileNoteSchema),
  /** Test data a change's tests can use. */
  fixtures: z.array(FileNoteSchema),
  /** What must stay true whatever changes; each needs a test. */
  invariants: z.array(z.strictObject({
    id: z.string().regex(/^[A-Za-z0-9-]+$/),
    text: Text,
  })),
}).superRefine((profile, ctx) => {
  const once = (
    list: string[],
    path: (i: number) => (string | number)[],
  ) => {
    const seen = new Set<string>();
    list.forEach((key, i) => {
      if (seen.has(key)) {
        ctx.addIssue({
          code: "custom",
          path: path(i),
          message: `"${key}" is listed more than once`,
        });
      }
      seen.add(key);
    });
  };
  once(profile.methods.map((m) => m.name), (i) => ["methods", i, "name"]);
  once(profile.invariants.map((v) => v.id), (i) => ["invariants", i, "id"]);
});

/** A parsed `puddleworks.dev/factory-profile/v1`. */
export type FactoryProfile = z.infer<typeof FactoryProfileSchema>;

/** Read a profile from parsed JSON. Problems are plain language. */
export function parseFactoryProfile(
  value: unknown,
):
  | { ok: true; profile: FactoryProfile }
  | { ok: false; problems: string[] } {
  const parsed = FactoryProfileSchema.safeParse(value);
  if (parsed.success) return { ok: true, profile: parsed.data };
  return {
    ok: false,
    problems: parsed.error.issues.map((issue) => {
      const where = issue.path.join(".") || "(top level)";
      if (where === "apiVersion") {
        return `apiVersion must be "${FACTORY_PROFILE_V1}".`;
      }
      if (issue.code === "unrecognized_keys") {
        return `${where}: ${
          issue.keys.map((k) => JSON.stringify(k)).join(", ")
        } is not a field of a factory profile`;
      }
      return `${where}: ${issue.message}`;
    }),
  };
}
