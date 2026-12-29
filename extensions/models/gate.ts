/**
 * @puddleworks/puddleworks-factory/gate — is this build ready, at this commit?
 *
 * `check` runs Factory's visibility and readiness workflows on a checkout at
 * the approved commit, checks what they leave to the builder (the checkout is
 * clean and at that commit, the commit fast-forwards main, a pull request's
 * head is that commit, Capture still holds the spec the build was made for),
 * and records one ready or blocked answer for the app. `latest` answers from
 * that record, running nothing. It never pushes, publishes or merges, and
 * calls no model (extensions/lib/gate.ts).
 *
 * @module
 */
import { z } from "npm:zod@4";
import {
  answerLines,
  checkGate,
  GateRecordSchema,
  type GateTools,
  type GhRun,
} from "../lib/gate.ts";
import { checkoutGit } from "../lib/git.ts";
import { mainReader } from "../lib/history.ts";
import { realSwamp } from "../lib/recipe_check.ts";
import { safeText } from "../lib/redact.ts";

/** The behavior's settings: where the build records and capture-spec are. */
export const GlobalArgsSchema = z.object({
  factoryRepo: z.string().default("").describe(
    "The swamp repo that holds Factory's build records, as an absolute path; a leading ~/ is your home folder. Leave blank when it is the repo this runs in.",
  ),
  captureSpec: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]*$/).default(
    "capture-spec-model",
  ).describe(
    "The name of the @puddleworks/capture-spec behavior in the repo this runs in.",
  ),
});
/** The settings, as the methods see them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Workflows pass "" for an input left blank; treat it as not given. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());
const AppSchema = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const FolderSchema = z.string().startsWith("/", "must be an absolute path");

const CheckArgsSchema = z.object({
  app: AppSchema.describe(
    "The app's name in Factory's records, or a reuse build's name.",
  ),
  commit: z.string().regex(
    /^[0-9a-f]{40}$/,
    "must be a whole commit ID, 40 characters",
  ).describe("The approved commit, in full."),
  targetDir: optional(FolderSchema).describe(
    "The checkout, as an absolute path. Leave blank for the one in the build's record.",
  ),
  review: optional(z.string()).describe(
    "The review report. Leave blank for the one for the content as it is.",
  ),
  pullRequest: optional(z.string()).describe(
    "https URL of a pull request whose head must be the commit. Leave blank when there is none.",
  ),
  captureNumber: z.preprocess(
    (v) => (v === "" || v === 0 || v === "0" ? undefined : v),
    z.coerce.number().int().positive().optional(),
  ).describe(
    "The Capture request whose agreed spec must be the build's. Leave at 0 to leave that check out.",
  ),
  decision: optional(z.enum(["public", "private"])).describe(
    "What is decided for the package. Leave blank for the decision last recorded.",
  ),
  privateReason: optional(z.string()).describe("Why it stays private."),
  privateUntil: optional(z.string()).describe("How long it stays private."),
  publicWhen: optional(z.string()).describe("What would make it public."),
  namesFile: optional(FolderSchema).describe(
    "The file of names that must not be public, as an absolute path. Leave blank for the one last recorded.",
  ),
});

const LatestArgsSchema = z.object({
  app: z.string().toLowerCase().pipe(AppSchema).describe("The app's name."),
});

const AnswerSchema = z.object({
  app: z.string(),
  items: z.array(z.object({ line: z.string() })),
});

/** The part of swamp's method context the methods use. */
interface MethodContext {
  globalArgs: GlobalArgs;
  /** The swamp repo this runs in. */
  repoDir: string;
  logger: { info: (msg: string, props?: Record<string, unknown>) => void };
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
  readResource?: (name: string) => Promise<Record<string, unknown> | null>;
  /** Stands in for swamp, git and gh in tests. */
  tools?: GateTools;
}

const GH_MS = 60_000;

