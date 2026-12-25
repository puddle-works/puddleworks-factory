/**
 * Whether a reviewed app is ready to publish, and a summary that fits on one
 * screen for the builder to confirm against.
 *
 * The same files give the same answer every time. It reads the manifest, the
 * review report, the outcome spec's acceptance criteria and the reviewer's map
 * of each criterion to the tests that check it (`acceptance.json` beside the
 * outcome spec, in the request's folder), and the visibility check, whose required checks must pass whatever the
 * manifest's visibility (#145). Anything left undone is a blocker.
 *
 * @module
 */
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import {
  hideEmails,
  type PrivateReason,
  type Visibility,
} from "./visibility.ts";
import type { QualityEvidence, TestRun } from "./evidence.ts";
import { type ReviewRound, roundCheck } from "./rounds.ts";
import { FLAT_DIR } from "./requests.ts";

/**
 * Where the reviewer maps each acceptance criterion to its tests: beside the
 * request's outcome spec, in the folder `specDir` (lib/requests.ts).
 */
export const acceptancePath = (specDir: string = FLAT_DIR) =>
  `${specDir}/acceptance.json`;

/** One acceptance criterion and how it is checked. */
export interface CriterionCheck {
  id: string;
  /** The criterion, from the outcome spec. */
  text: string;
  /** Tests that check it, by name. */
  tests: string[];
  /** How it was checked by hand, when no test can. */
  manual: string;
  /** Who checked it by hand, as the acceptance map says. */
  checkedBy?: string;
  /** Its manual check can only run on the published version, and hasn't yet. */
  afterPublish?: boolean;
  ok: boolean;
}

/** The review report, counted. */
export interface ReviewSummary {
  file: string;
  reviewedAt: string;
  counts: { pass: number; na: number; issue: number; pending: number };
  issues: Array<{ id: string; note: string }>;
}

/** The answer, with what is left to do. */
export interface Readiness {
  /** No blockers. */
  ready: boolean;
  package: string | null;
  version: string | null;
  /** The manifest's `visibility:`. */
  visibility: Visibility | null;
  /** What the visibility check recommended. */
  recommendation: Visibility | null;
  /** What is decided for the package, when the visibility check has run. */
  decision?: Visibility;
  /** Why it stays private, or is pushed private first. */
  privateReason?: PrivateReason;
  review: ReviewSummary | null;
  /** The review round recorded for this content, or null when there is none. */
  round: ReviewRound | null;
  criteria: CriterionCheck[];
  /**
   * Criteria whose manual check runs on the published version (`"after":
   * "publish"` with no `passed` yet). Not blockers: the build result waits for
   * them instead.
   */
  afterPublish: string[];
  blockers: string[];
  /** The checks that don't apply to this build's repo, and so didn't run. */
  notApplicable?: string[];
  /** How the recipe went, or why there is none; null when no phrase was agreed. */
  recipe: string | null;
  /** How each agreed phrase went. Left out when no check could run. */
  examples?: Array<{ phrase: string; passed: boolean; detail?: string }>;
  /** The content hash the evidence is for, from the quality run. */
  contentHash: string | null;
  /** How the app's tests went in the run readiness made. */
  tests: { passed: number; failed: number } | null;
  /** One screen of plain text: what would be published, and whether it is ready. */
  summary: string;
}

