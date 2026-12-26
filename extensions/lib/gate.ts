/**
 * The readiness gate: Factory's visibility and readiness assessments at one
 * approved commit, with what they leave out, as one ready or blocked record.
 *
 * The assessments run through Factory's own workflows, in the swamp repo that
 * holds the build's records, and are not changed or repeated here. Around
 * them the gate checks that the checkout is that commit and nothing else,
 * that the commit fast-forwards origin's main, and, when asked, that a pull
 * request's head is that commit and that Capture still holds the spec the
 * build was made for. These are read again after the assessments, which run
 * the app's tests, so nothing that moves meanwhile passes.
 *
 * It fails closed: a command that fails, times out or can't be read is a
 * blocker, and so is an assessment whose record isn't from this run.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { type GitRun, gitStatus } from "./git.ts";
import type { MainReader } from "./history.ts";
import { RESOURCE_PREFIX } from "./names.ts";
import type { SwampRun } from "./recipe_check.ts";
import { PrivateReasonSchema } from "./records.ts";
import { hideSecrets, safeText } from "./redact.ts";
import { recordName } from "./requests.ts";
import { githubRepo } from "./target.ts";
import { hideEmails } from "./visibility.ts";

/** Each check the gate makes, as a person reads it. */
export const CHECKS = {
  git: "commit",
  pullRequest: "pull request",
  capture: "agreed spec",
  visibility: "visibility",
  readiness: "readiness",
} as const;

/** The name of one of the gate's checks. */
export type CheckId = keyof typeof CHECKS;

/** One answer for one app at one commit. */
export const GateRecordSchema = z.object({
  app: z.string(),
  /** The approved commit, in full. */
  commit: z.string(),
  /** No blockers, and every check that was asked for passed. */
  ready: z.boolean(),
  checks: z.array(z.object({
    id: z.enum(["git", "pullRequest", "capture", "visibility", "readiness"]),
    status: z.enum(["passed", "blocked", "not-asked"]),
  })),
  /** Everything to sort out first; no path, email or secret. */
  blockers: z.array(z.string()),
  /** What the visibility check recommended, and what is decided. */
  recommendation: z.enum(["public", "private"]).nullable(),
  decision: z.enum(["public", "private"]).nullable(),
  package: z.string().nullable(),
  version: z.string().nullable(),
  /** Where origin's main was when last read. */
  mainCommit: z.string().nullable(),
  pullRequest: z.string().nullable(),
  captureNumber: z.number().int().nullable(),
  checkedAt: z.iso.datetime(),
});

/** One answer for one app at one commit. */
export type GateRecord = z.infer<typeof GateRecordSchema>;

/** What to check. */
export interface GateArgs {
  app: string;
  /** The approved commit, in full. */
  commit: string;
  /** The checkout; the one in the build's record when left out. */
  targetDir?: string;
  /** The review report; the one for the content as it is when left out. */
  review?: string;
  pullRequest?: string;
  captureNumber?: number;
  /** The visibility decision; the last one recorded when left out. */
  decision?: "public" | "private";
  privateReason?: string;
  privateUntil?: string;
  publicWhen?: string;
  namesFile?: string;
}

/** Where things are. */
export interface GateSettings {
  /** The swamp repo that holds Factory's build records. */
  factoryRepo: string;
  /** The swamp repo the gate runs in, where capture-spec is. */
  ownRepo: string;
  /** The capture-spec behavior's name. */
  captureSpec: string;
}

/** Run gh with args. */
export type GhRun = (
  args: string[],
) => Promise<{ code: number; stdout: string; stderr: string }>;

/** The programs the gate starts, so a test can stand in for them. */
export interface GateTools {
  swamp: SwampRun;
  gh: GhRun;
  /** git for the checkout at a root, which only reads. */
  git: (root: string) => GitRun;
  main: MainReader;
  now: () => Date;
  /** The home folder, never shown. */
  home?: string;
}

/** The longest each command may take. A slower one blocks. */
const QUERY_MS = 60_000;
const QUALITY_MS = 5 * 60_000;
const VISIBILITY_MS = 15 * 60_000;
const READINESS_MS = 45 * 60_000;

/** Factory's behavior, as its own workflows name it. */
const FACTORY = "puddleworks-factory";
const PACKAGE = "@puddleworks/puddleworks-factory";

/** Where a Capture request can be while its agreed spec is the current one. */
const AGREED = ["agreed", "building", "released"];