/** gh itself. It only reads: pr view and repo view. */
const realGh: GhRun = async (args) => {
  const signal = AbortSignal.timeout(GH_MS);
  // No shell is involved, so each argument stays one; the README says the
  // gate starts gh.
  // swamp-quality-ignore deno-command
  const run = await new Deno.Command("gh", {
    args,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
    signal,
  }).output();
  if (signal.aborted && run.code !== 0) {
    throw new Error(`gh gave no answer in ${GH_MS / 1000} s`);
  }
  const text = new TextDecoder();
  return {
    code: run.code,
    stdout: text.decode(run.stdout),
    stderr: text.decode(run.stderr),
  };
};

const REAL: Omit<GateTools, "home"> = {
  swamp: realSwamp,
  gh: realGh,
  git: checkoutGit,
  main: mainReader(),
  now: () => new Date(),
};

/** The folder a setting names, or `own` when it is blank. */
function repoAt(setting: string, own: string): string {
  if (setting === "") return own;
  const path = setting.startsWith("~/")
    ? `${Deno.env.get("HOME") ?? ""}${setting.slice(1)}`
    : setting;
  if (!path.startsWith("/")) {
    throw new Error("factoryRepo must be an absolute path, or start with ~/.");
  }
  return path.replace(/\/+$/, "");
}

const recordOf = (app: string) => `gate-${app}`;

/** The behavior type: whether a build is ready at one commit. */
export const model = {
  type: "@puddleworks/puddleworks-factory/gate",
  version: "2026.12.29.1",
  upgrades: [
    {
      toVersion: "2026.12.26.4",
      description: "The first version of this behavior. Nothing to migrate.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.29.1",
      description:
        "No change to this behavior; the version moves with the package. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
  ],
  globalArguments: GlobalArgsSchema,
  resources: {
    gate: {
      description:
        "The last answer for one app: ready or blocked, the commit, each check, and each blocker.",
      schema: GateRecordSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    answer: {
      description: "What latest last answered, one line an item.",
      schema: AnswerSchema,
      lifetime: "infinite" as const,
      garbageCollection: 5,
    },
  },
  methods: {
    check: {
      description:
        "Check that a build is ready at one approved commit, and record ready or blocked with " +
        "every blocker. It checks that the checkout is clean and at that commit and that the " +
        "commit fast-forwards origin's main; that a pull request's head is that commit, when one " +
        "is given; that Capture's agreed spec is the build's, when a request number is given; and " +
        "then runs Factory's visibility and readiness workflows in the repo that holds the build's " +
        "records, reuse builds included, and reads the first three again. A check that can't be " +
        "made blocks. It starts swamp, git and gh, runs the app's tests through readiness, and " +
        "never pushes, publishes or merges.",
      arguments: CheckArgsSchema,
      execute: async (
        args: z.infer<typeof CheckArgsSchema>,
        context: MethodContext,
      ) => {
        context.logger.info("Checking {app} at {commit}", {
          app: args.app,
          commit: args.commit,
        });
        const answer = await checkGate(args, {
          factoryRepo: repoAt(context.globalArgs.factoryRepo, context.repoDir),
          ownRepo: context.repoDir,
          captureSpec: context.globalArgs.captureSpec,
        }, context.tools ?? { ...REAL, home: Deno.env.get("HOME") });
        for (const line of answerLines(answer)) {
          context.logger.info("{line}", { line: safeText(line) });
        }
        const handle = await context.writeResource(
          "gate",
          recordOf(args.app),
          GateRecordSchema.parse(answer),
        );
        return { dataHandles: [handle] };
      },
    },
    latest: {
      description:
        "Answer with the last check recorded for an app: ready or blocked, the commit, each " +
        "blocker, and the optional checks that weren't asked for. It reads that record and runs " +
        "nothing. No items when the app was never checked.",
      arguments: LatestArgsSchema,
      execute: async (
        { app }: z.infer<typeof LatestArgsSchema>,
        context: MethodContext,
      ) => {
        context.logger.info("Reading the last check of {app}", { app });
        const held = await context.readResource?.(recordOf(app));
        const lines = held ? answerLines(GateRecordSchema.parse(held)) : [];
        const handle = await context.writeResource("answer", "answer", {
          app,
          items: lines.map((line) => ({ line })),
        });
        return { dataHandles: [handle] };
      },
    },
  },
};