/** What the check reads. */
export interface ReadinessFacts {
  /** Text files, with paths relative to the repo root. */
  files: Array<{ path: string; text: string }>;
  /**
   * The folder holding the outcome spec and acceptance map of the request
   * being built (lib/requests.ts `specDirOf`). Left out, it is `spec/`,
   * where an app built before requests had folders keeps them.
   */
  specDir?: string;
  /**
   * Why the request's folder can't be told (lib/requests.ts `specDirOf`).
   * It blocks, and no criteria are read.
   */
  specProblem?: string;
  /** The checks that don't apply to this build's repo, by name: none ran. */
  notApplicable?: string[];
  /** What stops the app definition going out with the package. */
  appDefinition?: string[];
  /** What is wrong with the app's builder profile, spec/factory.json (#232). */
  profile?: string[];
  /** True when the app has no profile and its draft wrote none (Y337). */
  noProfile?: boolean;
  /** The review report from the publish dry run, or null when it could not be read. */
  review: { path: string; text: string } | null;
  /**
   * The visibility checks on the files as they are now, or `outdated` when the
   * recorded check is for another checkout or by an older Factory, or null
   * when it has not run.
   */
  visibility:
    | {
      recommendation: Visibility;
      canBePublic: boolean;
      checks?: Array<{ id: string; role: string; ok: boolean }>;
      decision: Visibility;
      privateReason?: PrivateReason;
      /** What is wrong with the decision itself. */
      problems: string[];
      /**
       * For a public decision, the commit the check recorded and the one
       * checked out now: the yes is to one commit, so they must be the same.
       */
      commit?: { checked: string | null; now: string | null };
    }
    | "outdated"
    | null;
  /** What checking the recipe found, when it was checked. */
  recipe?: {
    line: string | null;
    blockers: string[];
    examples?: Array<{ phrase: string; passed: boolean; detail?: string }>;
  };
  /** `swamp extension quality` on the checkout as it is now. */
  quality: QualityEvidence | { error: string };
  /** The app's tests, run on the checkout as it is now. */
  tests: TestRun;
  /** Every review round the round method recorded for the app. */
  rounds: ReviewRound[];
  /**
   * After a publish, the published version's own round, when it holds again
   * for this content (publishedRound, ADR 0029).
   */
  publishedRound?: ReviewRound | null;
  pullRequest?: string;
  /** The reviewed commit pushed to the default branch, when there is no PR. */
  pushedCommit?: string;
  commit?: string;
  /**
   * The last readiness check's version and the criteria it listed to check
   * after publishing. Those still not passed on this version stay listed,
   * even when the map no longer marks them.
   */
  earlier?: { version: string | null; afterPublish: string[] };
}

/**
 * The dimensions of swamp's adversarial review. A report must give each a
 * verdict: one that leaves some out has not reviewed them.
 */
export const REVIEW_DIMENSIONS = [
  "credentials-secrets",
  "logging-quality",
  "error-handling",
  "testing-completeness",
  "idempotency-resilience",
  "api-contracts",
  "resource-management",
  "published-surface-hygiene",
  "schema-strictness",
  "lifetime-gc",
  "crud-completeness",
  "preflight-checks",
  "instance-names",
  "data-access",
  "version-upgrades",
];

const STRING = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`[^`$\\]*`/.source;
const TEST_CALL = new RegExp(
  `(?:\\bDeno\\.test|\\.step)(\\.ignore)?\\(\\s*(?:\\{\\s*name:\\s*)?(${STRING})`,
  "g",
);

/** The text with its comments blanked, strings left as they are. */
function withoutComments(text: string): string {
  return text.replace(
    new RegExp(`${STRING}|\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)`, "g"),
    (m) => /^["'`]/.test(m) ? m : m.replace(/[^\n]/g, " "),
  );
}

function unquote(literal: string): string {
  if (literal.startsWith('"')) return JSON.parse(literal);
  return literal.slice(1, -1).replace(/\\(.)/g, "$1");
}

/**
 * Where the call whose `(` is at `open` ends, and its text with strings and
 * everything deeper than its own arguments' brackets blanked, so
 * `{ ignore: true }` in a test's body is not read as the test's own option.
 */