type Json = Record<string, unknown>;
const record = (v: unknown): Json | null =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? v as Json : null;
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const str = (v: unknown): string => typeof v === "string" ? v : "";
const reason = (e: unknown) => e instanceof Error ? e.message : String(e);
const lastLine = (text: string) => text.trim().split("\n").at(-1) ?? "";
const parsed = (text: string): Json | null => {
  try {
    return record(JSON.parse(text));
  } catch {
    return null;
  }
};

/** What Factory recorded about the build. */
interface BuildFacts {
  repository: string | null;
  targetDir: string;
  spec: { version: number; specHash: string } | null;
  /** The name of one of the build's records. */
  name: (prefix: string) => string;
}

/** The parts of a draft or reuse record the gate reads. */
const BuildRecord = z.object({
  targetDir: z.string(),
  repository: z.string().optional(),
  source: z.object({
    version: z.number().optional(),
    specHash: z.string().optional(),
  }).optional(),
});

/** The parts of a requests record the gate reads. */
const RequestsFacts = z.object({
  building: z.string().nullable(),
  requests: z.array(z.object({
    id: z.string(),
    source: z.object({ version: z.number(), specHash: z.string() }),
    targetDir: z.string(),
  })),
});

/** The parts of a visibility record a new check is given again. */
const LastVisibility = z.object({
  decision: z.enum(["public", "private"]),
  privateReason: PrivateReasonSchema.optional(),
  namesFile: z.string().optional(),
});

/** What every assessment's record says about the run that wrote it. */
const AssessedSchema = z.object({
  targetDir: z.string(),
  assessedAt: z.iso.datetime(),
  commit: z.string().nullable().optional(),
});

const VisibilityFacts = AssessedSchema.extend({
  recommendation: z.enum(["public", "private"]),
  decision: z.enum(["public", "private"]),
  canBePublic: z.boolean(),
  problems: z.array(z.string()).default([]),
  checks: z.array(
    z.object({ id: z.string(), role: z.string(), ok: z.boolean() }),
  ),
});

const ReadinessFacts = AssessedSchema.extend({
  ready: z.boolean(),
  blockers: z.array(z.string()),
  package: z.string().nullable(),
  version: z.string().nullable(),
});

/**
 * Text from another program as the record may keep it: the folders it names
 * by what they are, no home path, no secret and nobody's email.
 */
