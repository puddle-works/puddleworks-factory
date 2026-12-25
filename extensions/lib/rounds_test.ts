/**
 * Tests for the review-round rules: what must be fixed before a round, the
 * limit of eight per build, and a change that only bumps the version.
 *
 * Run with:
 *   $(swamp doctor extensions --json | jq -r .denoPath) test -A extensions/lib/rounds_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  acceptedWarnings,
  buildRounds,
  completeReportVersion,
  decideRound,
  onlyBumped,
  publishedRound,
  readDryRun,
  reportFile,
  type ReviewRound,
  roundCheck,
} from "./rounds.ts";
import { REVIEW_DIMENSIONS } from "./readiness.ts";

const H1 = "a1".repeat(32);
const H2 = "b2".repeat(32);
const H3 = "c3".repeat(32);
const H4 = "d4".repeat(32);

const dry = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    contentHash: H1,
    registryChecks: [{ name: "authentication", status: "passed" }],
    warnings: {
      review: [{
        ruleId: "adversarial-review-report",
        severity: "medium",
        skeleton: { extension: "@x/app", dimensions: [] },
      }],
      versionDrift: [{ check: "version-drift", output: "behind" }],
    },
    ...over,
  });

Deno.test("rounds: a dry run with only the review's warning lets a round start", () => {
  const r = readDryRun(dry());
  assertEquals(r.blockers, []);
  assertEquals(r.contentHash, H1);
  assertEquals(r.skeleton, { extension: "@x/app", dimensions: [] });
});

Deno.test("rounds: every other dry-run warning is fixed before round 1, unless the app accepts it", () => {
  const warnings = {
    review: [{ ruleId: "adversarial-review-report" }],
    safety: [{ ruleId: "deno-command", message: "Line 4 uses Deno.Command()" }],
    quality: [{ check: "version-bump-upgrade", output: "no upgrades array" }],
  };
  const r = readDryRun(dry({ warnings }));
  assertEquals(r.blockers, [
    "[deno-command] Line 4 uses Deno.Command()",
    "[version-bump-upgrade] no upgrades array",
  ]);
  assertEquals(
    readDryRun(dry({ warnings }), ["deno-command"]).blockers,
    ["[version-bump-upgrade] no upgrades array"],
  );
  // A dimension marked issue is the review's own finding, not the dry run's.
  assertEquals(
    readDryRun(dry({
      warnings: { review: [{ ruleId: "adversarial-review-dimension-issue" }] },
    })).blockers,
    [],
  );
});

Deno.test("rounds: a version that is already published is changed before round 1", () => {
  const r = readDryRun(dry({
    registryChecks: [{
      name: "version-exists",
      status: "failed",
      message: "Version 1.0 already exists for @x/app.",
    }, { name: "collective-membership", status: "failed", message: "no" }],
  }));
  assertEquals(r.blockers.length, 2);
  assertStringIncludes(r.blockers[0], "already exists");
  assertStringIncludes(r.blockers[0], "swamp extension version");
  assertStringIncludes(r.blockers[1], "collective-membership");
});

Deno.test("rounds: a dry run that isn't JSON or has no hash blocks", () => {
  assertEquals(readDryRun("Version exists").contentHash, null);
  assertEquals(readDryRun("Version exists").blockers.length, 1);
  assertStringIncludes(
    readDryRun(dry({ contentHash: "abc" })).blockers.join(),
    "no content hash",
  );
});

/** An app's ci.yml, with these lines among the publish job's inputs. */
const ciWith = (lines: string) =>
  `jobs:
  publish:
    with:
      visibility: private
${lines}
      dry-run: true
`;

Deno.test("rounds: accepted warnings come from ci.yml as publish.sh gets them", () => {
  assertEquals(
    acceptedWarnings(
      ciWith("      accepted-warnings: deno-command env-read # why"),
    ),
    ["deno-command", "env-read"],
  );
  assertEquals(
    acceptedWarnings(ciWith('      accepted-warnings: "deno-command"')),
    ["deno-command"],
  );
  assertEquals(
    acceptedWarnings(
      ciWith(
        "      accepted-warnings: >-\n        deno-command\n        env-read",
      ),
    ),
    ["deno-command", "env-read"],
  );
  // An empty value accepts nothing: the next line is another input.
  assertEquals(acceptedWarnings(ciWith("      accepted-warnings:")), []);
  assertEquals(acceptedWarnings(ciWith("      tests: deno test")), []);
  assertEquals(acceptedWarnings(null), []);
});

Deno.test("rounds: the report path is push's, sanitised the same way", () => {
  assertEquals(
    reportFile("@puddleworks/my-app", H1),
    `swamp-extension-review/_puddleworks_my-app-${H1}.json`,
  );
});

const round = (
  n: number,
  hash: string,
  over: Partial<ReviewRound> = {},
): ReviewRound => ({
  version: "1.0",
  kind: "review",
  round: n,
  contentHash: hash,
  commit: `commit-${n}-${hash.slice(0, 4)}`,
  file: reportFile("@x/app", hash),
  base: null,
  changed: [],
  granted: false,
  carriedFrom: null,
  startedAt: "2026-11-11T12:00:00.000Z",
  ...over,
});