function callExtent(code: string, open: number): { end: number; own: string } {
  const string = new RegExp(`^(?:${STRING})`);
  let depth = 0;
  let own = "";
  for (let i = open; i < code.length; i++) {
    const quoted = /["'`]/.test(code[i]) && string.exec(code.slice(i));
    if (quoted) {
      own += " ";
      i += quoted[0].length - 1;
      continue;
    }
    const c = code[i];
    if ("([{".includes(c)) depth++;
    if (depth <= 2) own += c;
    if (")]}".includes(c) && --depth === 0) return { end: i, own };
  }
  return { end: code.length, own };
}

/**
 * Names of the `Deno.test` and `t.step` calls in a test file that run, in
 * order: not those in comments, ignored with `.ignore(` or an `ignore: true`
 * option, or inside an ignored test.
 */
export function testNames(text: string): string[] {
  const code = withoutComments(text);
  const names: string[] = [];
  let skipUntil = -1;
  for (const m of code.matchAll(TEST_CALL)) {
    const at = m.index ?? 0;
    if (at < skipUntil) continue;
    const { end, own } = callExtent(code, at + m[0].indexOf("("));
    if (m[1] || /\bignore:\s*true\b/.test(own)) skipUntil = end;
    else names.push(unquote(m[2]));
  }
  return names;
}

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v)
    ? v as Record<string, unknown>
    : null;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/**
 * The criteria whose manual check runs after publishing and has not passed
 * yet: each one readiness `listed`, and each one the map marks `"after":
 * "publish"`. One passes only when every entry for it says `"passed": true`,
 * with a `check` and `by` saying what was checked and by whom and, when
 * `version` is given, `"version"` that version. A map that is missing
 * (`null`) or can't be read leaves every listed one pending. The build result
 * of a published version waits for them.
 */