function cleaner(folders: Array<[string | undefined, string]>) {
  const known = folders.filter((f): f is [string, string] =>
    f[0] !== undefined && f[0].length > 1
  );
  return (text: string): string => {
    let clean = text.replace(/file:\/\/(?=\/)/g, "");
    for (const [path, name] of known) clean = clean.replaceAll(path, name);
    clean = clean
      .replace(/(?:\/Users|\/home)\/[^\s/"'`),;:]+/g, "~")
      .replace(/[A-Za-z]:\\Users\\[^\\\s]+/g, "~")
      .replace(/-(?:Users|home)-[^\s/"'`),;:]+/g, "~");
    return hideEmails(safeText(hideSecrets(clean)));
  };
}

/** Run the gate once: every check it can make, and one record of them all. */
export async function checkGate(
  args: GateArgs,
  settings: GateSettings,
  tools: GateTools,
): Promise<GateRecord> {
  const { app, commit } = args;
  const blockers: Array<{ id: CheckId; text: string }> = [];
  const block = (id: CheckId, text: string) => {
    if (!blockers.some((b) => b.id === id && b.text === text)) {
      blockers.push({ id, text });
    }
  };
  /** Do one part of a check. Whatever stops it is a blocker. */
  const part = async <T>(
    id: CheckId,
    what: string,
    fn: () => Promise<T>,
  ): Promise<T | null> => {
    try {
      return await fn();
    } catch (e) {
      block(id, `${what}: ${reason(e)}`);
      return null;
    }
  };

  /** What a command answered as JSON; throws when it gave no answer. */
  const answer = (
    what: string,
    out: { code: number; stdout: string; stderr: string },
  ): Json => {
    const value = parsed(out.stdout);
    if (value && (out.code === 0 || value.status !== undefined)) return value;
    if (out.code !== 0) {
      // swamp --json gives its error as JSON over several lines, on stderr.
      const said = str(value?.error) || str(parsed(out.stderr)?.error) ||
        lastLine(out.stderr || out.stdout);
      throw new Error(`${what} failed${said ? `: ${said}` : ""}`);
    }
    throw new Error(`${what} gave no answer that can be read`);
  };

  /** One of Factory's records, or null when there is none. */
  const factoryRecord = async (name: string): Promise<Json | null> => {
    const found = answer(
      "reading Factory's records",
      await tools.swamp(
        [
          "data",
          "query",
          `behavior("${FACTORY}") && name == "${name}"`,
          "--select",
          "content",
          "--json",
          "--repo-dir",
          settings.factoryRepo,
        ],
        settings.factoryRepo,
        QUERY_MS,
      ),
    );
    if (!Array.isArray(found.results)) {
      throw new Error("reading Factory's records gave no list of records");
    }
    return record(found.results[0]);
  };

  /** Run one of Factory's workflows; throws with its reason if it fails. */
  const factoryRun = async (
    workflow: string,
    inputs: Record<string, string | undefined>,
    timeoutMs: number,
  ) => {
    // workflow run has no --literal-inputs: it reads @path as a file, unless
    // the @ is escaped, and evaluates ${{ }}, which can't be.
    const given = Object.entries(inputs).flatMap(([k, v]) => {
      if (v === undefined) return [];
      if (v.includes("${{")) throw new Error(`${k} holds an expression`);
      return ["--input", `${k}=${v.replace(/^@/, "\\@")}`];
    });
    const run = answer(
      `the ${workflow} workflow`,
      await tools.swamp(
        [
          "workflow",
          "run",
          `${PACKAGE}-${workflow}`,
          ...given,
          "--json",
          "--repo-dir",
          settings.factoryRepo,
        ],
        settings.factoryRepo,
        timeoutMs,
      ),
    );
    if (run.status !== "succeeded") {
      const said = list(run.jobs).flatMap((j) => list(record(j)?.steps))
        .map((s) => str(record(s)?.error)).filter(Boolean).join("; ");
      throw new Error(
        `the ${workflow} workflow ${str(run.status) || "didn't succeed"}` +
          (said ? `: ${said}` : ""),
      );
    }
  };

  /** This run's record of an assessment; throws for any other. */
  const assessed = async <T extends z.infer<typeof AssessedSchema>>(
    schema: z.ZodType<T>,
    name: string,
    since: Date,
    root: string,
  ): Promise<T> => {
    const held = await factoryRecord(name);
    if (!held) throw new Error("it left no record");
    const { data } = schema.safeParse(held);
    if (!data) throw new Error("its record can't be read");
    if (Date.parse(data.assessedAt) < since.getTime()) {
      throw new Error("its record is from before this check");
    }
    if (data.targetDir.replace(/\/+$/, "") !== root) {
      throw new Error("its record is of another checkout");
    }
    return data;
  };

  const build = await part("readiness", "Factory's build record", async () => {
    const draft = await factoryRecord(app);
    const found = draft ??
      await factoryRecord(`${RESOURCE_PREFIX.reuse}${app}`);
    if (!found) {
      throw new Error(`Factory has no build of ${app} in its records`);
    }
    const held = BuildRecord.safeParse(found).data;
    if (!held) throw new Error("it can't be read");
    const spec = held.source;
    const facts: BuildFacts = {
      repository: held.repository ?? null,
      targetDir: held.targetDir,
      spec: spec?.version !== undefined && spec.specHash !== undefined
        ? { version: spec.version, specHash: spec.specHash }
        : null,
      name: (prefix) => recordName(prefix, app, null),
    };
    if (!draft) return facts;
    const later = await factoryRecord(`${RESOURCE_PREFIX.requests}${app}`);
    if (!later) return facts;
    const requests = RequestsFacts.safeParse(later);
    if (!requests.success) {
      throw new Error("the record of its later requests can't be read");
    }
    const { building } = requests.data;
    if (building === null) return facts;
    const now = requests.data.requests.find((r) => r.id === building);
    if (!now) throw new Error("the request being built isn't in its record");
    return {
      ...facts,
      targetDir: now.targetDir,
      spec: now.source,
      name: (prefix: string) => recordName(prefix, app, building),
    };
  });

  const root = (args.targetDir ?? build?.targetDir)?.replace(/\/+$/, "");
  const clean = cleaner([
    [root, "the checkout"],
    [settings.factoryRepo, "Factory's repo"],
    [settings.ownRepo, "this repo"],
    [tools.home, "~"],
  ]);
  let mainCommit: string | null = null;

  /** The checkout is the approved commit, whole, and can go to main. */
  const checkCommit = async () => {
    if (!root) {
      block("git", "The commit wasn't checked: no checkout is known.");
      return;
    }
    const git = tools.git(root);
    const shown = (paths: string[]) =>
      `${paths.slice(0, 5).join(", ")}${paths.length > 5 ? ", ..." : ""}`;
    await part("git", "The checkout couldn't be read", async () => {
      const changed = (await gitStatus(git, root)).flatMap((e) => e.paths);
      if (changed.length) {
        block("git", `The checkout isn't clean: ${shown(changed)}.`);
      }
      // git status trusts these flags, so an edit under one isn't listed.
      const files = await git(["ls-files", "-v", "-z"], root);
      if (files.code !== 0) throw new Error(lastLine(files.stderr));
      const unchecked = files.stdout.split("\0")
        .filter((e) => /^([a-z]|S) /.test(e)).map((e) => e.slice(2));
      if (unchecked.length) {
        block(
          "git",
          `The checkout has files git is told not to check: ${
            shown(unchecked)
          }. Clear the flag with git update-index --no-assume-unchanged or ` +
            "--no-skip-worktree.",
        );
      }
      // Nor does it list an ignored file, which the tests and the package
      // would use though the commit doesn't have it.
      const ignored = await git([
        "ls-files",
        "--others",
        "--ignored",
        "--exclude-standard",
        "-z",
        "--",
        "extensions",
        "workflows",
      ], root);
      if (ignored.code !== 0) throw new Error(lastLine(ignored.stderr));
      const hidden = ignored.stdout.split("\0").filter((p) =>
        p && !p.endsWith(".DS_Store")
      );
      if (hidden.length) {
        block(
          "git",
          `The checkout has files git ignores beside the package's code, so the commit doesn't have them: ${
            shown(hidden)
          }.`,
        );
      }
      const head = await git(["rev-parse", "--verify", "HEAD"], root);
      if (head.code !== 0) throw new Error(lastLine(head.stderr));
      if (head.stdout.trim() !== commit) {
        block(
          "git",
          `The checkout is at ${head.stdout.trim()}, not the approved commit ${commit}.`,
        );
      }
    });
    await part("git", "Origin's main couldn't be compared", async () => {
      const main = await tools.main(root);
      if ("error" in main) throw new Error(main.error);
      mainCommit = main.commit;
      const { code, stderr } = await git(
        ["merge-base", "--is-ancestor", main.commit, commit],
        root,
      );
      if (code === 1) {
        // A cut-off history can't show that main is behind the commit.
        const shallow = await git(
          ["rev-parse", "--is-shallow-repository"],
          root,
        );
        if (shallow.stdout.trim() !== "false") {
          throw new Error(
            "the checkout is shallow, so run git fetch --unshallow in it first",
          );
        }
        block(
          "git",
          `The approved commit ${commit} doesn't fast-forward main, which is at ${main.commit}.`,
        );
      } else if (code !== 0) throw new Error(lastLine(stderr));
    });
  };

  const checkPullRequest = async () => {
    const url = args.pullRequest;
    if (url === undefined) return;
    await part(
      "pullRequest",
      "The pull request couldn't be checked",
      async () => {
        const m = /^(https:\/\/github\.com\/[^/]+\/[^/]+)\/pull\/\d+$/.exec(
          url,
        );
        const repo = m && githubRepo(m[1]);
        if (!repo) throw new Error("it isn't the URL of a GitHub pull request");
        const mine = build?.repository ? githubRepo(build.repository) : null;
        if (repo !== mine) {
          throw new Error(
            `it is in ${repo}, not ${mine ?? "a repo known to be the build's"}`,
          );
        }
        const head = str(
          answer(
            "gh pr view",
            await tools.gh(["pr", "view", url, "--json", "headRefOid"]),
          ).headRefOid,
        );
        if (!/^[0-9a-f]{40}$/.test(head)) {
          throw new Error(
            "gh gave no head commit",
          );
        }
        if (head !== commit) {
          block(
            "pullRequest",
            `The pull request's head is ${head}, not the approved commit ${commit}.`,
          );
        }
      },
    );
  };

  const checkCapture = async () => {
    const number = args.captureNumber;
    if (number === undefined) return;
    await part("capture", "Capture's spec couldn't be checked", async () => {
      const run = answer(
        "capture-spec",
        await tools.swamp(
          [
            "behavior",
            "run",
            settings.captureSpec,
            "run",
            "--input",
            `number=${number}`,
            "--json",
            "--repo-dir",
            settings.ownRepo,
          ],
          settings.ownRepo,
          QUERY_MS,
        ),
      );
      if (run.status !== "succeeded") {
        throw new Error(
          `capture-spec ${str(run.status)}: ${
            str(run.error) || "no reason given"
          }`,
        );
      }
      const result = list(run.dataArtifacts).map(record)
        .find((a) => a?.name === "result");
      const items = record(result?.attributes)?.items;
      if (!Array.isArray(items)) throw new Error("capture-spec gave no result");
      const agreed = items.map(record).find((i) => i?.kind === "agreement");
      if (!agreed) throw new Error(`Capture has no agreed spec for #${number}`);
      if (!AGREED.includes(str(agreed.status))) {
        block(
          "capture",
          `Capture has request #${number} as ${
            str(agreed.status) || "in no known state"
          }, so its agreed spec may be about to change.`,
        );
      }
      const { spec } = build ?? {};
      if (!spec) throw new Error("the build has no agreed spec to compare");
      if (
        agreed.version !== spec.version || agreed.specHash !== spec.specHash
      ) {
        block(
          "capture",
          `The build is of spec version ${spec.version} (${spec.specHash}), and ` +
            `Capture's agreed spec for #${number} is version ${agreed.version} (${agreed.specHash}).`,
        );
      }
    });
  };

  const checkMoving = async () => {
    await checkCommit();
    await checkPullRequest();
    await checkCapture();
  };

  /** Who can see the repo now, as the visibility workflow takes it. */
  const repoVisibility = async (): Promise<string> => {
    const repo = build?.repository ? githubRepo(build.repository) : null;
    // Factory looks nothing up for an Amp project, and says so in its record.
    if (!repo) return "unknown";
    const seen = str(
      answer(
        "gh repo view",
        await tools.gh(["repo", "view", repo, "--json", "visibility"]),
      ).visibility,
    ).toLowerCase();
    if (seen === "internal") return "private";
    if (seen !== "public" && seen !== "private") {
      throw new Error("gh didn't say who can see the repo");
    }
    return seen;
  };

  await checkMoving();

  let seen: z.infer<typeof VisibilityFacts> | null = null;
  let said: z.infer<typeof ReadinessFacts> | null = null;
  if (build && root) {
    const quality = await part(
      "visibility",
      "The package couldn't be scored",
      async () => {
        const q = answer(
          "swamp extension quality",
          await tools.swamp(
            ["extension", "quality", "manifest.yaml", "--json"],
            root,
            QUALITY_MS,
          ),
        );
        const hash = str(q.cacheHash);
        if (typeof q.percentage !== "number" || !/^[0-9a-f]{64}$/.test(hash)) {
          throw new Error("swamp gave no score and content hash");
        }
        const later = record(q.ifProvisionalEarned)?.percentage;
        return {
          hash,
          now: Math.floor(q.percentage),
          later: typeof later === "number" ? Math.floor(later) : 0,
        };
      },
    );

    seen = await part(
      "visibility",
      "Visibility couldn't be checked",
      async () => {
        const name = build.name(RESOURCE_PREFIX.visibility);
        const held = await factoryRecord(name);
        const last = LastVisibility.safeParse(held).data;
        const decision = args.decision ?? last?.decision;
        if (!decision) {
          throw new Error(
            "no decision is recorded for this build: give decision, and " +
              "namesFile for public, or privateReason, privateUntil and " +
              "publicWhen for private",
          );
        }
        // Turning a public build private needs a reason of its own.
        const why = decision === "private" && last?.decision === "public"
          ? undefined
          : last?.privateReason;
        const whoSees = await part(
          "visibility",
          "Who can see the repo isn't known",
          repoVisibility,
        );
        if (!quality) return null;
        const since = tools.now();
        await factoryRun("visibility", {
          name: app,
          quality: String(quality.now),
          provisionalQuality: String(quality.later),
          repoVisibility: whoSees ?? "unknown",
          decision,
          // A public decision has them too while its manifest is still private.
          privateReason: args.privateReason ?? why?.reason,
          privateUntil: args.privateUntil ?? why?.until,
          publicWhen: args.publicWhen ?? why?.publicWhen,
          namesFile: decision === "public"
            ? args.namesFile ?? last?.namesFile
            : undefined,
          targetDir: root,
        }, VISIBILITY_MS);
        const data = await assessed(VisibilityFacts, name, since, root);
        // Only a public decision's record names its commit; a private one is
        // tied to this run, this checkout and the commit checks around it.
        if (
          (data.decision === "public" || data.commit) && data.commit !== commit
        ) {
          throw new Error(
            `it checked ${
              data.commit ?? "no commit"
            }, not the approved commit ${commit}`,
          );
        }
        const failed = data.checks.filter((c) => c.role === "required" && !c.ok)
          .map((c) => c.id);
        if (!data.canBePublic || failed.length) {
          block(
            "visibility",
            `Required visibility checks failed: ${
              failed.join(", ") || "Factory's record says which"
            }.`,
          );
        }
        for (const p of data.problems) block("visibility", p);
        return data;
      },
    );

    said = await part(
      "readiness",
      "Readiness couldn't be checked",
      async () => {
        // With no report for this content, readiness says so itself.
        const review = args.review ??
          await reviewFor(root, quality?.hash ?? "unknown");
        const since = tools.now();
        await factoryRun("readiness", {
          name: app,
          review,
          pullRequest: args.pullRequest,
          commit,
          targetDir: root,
        }, READINESS_MS);
        const data = await assessed(
          ReadinessFacts,
          build.name(RESOURCE_PREFIX.readiness),
          since,
          root,
        );
        if (data.commit !== commit) {
          throw new Error(
            `it checked ${
              data.commit ?? "no commit"
            }, not the approved commit ${commit}`,
          );
        }
        for (const b of data.blockers) block("readiness", b);
        if (!data.ready && data.blockers.length === 0) {
          block(
            "readiness",
            "Factory says the build is not ready, and not why.",
          );
        }
        return data;
      },
    );
    // The assessments take minutes and run the app's tests.
    await checkMoving();
  } else {
    block("visibility", "Visibility wasn't checked: no build is known.");
    block("readiness", "Readiness wasn't checked: no build is known.");
  }

  const done: Record<CheckId, boolean> = {
    git: true,
    pullRequest: args.pullRequest !== undefined,
    capture: args.captureNumber !== undefined,
    visibility: true,
    readiness: true,
  };
  const checks = (Object.keys(CHECKS) as CheckId[]).map((id) => ({
    id,
    status: !done[id]
      ? "not-asked" as const
      : blockers.some((b) => b.id === id)
      ? "blocked" as const
      : "passed" as const,
  }));
  return {
    app,
    commit,
    ready: blockers.length === 0 && seen !== null && said !== null,
    checks,
    blockers: [...new Set(blockers.map((b) => clean(b.text)))],
    recommendation: seen?.recommendation ?? null,
    decision: seen?.decision ?? null,
    package: said?.package ?? null,
    version: said?.version ?? null,
    mainCommit,
    pullRequest: args.pullRequest === undefined
      ? null
      : clean(args.pullRequest),
    captureNumber: args.captureNumber ?? null,
    checkedAt: tools.now().toISOString(),
  };
}

const REVIEWS = "swamp-extension-review";

/** The review report for the content `hash`, relative to the checkout. */
async function reviewFor(root: string, hash: string): Promise<string> {
  try {
    for await (const entry of Deno.readDir(`${root}/${REVIEWS}`)) {
      if (entry.name.endsWith(`-${hash}.json`)) {
        return `${REVIEWS}/${entry.name}`;
      }
    }
  } catch { /* readiness says there is no report */ }
  return `${REVIEWS}/none-${hash}.json`;
}

/** The answer to "readiness for <app>", one line each. */
export function answerLines(r: GateRecord): string[] {
  const n = r.blockers.length;
  const skipped = r.checks.filter((c) => c.status === "not-asked")
    .map((c) => CHECKS[c.id]);
  return [
    `${r.app} is ${
      r.ready ? "ready" : `blocked (${n} blocker${n === 1 ? "" : "s"})`
    } at commit ${r.commit}, checked ${r.checkedAt}.`,
    ...r.blockers.map((b) => `- ${b}`),
    ...(skipped.length ? [`Not asked for: ${skipped.join(", ")}.`] : []),
  ];
}