const decide = (
  rounds: ReviewRound[],
  contentHash: string,
  over: { version?: string; published?: string | null; grant?: boolean } = {},
) =>
  decideRound({
    rounds,
    version: over.version ?? "1.0",
    contentHash,
    published: over.published ?? null,
    grant: over.grant ?? false,
  });

/** A distinct content hash for round n. */
const hashOf = (n: number) => n.toString(16).padStart(2, "0").repeat(32);

/** Rounds 1 to n of one build, each of its own content. */
const roundsTo = (n: number) =>
  Array.from({ length: n }, (_, i) => round(i + 1, hashOf(i + 1)));

// puddleworks-factory#181: Claude runs up to eight rounds without asking.
Deno.test("rounds: round 8 is the last without a yes, and each builds on the one before", () => {
  assertEquals(decide([], H1), {
    kind: "start",
    round: 1,
    base: null,
    granted: false,
  });
  for (let n = 2; n <= 8; n++) {
    const before = roundsTo(n - 1);
    assertEquals(decide(before, hashOf(n)), {
      kind: "start",
      round: n,
      base: before.at(-1)!,
      granted: false,
    }, `round ${n}`);
  }
  const ninth = decide(roundsTo(8), hashOf(9));
  assertEquals(ninth.kind, "blocked");
  if (ninth.kind === "blocked") {
    assertStringIncludes(ninth.message, "Round 9");
    assertStringIncludes(ninth.message, "limit of 8");
    assertStringIncludes(ninth.message, "grant=true");
  }
});

Deno.test("rounds: a yes covers one round past the limit, not the next", () => {
  const eight = roundsTo(8);
  const ninth = decide(eight, hashOf(9), { grant: true });
  assertEquals(ninth.kind === "start" && [ninth.round, ninth.granted], [
    9,
    true,
  ]);
  const nine = [...eight, round(9, hashOf(9), { granted: true })];
  assertEquals(decide(nine, hashOf(10)).kind, "blocked");
});

Deno.test("rounds: the same content again is that round, and costs none", () => {
  const two = [round(1, H1), round(2, H2)];
  assertEquals(decide(two, H2), { kind: "same", round: two[1] });
  assertEquals(decide(two, H1), { kind: "same", round: two[0] });
});

Deno.test("rounds: a new version mid-build keeps counting; a publish ends the build", () => {
  const eight = roundsTo(8);
  // The version was taken, so the build moved to 1.1: still this build.
  assertEquals(decide(eight, H3, { version: "1.1" }).kind, "blocked");
  // Same content under a new version is a new hash, but not a free round.
  assertEquals(
    decide(eight, hashOf(8), { version: "1.1" }).kind,
    "blocked",
  );
  // 1.0 was published, so 1.1 is a new build with rounds of its own.
  const next = decide(eight, H3, { version: "1.1", published: "1.0" });
  assertEquals(next.kind === "start" && next.round, 1);
  assertEquals(buildRounds(eight, "1.0"), []);
  assertEquals(buildRounds(eight, "0.9"), eight);
  // A publish at a version no round reviewed ends the build where it was
  // recorded (#180), and only where no round has that version.
  assertEquals(buildRounds(eight, "1.5", 8), []);
  assertEquals(buildRounds(eight, "1.5", 6), eight.slice(6));
  assertEquals(buildRounds(eight, "1.0", 3), []);
});

Deno.test("rounds: before round 8 a change needs another round; after it, what ships is frozen", () => {
  const two = [round(1, H1), round(2, H2)];
  const open = roundCheck(two, "1.0", H3);
  assertStringIncludes(open.blocker!, "No review round is recorded");
  assertEquals(roundCheck(two, "1.0", H2), {
    line: "round 2 of 8",
    round: two[1],
  });
  const eight = roundsTo(8);
  const frozen = roundCheck(eight, "1.0", H3);
  assertStringIncludes(frozen.blocker!, "after round 8, which froze it");
  assertStringIncludes(
    frozen.blocker!,
    `\`git diff ${eight[7].commit.slice(0, 12)}\``,
  );
  assertEquals(
    roundCheck(
      [round(0, H1, {
        kind: "carried",
        carriedFrom: { version: "0.9", contentHash: H4 },
      })],
      "1.0",
      H1,
    ).line,
    "carried from 0.9, since only the version changed",
  );
});

