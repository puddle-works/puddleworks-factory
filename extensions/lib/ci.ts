/**
 * An app's `.github/workflows/ci.yml`, read as GitHub reads it.
 *
 * @module
 */
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";

const record = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown>
    : null;

/** The workflow an app's publish job calls, at any ref. */
const PUBLISH =
  /^puddle-works\/puddle-tooling\/\.github\/workflows\/publish\.yml@/;

/**
 * The value a job in ci.yml gives one input (`with:`) of the workflow it
 * calls, such as the publish job's `tests` or `accepted-warnings`: the first
 * job calling puddle-tooling's publish.yml that gives it a string, or, when
 * no job calls it, the first job that does. Empty when none does, the value
 * is not a string (a list, say), or ci.yml is missing or not YAML.
 */
export function ciInput(ciYml: string | null, input: string): string {
  let jobs: Record<string, unknown> | null;
  try {
    jobs = record(record(parseYaml(ciYml ?? ""))?.jobs);
  } catch {
    return "";
  }
  const all = Object.values(jobs ?? {}).map(record);
  const publish = all.filter((job) =>
    typeof job?.uses === "string" && PUBLISH.test(job.uses)
  );
  for (const job of publish.length ? publish : all) {
    const value = record(job?.with)?.[input];
    if (typeof value === "string") return value;
  }
  return "";
}

/**
 * A ci.yml with each `visibility:` input it gives a job set to `visibility`,
 * and everything else, comments too, as it was.
 */
export const withCiVisibility = (
  text: string,
  visibility: "public" | "private",
): string =>
  text.replace(
    /^([ \t]+visibility:[ \t]*)(["']?)(?:public|private)\2(?=[ \t]*(?:#|\r?$))/gm,
    `$1$2${visibility}$2`,
  );

/**
 * A command with the space, tab and newline around it removed: only what sh
 * splits words on. A no-break space or a byte-order mark stays, as sh keeps
 * it as part of a word (#147).
 */
const shellTrim = (s: string): string => s.replace(/^[ \t\n]+|[ \t\n]+$/g, "");

/** The command that tests the package, and where in ci.yml it came from. */
export interface TestsCommand {
  /** The command, or empty when ci.yml gives none readiness can use. */
  command: string;
  /** The publish job's `tests` input, a `run:` step, or neither. */
  from: "input" | "step" | null;
  /**
   * With no command: each step that runs `deno test` on `extensions/models`
   * but not as readiness runs it, and why.
   */
  passedOver: string[];
}

/** An `if:` GitHub never runs: false, as YAML or as an expression. */
const never = (v: unknown): boolean =>
  v === false ||
  (typeof v === "string" && /^\s*(?:\$\{\{\s*false\s*\}\}|false)\s*$/.test(v));

/** Whether a job's `runs-on` names a Windows runner, whose default is pwsh. */
const windows = (runsOn: unknown): boolean =>
  (Array.isArray(runsOn) ? runsOn : [runsOn]).some((r) =>
    typeof r === "string" && /windows/i.test(r)
  );

/**
 * Why CI doesn't run `step` as readiness runs the tests, from the repo root in
 * a POSIX shell, or null when it does: a working-directory of its own, its
 * job's or the workflow's `defaults.run`, an `if:` that never holds (the step's
 * or the job's), or a shell other than bash or sh.
 */
function notAsReadiness(
  step: Record<string, unknown>,
  job: Record<string, unknown> | null,
  workflow: Record<string, unknown> | null,
): string | null {
  const jobRun = record(record(job?.defaults)?.run);
  const topRun = record(record(workflow?.defaults)?.run);
  if ("working-directory" in step) return "has a working-directory of its own";
  if (jobRun && "working-directory" in jobRun) {
    return "runs in its job's defaults.run.working-directory";
  }
  if (topRun && "working-directory" in topRun) {
    return "runs in the workflow's defaults.run.working-directory";
  }
  if (never(step.if) || never(job?.if)) return "never runs (if: false)";
  const shell = step.shell ?? jobRun?.shell ?? topRun?.shell ??
    (windows(job?.["runs-on"]) ? "pwsh" : "bash");
  if (typeof shell !== "string" || !/^(?:bash|sh)(?:\s|$)/.test(shell)) {
    return `runs in ${String(shell)}, not bash or sh`;
  }
  return null;
}

/**
 * The command that tests the package: the `tests` input above or, in a repo
 * whose ci.yml gives none, the first `run:` step that runs `deno test` on
 * `extensions/models` as readiness runs it: from the repo's root, in bash or
 * sh, and not under an `if:` that is false (see `notAsReadiness`). Other
 * conditions are taken as holding. A step that fails those is passed over,
 * and listed when no step is left.
 */
export function testsCommand(ciYml: string | null): TestsCommand {
  const input = shellTrim(ciInput(ciYml, "tests"));
  if (input) return { command: input, from: "input", passedOver: [] };
  let workflow: Record<string, unknown> | null;
  try {
    workflow = record(parseYaml(ciYml ?? ""));
  } catch {
    return { command: "", from: null, passedOver: [] };
  }
  const passedOver: string[] = [];
  for (const [name, raw] of Object.entries(record(workflow?.jobs) ?? {})) {
    const job = record(raw);
    const steps = Array.isArray(job?.steps) ? job.steps.map(record) : [];
    for (const [i, step] of steps.entries()) {
      if (
        typeof step?.run !== "string" ||
        !/\bdeno test\b.*\bextensions\/models\b/.test(step.run)
      ) continue;
      const why = notAsReadiness(step, job, workflow);
      if (!why) {
        return { command: shellTrim(step.run), from: "step", passedOver: [] };
      }
      passedOver.push(`job ${name}'s step ${i + 1} ${why}`);
    }
  }
  return { command: "", from: null, passedOver };
}