export function afterPublishPending(
  acceptance: string | null,
  listed: readonly string[] = [],
  version?: string,
): string[] {
  const list = acceptance === null
    ? null
    : record(parseJson(acceptance))?.criteria;
  const entries = Array.isArray(list) ? list.map(record) : [];
  const ids = new Set(listed);
  for (const e of entries) {
    if (record(e?.manual)?.after === "publish") ids.add(str(e?.id));
  }
  const passed = (e: Record<string, unknown> | null) => {
    const by = record(e?.manual);
    return !!by && by.passed === true && !!str(by.check).trim() &&
      !!str(by.by).trim() && (version === undefined || by.version === version);
  };
  return [...ids].filter((id) => {
    const mine = entries.filter((e) => str(e?.id) === id);
    return mine.length === 0 || !mine.every(passed);
  });
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** The phrases an outcome spec's recipe agreed. */
function outcomePhrases(spec: Record<string, unknown>): string[] {
  const examples = record(spec.recipe)?.examples;
  return (Array.isArray(examples) ? examples : [])
    .map((e) => str(record(e)?.phrase).trim())
    .filter(Boolean);
}

/** What the app repo's outcome-spec copy shows in place of an email. */
const HIDDEN = "(email hidden)";

/**
 * The outcome spec with the highest specification.version in `specDir`, the
 * folder of one request's files.
 */
export function latestOutcome(
  files: ReadinessFacts["files"],
  specDir: string = FLAT_DIR,
) {
  let best:
    | {
      path: string;
      version: number;
      criteria: Array<[string, string]>;
      phrases: string[];
      hidden: string[];
    }
    | null = null;
  for (const f of files) {
    if (!f.path.startsWith(`${specDir}/`)) continue;
    const name = f.path.slice(specDir.length + 1);
    if (!/^outcome-spec\.[^/]*\.json$/.test(name)) continue;
    const spec = record(record(parseJson(f.text))?.specification);
    const version = Number(spec?.version);
    if (!spec || !Number.isFinite(version)) continue;
    if (best && best.version >= version) continue;
    const list = Array.isArray(spec.acceptanceCriteria)
      ? spec.acceptanceCriteria
      : [];
    best = {
      path: f.path,
      version,
      criteria: list.map((c) => [str(record(c)?.id), str(record(c)?.text)]),
      // The copy hides emails, so a phrase that held one is not the phrase
      // agreed; the app spec's own example must carry that.
      phrases: outcomePhrases(spec).filter((p) => !p.includes(HIDDEN)),
      hidden: outcomePhrases(spec).filter((p) => p.includes(HIDDEN)),
    };
  }
  return best;
}

function checkReview(
  review: ReadinessFacts["review"],
  pkg: string | null,
  version: string | null,
  hash: string | null,
  blockers: string[],
): ReviewSummary | null {
  if (review && hash && !review.path.endsWith(`-${hash}.json`)) {
    blockers.push(
      `The review report ${review.path} is not for the content as it is now ` +
        `(${hash.slice(0, 12)}): the code changed after the review, or it is ` +
        "the wrong file. Review again from the publish dry run's skeleton.",
    );
  }
  if (!review) {
    blockers.push(
      "The review report could not be read: write it from the publish dry run's skeleton.",
    );
    return null;
  }
  const report = record(parseJson(review.text));
  if (!report) {
    blockers.push(`The review report ${review.path} is not JSON.`);
    return null;
  }
  const extension = str(report.extension);
  const reviewed = str(report.version);
  if (extension !== pkg || reviewed !== version) {
    blockers.push(
      `The review report is for ${extension || "nothing"}@${
        reviewed || "?"
      }; the manifest is ${pkg ?? "unreadable"}@${version ?? "?"}.`,
    );
  }
  const reviewedAt = str(report.reviewedAt);
  if (Number.isNaN(Date.parse(reviewedAt))) {
    blockers.push("The review report's reviewedAt is not a date.");
  }
  const dimensions = Array.isArray(report.dimensions)
    ? report.dimensions.map((d) => record(d) ?? {})
    : [];
  if (dimensions.length === 0) {
    blockers.push("The review report has no dimensions.");
  } else {
    const ids = dimensions.map((d) => str(d.id));
    const given = new Set(ids);
    const twice = [...new Set(ids.filter((id, i) => ids.indexOf(id) !== i))];
    if (twice.length) {
      blockers.push(
        `The review report gives ${twice.join(", ")} more than one verdict.`,
      );
    }
    const missing = REVIEW_DIMENSIONS.filter((id) => !given.has(id));
    if (missing.length) {
      blockers.push(
        `The review report has no verdict for ${
          missing.join(", ")
        }: review those too, from the publish dry run's skeleton.`,
      );
    }
  }
  const counts = { pass: 0, na: 0, issue: 0, pending: 0 };
  const issues: ReviewSummary["issues"] = [];
  for (const d of dimensions) {
    const id = str(d.id) || "(no id)";
    const verdict = str(d.verdict);
    if (verdict === "pass" || verdict === "na") counts[verdict]++;
    else if (verdict === "issue") {
      counts.issue++;
      issues.push({ id, note: str(d.note) });
      blockers.push(
        `Review issue, ${id}: ${
          str(d.note) || "(no note)"
        }. Fix it and review again.`,
      );
    } else {
      counts.pending++;
      blockers.push(`Review dimension ${id} has no verdict.`);
    }
  }
  return { file: review.path, reviewedAt, counts, issues };
}

function checkCriteria(
  files: ReadinessFacts["files"],
  run: Map<string, boolean> | null,
  blockers: string[],
  version: string | null,
  specDir: string,
): { criteria: CriterionCheck[]; outcomePath: string | null } {
  const outcome = latestOutcome(files, specDir);
  if (!outcome) return { criteria: [], outcomePath: null };
  const mapPath = acceptancePath(specDir);

  // The names in the test files as written, and those the test run
  // reported: a test whose name is built in a loop has only the second.
  const known = new Set([
    ...files.filter((f) => f.path.endsWith("_test.ts")).flatMap((f) =>
      testNames(f.text)
    ),
    ...(run?.keys() ?? []),
  ]);
  const raw = files.find((f) => f.path === mapPath);
  const list = raw ? record(parseJson(raw.text))?.criteria : undefined;
  const mapped = new Map<string, Record<string, unknown>>();
  if (!raw) {
    blockers.push(
      `There is no ${mapPath}: the reviewer maps each acceptance criterion to its tests there.`,
    );
  } else if (!Array.isArray(list)) {
    blockers.push(
      `${mapPath} must be {"criteria": [{"id", "tests", "manual"}]}.`,
    );
  } else {
    for (const entry of list) {
      const e = record(entry) ?? {};
      if (mapped.has(str(e.id))) {
        blockers.push(
          `${mapPath} maps ${str(e.id) || "(no id)"} more than once.`,
        );
      }
      mapped.set(str(e.id), e);
    }
  }

  const ids = new Set(outcome.criteria.map(([id]) => id));
  for (const id of mapped.keys()) {
    if (!ids.has(id)) {
      blockers.push(
        `${mapPath} maps ${
          id || "(no id)"
        }, which is not an acceptance criterion in ${outcome.path}.`,
      );
    }
  }

  const criteria = outcome.criteria.map(([id, text]) => {
    const e = mapped.get(id);
    const tests = Array.isArray(e?.tests) ? e.tests.map(str) : [];
    const by = record(e?.manual);
    const manual = (by ? str(by.check) : str(e?.manual)).trim();
    const checkedBy = by ? str(by.by).trim() : "";
    const after = by?.after;
    // A check after publishing waits until it has passed on this version: a
    // pass on an earlier one is for that one. A failure still blocks.
    const later = !!by && after === "publish" && by.passed !== false &&
      !(by.passed === true && by.version === version);
    let ok = !later;
    if (by && after !== undefined && after !== "publish") {
      blockers.push(
        `${id}'s manual check can only be after "publish", not ${
          JSON.stringify(after)
        }.`,
      );
      ok = false;
    }
    if (manual && !by) {
      blockers.push(
        `${id}'s manual check doesn't say who did it or how it went: write ` +
          `"manual": {"check": "what was run and seen", "by": "who", "passed": true}.`,
      );
      ok = false;
    } else if (by && (!manual || !checkedBy)) {
      blockers.push(`${id}'s manual check needs both check and by.`);
      ok = false;
    } else if (by && by.passed !== true && !later) {
      blockers.push(`${id}'s manual check did not pass.`);
      ok = false;
    }
    if (raw && Array.isArray(list) && !e) {
      blockers.push(`${id} is not in ${mapPath}.`);
      ok = false;
    } else if (!e) ok = false;
    else if (tests.length === 0 && !manual) {
      blockers.push(`${id} has no test and no manual check.`);
      ok = false;
    }
    for (const t of tests) {
      if (!known.has(t)) {
        blockers.push(
          `${id} names a test that is not in any *_test.ts: ${
            JSON.stringify(t)
          }`,
        );
        ok = false;
      } else if (run && run.get(t) !== true) {
        blockers.push(
          `${id}'s test ${JSON.stringify(t)} ${
            run.has(t) ? "failed" : "did not run"
          } when readiness ran the tests.`,
        );
        ok = false;
      } else if (!run) ok = false;
    }
    return {
      id,
      text,
      tests,
      manual,
      ...(checkedBy ? { checkedBy } : {}),
      ...(later ? { afterPublish: true } : {}),
      ok,
    };
  });
  return { criteria, outcomePath: outcome.path };
}

const clip = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 3)}...` : s;

/** The checks a person must look at before they say yes, by id. */
function toSee(facts: ReadinessFacts): string[] {
  const checks = facts.visibility === null || facts.visibility === "outdated"
    ? []
    : facts.visibility.checks ?? [];
  const ids = checks.filter((c) => c.role === "signal" && !c.ok)
    .map((c) => c.id);
  return ids.length
    ? [
      `To look at before a yes: ${
        ids.join(", ")
      } (the visibility check says where)`,
    ]
    : [];
}

function summarise(
  r: Omit<Readiness, "summary">,
  facts: ReadinessFacts,
  outcomePath: string | null,
): string {
  const lines: string[] = [];
  const publicNext = r.decision === "public" && r.visibility === "private";
  const why = r.privateReason;
  const decided = !r.decision
    ? " (not checked)"
    : r.visibility === "public"
    ? ", as decided"
    : publicNext
    ? " when pushed, then public on the same yes"
    : "";
  const more = [
    ...(r.visibility === "private" && why
      ? [
        clip(`  Why private: ${why.reason}`, 200),
        clip(`  How long: ${why.until}; public when: ${why.publicWhen}`, 200),
      ]
      : []),
    ...toSee(facts),
  ];
  lines.push(
    clip(`${r.package ?? "(no package)"} ${r.version ?? "?"}`, 100),
    `Visibility: ${r.visibility ?? "?"}${decided}`,
    ...more,
    `Ready to publish: ${
      r.ready
        ? "yes"
        : `no, ${r.blockers.length} blocker${
          r.blockers.length === 1 ? "" : "s"
        }`
    }`,
  );
  if (facts.pullRequest) lines.push(clip(`PR: ${facts.pullRequest}`, 100));
  // Whole, so the commit the person approves is on the screen.
  if (facts.pushedCommit) lines.push(`Pushed commit: ${facts.pushedCommit}`);
  if (facts.commit) lines.push(`Commit: ${facts.commit.slice(0, 12)}`);
  lines.push(
    `Content: ${
      r.contentHash ? r.contentHash.slice(0, 12) : "not scored"
    }; tests: ${
      r.tests ? `${r.tests.passed} passed, ${r.tests.failed} failed` : "not run"
    }`,
  );
  if (facts.tests.note) lines.push(clip(`Tests: ${facts.tests.note}`, 200));
  const round = roundCheck(
    facts.rounds,
    r.version,
    r.contentHash,
    facts.publishedRound,
  ).line;
  if (r.review) {
    const c = r.review.counts;
    lines.push(
      clip(
        `Review: ${c.pass} pass, ${c.na} n/a, ${c.issue} issue, ${c.pending} pending (${
          r.review.reviewedAt || "no date"
        }); ${round}`,
        160,
      ),
    );
  } else lines.push(`Review: no report; ${round}`);

  if (!outcomePath) {
    lines.push(
      "Acceptance criteria: no outcome spec, so acceptance rests on the app's tests passing",
    );
  } else {
    const ok = r.criteria.filter((c) => c.ok).length;
    const later = r.criteria.filter((c) => c.afterPublish).length;
    lines.push(
      `${ok} of ${r.criteria.length} acceptance criteria checked${
        later ? `, ${later} to check after publishing` : ""
      } (${outcomePath})`,
    );
    // Still one screen: what the decision adds takes the place of criteria.
    const shown = r.criteria.slice(
      0,
      7 - more.length - (r.notApplicable ? 1 : 0),
    );
    for (const c of shown) {
      const how = [
        c.tests.length
          ? `${c.tests.length} test${c.tests.length === 1 ? "" : "s"}`
          : "",
        c.manual
          ? `by hand${c.checkedBy ? ` (${c.checkedBy})` : ""}: ${c.manual}`
          : "",
      ].filter(Boolean).join("; ") || "not checked";
      lines.push(
        clip(
          `  ${c.ok ? "ok" : c.afterPublish ? "later" : "--"} ${c.id} ${
            clip(c.text, 50)
          }: ${how}`,
          100,
        ),
      );
    }
    if (r.criteria.length > shown.length) {
      lines.push(`  ... and ${r.criteria.length - shown.length} more`);
    }
  }

  if (r.afterPublish.length) {
    lines.push(
      clip(
        `After publishing: ${
          r.afterPublish.join(", ")
        }, checked by hand before the build result is written`,
        160,
      ),
    );
  }
  if (r.recipe) lines.push(clip(`Recipe: ${r.recipe}`, 400));
  if (facts.noProfile) {
    lines.push(
      "Builder profile: none, since this app's draft didn't write one; " +
        "extend or profile writes a starter",
    );
  }
  if (r.notApplicable) {
    lines.push(
      `Not applicable, since Factory didn't build this repo: ${
        r.notApplicable.join(", ")
      }`,
    );
  }

  if (r.blockers.length) {
    lines.push("Blockers:");
    const shown = r.blockers.slice(0, 6);
    for (const b of shown) lines.push(clip(`  - ${b}`, 100));
    if (r.blockers.length > shown.length) {
      lines.push(`  ... and ${r.blockers.length - shown.length} more`);
    }
  }
  return lines.join("\n");
}

/**
 * What the generated skeleton leaves in an app's own model files for the
 * builder to replace (#219): the sentence calling `run` a stub, its
 * TODO(draft) and the untyped result items. Tests may name them.
 */
export function skeletonLeftovers(files: ReadinessFacts["files"]): string[] {
  const leftovers: Array<[RegExp, string]> = [
    [
      /`run`\s+(?:\*\s+)?is\s+(?:\*\s+)?a\s+(?:\*\s+)?stub/,
      "still says `run` is a stub: take that sentence out of its module comment",
    ],
    [/TODO\(draft\)/, "still has TODO(draft): implement it, then remove it"],
    [
      /items:\s*z\.array\(z\.unknown\(\)\)/,
      "still has items: z.array(z.unknown()): give the items the type of the spec's output",
    ],
  ];
  return files
    .filter((f) => /^extensions\/models\/[^/]+\.ts$/.test(f.path))
    .filter((f) => !f.path.endsWith("_test.ts"))
    .flatMap((f) =>
      leftovers.filter(([re]) => re.test(f.text)).map(([, what]) =>
        `${f.path} ${what}.`
      )
    );
}

/** Say whether the reviewed app is ready to publish, and summarise it. */
export function assessReadiness(facts: ReadinessFacts): Readiness {
  const blockers: string[] = [];
  let manifest: Record<string, unknown> | null = null;
  try {
    const raw = facts.files.find((f) => f.path === "manifest.yaml");
    manifest = raw ? record(parseYaml(raw.text)) : null;
  } catch {
    manifest = null;
  }
  const pkg = str(manifest?.name) || null;
  const version = str(manifest?.version) || null;
  if (!pkg || !version) {
    blockers.push(
      "There is no readable manifest.yaml with a name and version.",
    );
  }
  // The registry publishes a manifest with no `visibility:` line as public.
  const visibility: Visibility | null = manifest
    ? (manifest.visibility === "private" ? "private" : "public")
    : null;

  const quality = "error" in facts.quality ? null : facts.quality;
  if (!quality) {
    blockers.push(
      `The quality check could not run, so nothing can be tied to the content: ${
        (facts.quality as { error: string }).error
      }.`,
    );
  } else {
    for (const g of quality.gateFailures) {
      blockers.push(`Quality gate: ${g}`);
    }
    if (
      quality.missing.length ||
      !(quality.earnedPoints >= quality.maxClientEarnablePoints)
    ) {
      blockers.push(
        `Quality: ${quality.earnedPoints}/${quality.maxClientEarnablePoints} ` +
          `client points; earn ${
            quality.missing.join(", ") || "the missing factors"
          }.`,
      );
    }
  }
  const hash = quality?.contentHash ?? null;

  const run = facts.tests.tests
    ? new Map(facts.tests.tests.map((t) => [t.name, t.passed]))
    : null;
  if (!facts.tests.tests) {
    blockers.push(
      `The app's tests could not be run: ${facts.tests.error ?? "no report"}.`,
    );
  } else {
    const failed = facts.tests.tests.filter((t) => !t.passed);
    if (failed.length) {
      blockers.push(
        `${failed.length} test${failed.length === 1 ? "" : "s"} failed: ${
          failed.slice(0, 3).map((t) => JSON.stringify(t.name)).join(", ")
        }${failed.length > 3 ? ", ..." : ""}.`,
      );
    }
  }

  const review = checkReview(facts.review, pkg, version, hash, blockers);
  // Every review is a round the round method counted, so none goes past the
  // limit unseen, and nothing that ships changes after the last one.
  const rounds = roundCheck(facts.rounds, version, hash, facts.publishedRound);
  if (rounds.blocker) blockers.push(rounds.blocker);
  const specDir = facts.specDir ?? FLAT_DIR;
  if (facts.specProblem) blockers.push(facts.specProblem);
  const { criteria, outcomePath } = facts.specProblem
    ? { criteria: [], outcomePath: null }
    : checkCriteria(facts.files, run, blockers, version, specDir);

  const given = manifest?.visibility;
  const checked = facts.visibility === "outdated" ? null : facts.visibility;
  if (facts.visibility === "outdated") {
    blockers.push(
      "The visibility check is for another checkout, or by an older Factory: " +
        "run @puddleworks/puddleworks-factory-visibility again.",
    );
  } else if (!checked) {
    blockers.push(
      "The visibility check has not run: run @puddleworks/puddleworks-factory-visibility.",
    );
  } else if (!checked.canBePublic) {
    // Every app is checked as if public, since a private repo can be made
    // public later (#145). Only the check ids: their details name domains.
    const failed = (checked.checks ?? [])
      .filter((c) => c.role === "required" && !c.ok).map((c) => c.id);
    const which = failed.length ? ` (${failed.join(", ")})` : "";
    blockers.push(
      given === undefined
        ? `The manifest has no visibility: line, so it publishes public, but the visibility check's required checks failed${which}.`
        : given === null || given === ""
        ? `The manifest has an empty visibility:, so it publishes public, but the visibility check's required checks failed${which}.`
        : given === "public"
        ? `The manifest says public, but the visibility check's required checks failed${which}.`
        : given === "private"
        ? `The visibility check's required checks failed${which}. A private app must pass them too, since its repo can be made public later.`
        : `The visibility check's required checks failed${which}, so it can't be public.`,
    );
  }
  blockers.push(...(checked?.problems ?? []));
  if (
    checked?.decision === "public" && checked.commit &&
    checked.commit.checked !== checked.commit.now
  ) {
    blockers.push(
      `The visibility check was of ${
        checked.commit.checked?.slice(0, 12) ?? "no commit"
      }, and ${
        checked.commit.now?.slice(0, 12) ?? "no commit"
      } is checked out now: run it again, since the yes is to one commit.`,
    );
  }
  if (
    given !== undefined && given !== null && given !== "" &&
    given !== "public" && given !== "private"
  ) {
    blockers.push(
      `The manifest's visibility: is ${
        JSON.stringify(given)
      }, not "private" or "public": set one of them.`,
    );
  }

  blockers.push(...(facts.recipe?.blockers ?? []));
  blockers.push(...(facts.appDefinition ?? []));
  blockers.push(...(facts.profile ?? []));
  blockers.push(...skeletonLeftovers(facts.files));

  const result = {
    ready: blockers.length === 0,
    package: pkg,
    version,
    visibility,
    recommendation: checked?.recommendation ?? null,
    ...(checked ? { decision: checked.decision } : {}),
    ...(checked?.privateReason ? { privateReason: checked.privateReason } : {}),
    review,
    round: rounds.round ?? null,
    criteria,
    afterPublish: [
      ...new Set([
        ...criteria.filter((c) => c.afterPublish).map((c) => c.id),
        ...(version && facts.earlier?.version === version
          ? afterPublishPending(
            facts.files.find((f) => f.path === acceptancePath(specDir))?.text ??
              null,
            facts.earlier.afterPublish,
            version,
          ).filter((id) => facts.earlier!.afterPublish.includes(id))
          : []),
      ]),
    ],
    blockers,
    ...(facts.notApplicable ? { notApplicable: facts.notApplicable } : {}),
    recipe: facts.recipe?.line ?? null,
    ...(facts.recipe?.examples ? { examples: facts.recipe.examples } : {}),
    contentHash: hash,
    tests: facts.tests.tests
      ? {
        passed: facts.tests.tests.filter((t) => t.passed).length,
        failed: facts.tests.tests.filter((t) => !t.passed).length,
      }
      : null,
  };
  // The record is kept and its summary is pasted into the PR body, so nobody
  // is named by address. The agreed phrases in `examples` stay as agreed: the
  // build result reports each exactly.
  return {
    ...result,
    review: review && {
      ...review,
      issues: review.issues.map((i) => ({ ...i, note: hideEmails(i.note) })),
    },
    criteria: criteria.map((c) => ({
      ...c,
      text: hideEmails(c.text),
      tests: c.tests.map(hideEmails),
      manual: hideEmails(c.manual),
      ...(c.checkedBy ? { checkedBy: hideEmails(c.checkedBy) } : {}),
    })),
    blockers: blockers.map(hideEmails),
    summary: hideEmails(summarise(result, facts, outcomePath)),
  };
}