// puddleworks-factory#225 part 2 (ADR 0029): after a publish, its own round
// holds again for the same content, when what ships names the spec version
// on record (Y335).
Deno.test("rounds: after a publish, its round holds again only for its content and the spec version its tags name", () => {
  const rs = [round(1, H1), round(2, H2)];
  const at = (over: Partial<Parameters<typeof publishedRound>[0]> = {}) =>
    publishedRound({
      rounds: rs,
      published: "1.0",
      version: "1.0",
      contentHash: H2,
      tagVersions: [2],
      recorded: 2,
      ...over,
    });
  assertEquals(at().round, rs[1]);
  // No shipped tag names a version: nothing that ships says otherwise.
  assertEquals(at({ tagVersions: [] }).round, rs[1]);
  assertEquals(at({ published: null }).round, null);
  assertEquals(at({ version: "1.1" }).round, null);
  assertEquals(at({ contentHash: H3 }).round, null);
  assertEquals(at({ tagVersions: [2, 1] }), { round: null, tagVersions: [1] });
  assertEquals(at({ recorded: null }), { round: null, tagVersions: [2] });
  // readiness counts it, and says so; any other content still needs a round.
  assertEquals(
    roundCheck([], "1.0", H2, rs[1]).line,
    "the review of 1.0 as published, since only spec/ changed",
  );
  assertStringIncludes(
    roundCheck([], "1.0", H3, rs[1]).blocker!,
    "No review round is recorded",
  );
  // round needs to know being published is a blocker of its own.
  assertEquals(readDryRun(dry()).versionExists, false);
  assertEquals(
    readDryRun(dry({
      registryChecks: [{
        name: "version-exists",
        status: "failed",
        message: "Version 1.0 already exists.",
      }],
    })).versionExists,
    true,
  );
});

Deno.test("rounds: a report is complete only with pass or na on every dimension", () => {
  const report = (verdict: (id: string) => string, over = {}) =>
    JSON.stringify({
      extension: "@x/app",
      version: "1.0",
      dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: verdict(id) })),
      ...over,
    });
  const ok = (id: string) => id === "lifetime-gc" ? "na" : "pass";
  assertEquals(
    completeReportVersion(report(ok), "@x/app", REVIEW_DIMENSIONS),
    "1.0",
  );
  for (
    const bad of [
      report((id) => id === "lifetime-gc" ? "issue" : "pass"),
      report((id) => id === "lifetime-gc" ? "pending" : "pass"),
      report(ok, { extension: "@x/other" }),
      JSON.stringify({ extension: "@x/app", version: "1.0", dimensions: [] }),
      "not json",
    ]
  ) assertEquals(completeReportVersion(bad, "@x/app", REVIEW_DIMENSIONS), null);
});

const MODEL = (version: string, upgrades: string) =>
  `export const model = {
  type: "@x/app",
  version: "${version}",
  upgrades: [
    {
      toVersion: "1.0",
      description: "First.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },${upgrades}
  ],
  methods: {},
};
`;

const NOOP = `
    {
      toVersion: "1.1",
      description: "No change to " +
        "the data.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },`;

Deno.test("rounds: the manifest's version line alone is a bump", () => {
  const before = 'name: "@x/app"\nversion: "1.0"\nmodels:\n  - app.ts\n';
  const after = before.replace('"1.0"', '"1.1"');
  assertEquals(onlyBumped(before, after, "1.0", "1.1"), true);
  assertEquals(
    onlyBumped(before, after.replace("app.ts", "other.ts"), "1.0", "1.1"),
    false,
  );
  assertEquals(onlyBumped(before, before, "1.0", "1.0"), false);
  // Bumped to a version other than the one the manifest now names.
  assertEquals(onlyBumped(before, after, "1.0", "1.2"), false);
});

Deno.test("rounds: a behavior's version and one no-op upgrade to it are a bump", () => {
  const before = MODEL("1.0", "");
  assertEquals(onlyBumped(before, MODEL("1.1", NOOP), "1.0", "1.1"), true);
  const noDescription = NOOP.replace(
    /\n\s*description:[^]*?data\.",/,
    "",
  );
  assertEquals(
    onlyBumped(before, MODEL("1.1", noDescription), "1.0", "1.1"),
    true,
  );
});

Deno.test("rounds: an upgrade that changes data, two of them, or any other change is not a bump", () => {
  const before = MODEL("1.0", "");
  const migrates = NOOP.replace(
    "(old: Record<string, unknown>) => old",
    "(old: Record<string, unknown>) => ({ ...old, x: 1 })",
  );
  assertEquals(onlyBumped(before, MODEL("1.1", migrates), "1.0", "1.1"), false);
  assertEquals(
    onlyBumped(before, MODEL("1.1", NOOP + NOOP), "1.0", "1.1"),
    false,
  );
  // Version bumped with no upgrade, which the dry run warns about anyway.
  assertEquals(onlyBumped(before, MODEL("1.1", ""), "1.0", "1.1"), true);
  assertEquals(
    onlyBumped(
      before,
      MODEL("1.1", NOOP).replace("methods: {}", "methods: { run }"),
      "1.0",
      "1.1",
    ),
    false,
  );
  // An upgrade to another version than the new one.
  assertEquals(
    onlyBumped(
      before,
      MODEL("1.1", NOOP.replace('"1.1"', '"1.2"')),
      "1.0",
      "1.1",
    ),
    false,
  );
  assertEquals(
    onlyBumped(before, MODEL("1.1", NOOP) + "\n", "1.0", "1.1"),
    false,
  );
});
