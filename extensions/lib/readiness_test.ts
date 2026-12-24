/**
 * Tests for the readiness check: whether a reviewed app is ready to publish,
 * and the one-screen summary the builder confirms against.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/readiness_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  afterPublishPending,
  assessReadiness,
  type ReadinessFacts,
  REVIEW_DIMENSIONS,
  testNames,
} from "./readiness.ts";
import type { ReviewRound } from "./rounds.ts";

/** A visibility check that says the app may be private, and why. */
const CHECKED = {
  recommendation: "public" as const,
  canBePublic: true,
  decision: "private" as const,
  privateReason: {
    reason: "It names a client's systems",
    until: "The client agrees",
    publicWhen: "The client's yes",
  },
  problems: [],
};

const MANIFEST = `manifestVersion: 1
name: "@puddleworks/obsidian-puddle-scanner"
version: "2026.10.26.1"
repository: "https://github.com/puddle-works/obsidian-puddle-scanner"
license: MIT
visibility: private
models:
  - obsidian_puddle_scanner.ts
`;

const outcome = (version: number, ids: string[]) =>
  JSON.stringify({
    format: "puddleworks.dev/outcome-spec/v1",
    specification: {
      version,
      acceptanceCriteria: ids.map((id) => ({
        id,
        text: `Criterion ${id} holds`,
      })),
    },
  });

const TESTS = `import { assertEquals } from "jsr:@std/assert@1.0.19";
Deno.test("run: lists every open task", () => {});
Deno.test('run: skips done tasks', () => {});
Deno.test({ name: "run: reads only the vault", fn: () => {} });
Deno.test("run: handles \\"quoted\\" titles", async (t) => {
  await t.step("in a heading", () => {});
});
`;

const HASH = "ab12".repeat(16);
const REVIEW_PATH =
  `swamp-extension-review/_puddleworks_obsidian-puddle-scanner-${HASH}.json`;

/** What swamp extension quality said: every client point earned. */
const QUALITY = {
  contentHash: HASH,
  earnedPoints: 14,
  maxClientEarnablePoints: 14,
  grade: "B",
  gateFailures: [],
  missing: [],
  rubricVersion: 6,
  swampVersion: null,
};

/** Every test in TESTS ran and passed. */
const PASSED = {
  tests: testNames(TESTS).map((name) => ({ name, passed: true })),
};

const review = (
  dimensions: Array<{ id: string; verdict: string; note?: string }> =
    REVIEW_DIMENSIONS.map((id) => ({
      id,
      verdict: id === "api-contracts" ? "na" : "pass",
    })),
  over: Record<string, unknown> = {},
) => ({
  path: REVIEW_PATH,
  text: JSON.stringify({
    extension: "@puddleworks/obsidian-puddle-scanner",
    version: "2026.10.26.1",
    reviewedAt: "2026-10-26T16:00:00Z",
    dimensions,
    ...over,
  }),
});

const ACCEPTANCE = JSON.stringify({
  criteria: [
    { id: "AC1", tests: ["run: lists every open task"] },
    {
      id: "AC2",
      tests: ["run: skips done tasks", "in a heading"],
      manual: "",
    },
    {
      id: "AC3",
      tests: [],
      manual: {
        check: "Ran the workflow on a real vault",
        by: "Mark",
        passed: true,
      },
    },
  ],
});

/** Round 1, recorded for the content as it is. */
const ROUND: ReviewRound = {
  version: "2026.10.26.1",
  kind: "review",
  round: 1,
  contentHash: HASH,
  commit: "0123456789abcdef",
  file: REVIEW_PATH,
  base: null,
  changed: [],
  granted: false,
  carriedFrom: null,
  startedAt: "2026-10-26T15:00:00.000Z",
};

/** A reviewed app that is ready: report complete, every criterion checked. */
function facts(overrides: Partial<ReadinessFacts> = {}): ReadinessFacts {
  return {
    files: [
      { path: "manifest.yaml", text: MANIFEST },
      {
        path: "extensions/models/obsidian_puddle_scanner_test.ts",
        text: TESTS,
      },
      {
        path: "spec/outcome-spec.v1.json",
        text: outcome(1, ["AC1", "AC2"]),
      },
      {
        path: "spec/outcome-spec.v2.json",
        text: outcome(2, ["AC1", "AC2", "AC3"]),
      },
      { path: "spec/acceptance.json", text: ACCEPTANCE },
    ],
    review: review(),
    visibility: { ...CHECKED, canBePublic: true },
    quality: QUALITY,
    tests: PASSED,
    rounds: [ROUND],
    pullRequest:
      "https://github.com/puddle-works/obsidian-puddle-scanner/pull/1",
    commit: "0123456789abcdef",
    ...overrides,
  };
}

const replace = (path: string, text: string | null) =>
  facts().files.flatMap((f) =>
    f.path !== path ? [f] : text === null ? [] : [{ path, text }]
  );

Deno.test("testNames: finds Deno.test and t.step names in every quote style", () => {
  assertEquals(testNames(TESTS), [
    "run: lists every open task",
    "run: skips done tasks",
    "run: reads only the vault",
    'run: handles "quoted" titles',
    "in a heading",
  ]);
});

Deno.test("readiness: a complete review with every criterion checked is ready", () => {
  const r = assessReadiness(facts());
  assertEquals(r.blockers, []);
  assertEquals(r.ready, true);
  assertEquals(r.package, "@puddleworks/obsidian-puddle-scanner");
  assertEquals(r.version, "2026.10.26.1");
  assertEquals(r.visibility, "private");
  assertEquals(r.recommendation, "public");
  assertEquals(r.decision, "private");
  assertEquals(r.review?.counts, { pass: 14, na: 1, issue: 0, pending: 0 });
  assertEquals(r.criteria.map((c) => [c.id, c.ok]), [
    ["AC1", true],
    ["AC2", true],
    ["AC3", true],
  ]);
  assertEquals(r.criteria[2].text, "Criterion AC3 holds");
});

Deno.test("readiness: the criteria come from the latest outcome spec version", () => {
  const r = assessReadiness(facts({
    files: facts().files.concat({
      path: "spec/outcome-spec.v10.json",
      text: outcome(10, ["AC1"]),
    }),
  }));
  assertEquals(r.criteria.map((c) => c.id), ["AC1"]);
  assertEquals(r.ready, false);
  assertStringIncludes(r.blockers.join("\n"), "AC2");
  assertStringIncludes(r.blockers.join("\n"), "spec/outcome-spec.v10.json");
});

Deno.test("readiness: a criterion with no test and no manual check blocks", () => {
  const r = assessReadiness(facts({
    files: replace(
      "spec/acceptance.json",
      JSON.stringify({
        criteria: [
          { id: "AC1", tests: ["run: lists every open task"] },
          { id: "AC2", tests: [], manual: "  " },
        ],
      }),
    ),
  }));
  assertEquals(r.ready, false);
  assertEquals(r.criteria.map((c) => [c.id, c.ok]), [
    ["AC1", true],
    ["AC2", false],
    ["AC3", false],
  ]);
  const text = r.blockers.join("\n");
  assertStringIncludes(text, "AC2 has no test and no manual check");
  assertStringIncludes(text, "AC3 is not in spec/acceptance.json");
});

Deno.test("readiness: a test name that no test file has blocks", () => {
  const r = assessReadiness(facts({
    files: replace(
      "spec/acceptance.json",
      ACCEPTANCE.replace("run: skips done tasks", "run: skips archived tasks"),
    ),
  }));
  assertEquals(r.ready, false);
  assertEquals(r.criteria[1].ok, false);
  assertStringIncludes(
    r.blockers.join("\n"),
    'AC2 names a test that is not in any *_test.ts: "run: skips archived tasks"',
  );
});

// puddleworks-factory#210: a test whose name is built in a loop has no name
// in the source, but the test run reports it.
Deno.test("readiness: a test named in a loop counts once the test run reports it passing", () => {
  const loop = `${TESTS}
for (const what of ["a merged base", "a deleted base"]) {
  Deno.test(\`AC1: \${what}\`, () => {});
}
`;
  const files = replace(
    "extensions/models/obsidian_puddle_scanner_test.ts",
    loop,
  ).map((f) =>
    f.path === "spec/acceptance.json"
      ? {
        path: f.path,
        text: ACCEPTANCE.replace(
          '"run: lists every open task"',
          '"AC1: a merged base", "AC1: a deleted base"',
        ),
      }
      : f
  );
  const ran = (passed: boolean) => ({
    tests: [
      ...PASSED.tests,
      { name: "AC1: a merged base", passed: true },
      { name: "AC1: a deleted base", passed },
    ],
  });
  const ok = assessReadiness(facts({ files, tests: ran(true) }));
  assertEquals(ok.blockers, []);
  assertEquals(ok.ready, true);
  // A failure in the run still blocks, and a name neither the files nor the
  // run has is still missing.
  const failed = assessReadiness(facts({ files, tests: ran(false) }));
  assertStringIncludes(
    failed.blockers.join("\n"),
    `AC1's test "AC1: a deleted base" failed`,
  );
  const unknown = assessReadiness(facts({ files, tests: PASSED }));
  assertStringIncludes(
    unknown.blockers.join("\n"),
    'AC1 names a test that is not in any *_test.ts: "AC1: a merged base"',
  );
});

Deno.test("readiness: a mapped id that is not a criterion blocks", () => {
  const r = assessReadiness(facts({
    files: replace(
      "spec/acceptance.json",
      JSON.stringify({
        criteria: [
          ...JSON.parse(ACCEPTANCE).criteria,
          { id: "AC9", tests: ["run: lists every open task"] },
        ],
      }),
    ),
  }));
  assertEquals(r.ready, false);
  assertStringIncludes(r.blockers.join("\n"), "AC9");
});

Deno.test("readiness: criteria with no acceptance.json, or one that does not parse, block", () => {
  for (const text of [null, "{not json", '{"criteria": "AC1"}']) {
    const r = assessReadiness(facts({
      files: replace("spec/acceptance.json", text),
    }));
    assertEquals(r.ready, false, String(text));
    assertStringIncludes(r.blockers.join("\n"), "spec/acceptance.json");
  }
});

Deno.test("readiness: with no outcome spec there are no criteria to map", () => {
  const files = facts().files.filter((f) => !f.path.startsWith("spec/"));
  const r = assessReadiness(facts({ files }));
  assertEquals(r.criteria, []);
  assertEquals(r.ready, true, r.blockers.join("\n"));
  assertStringIncludes(r.summary, "no outcome spec");
});

Deno.test("readiness: a missing review report blocks", () => {
  const r = assessReadiness(facts({ review: null }));
  assertEquals(r.ready, false);
  assertEquals(r.review, null);
  assertStringIncludes(r.blockers.join("\n"), "review report");
});

Deno.test("readiness: a report for another name or version blocks", () => {
  for (
    const over of [
      { version: "2026.10.25.1" },
      { extension: "@puddleworks/other" },
    ]
  ) {
    const r = assessReadiness(facts({ review: review(undefined, over) }));
    assertEquals(r.ready, false, JSON.stringify(over));
    assertStringIncludes(r.blockers.join("\n"), "the manifest is");
  }
});

Deno.test("readiness: an issue or a pending verdict blocks, with its note", () => {
  const r = assessReadiness(facts({
    review: review([
      { id: "credentials-secrets", verdict: "pass" },
      { id: "error-handling", verdict: "issue", note: "run swallows a 404" },
      { id: "logging-quality", verdict: "pending" },
      { id: "api-contracts", verdict: "na" },
    ]),
  }));
  assertEquals(r.ready, false);
  assertEquals(r.review?.counts, { pass: 1, na: 1, issue: 1, pending: 1 });
  assertEquals(r.review?.issues, [
    { id: "error-handling", note: "run swallows a 404" },
  ]);
  const text = r.blockers.join("\n");
  assertStringIncludes(text, "error-handling: run swallows a 404");
  assertStringIncludes(text, "logging-quality");
});

Deno.test("readiness: a report with no reviewedAt date or no dimensions blocks", () => {
  for (
    const over of [
      { reviewedAt: "" },
      { reviewedAt: "<ISO-8601 timestamp>" },
      { dimensions: [] },
    ]
  ) {
    const r = assessReadiness(facts({ review: review(undefined, over) }));
    assertEquals(r.ready, false, JSON.stringify(over));
  }
});

Deno.test("readiness: no visibility check blocks", () => {
  const r = assessReadiness(facts({ visibility: null }));
  assertEquals(r.ready, false);
  assertStringIncludes(r.blockers.join("\n"), "visibility");
});

Deno.test("readiness: public when the required checks failed blocks", () => {
  const files = replace(
    "manifest.yaml",
    MANIFEST.replace("visibility: private", "visibility: public"),
  );
  const blocked = assessReadiness(facts({
    files,
    visibility: { ...CHECKED, canBePublic: false },
  }));
  assertEquals(blocked.ready, false);
  assertStringIncludes(blocked.blockers.join("\n"), "public");

  const chosen = assessReadiness(facts({
    files,
    visibility: {
      ...CHECKED,
      decision: "public",
      privateReason: undefined,
    },
  }));
  assertEquals(chosen.ready, true, chosen.blockers.join("\n"));
  assertStringIncludes(chosen.summary, "Visibility: public, as decided");
});

// A private repo can be made public later, so private is held to the same
// required checks (#145).
Deno.test("readiness: private when the required checks failed blocks, and names them", () => {
  const r = assessReadiness(facts({
    visibility: {
      ...CHECKED,
      canBePublic: false,
      checks: [
        { id: "secrets", role: "required", ok: true },
        { id: "emails", role: "required", ok: false },
        { id: "internal-details", role: "required", ok: false },
        { id: "audience", role: "signal", ok: false },
      ],
    },
  }));
  assertEquals(r.visibility, "private");
  assertEquals(r.ready, false);
  const said = r.blockers.join("\n");
  assertStringIncludes(said, "(emails, internal-details)");
  assertStringIncludes(said, "made public later");
  assertEquals(said.includes("audience"), false);
});

// The summary goes into the PR body, so a manual check's `by` is no address.
Deno.test("readiness: the summary hides a person's email, and keeps an example one", () => {
  const files = replace(
    "spec/acceptance.json",
    ACCEPTANCE.replace(
      '"by":"Mark"',
      '"by":"mark.ellens@acme.io for qa@example.com"',
    ),
  );
  const r = assessReadiness(facts({ files }));
  assertEquals(r.summary.includes("acme.io"), false, r.summary);
  assertStringIncludes(r.summary, "(email hidden)");
  assertStringIncludes(r.summary, "qa@example.com");
});

// puddleworks-factory#157: the record is kept and queried, so it names nobody
// by address either.
Deno.test("readiness: no part of the record keeps an email typed into a manual check or a review note", () => {
  const address = "sam.jones@acme.io";
  const files = replace(
    "spec/acceptance.json",
    JSON.stringify({
      criteria: [
        { id: "AC1", tests: [`asks ${address}`] },
        {
          id: "AC2",
          tests: [],
          manual: { check: `Asked ${address}`, by: address, passed: true },
        },
        {
          id: "AC3",
          tests: [],
          manual: { check: "Asked", by: "qa@example.com", passed: true },
        },
      ],
    }),
  ).map((f) =>
    f.path === "spec/outcome-spec.v2.json"
      ? { ...f, text: f.text.replace("Criterion AC1 holds", `Asks ${address}`) }
      : f
  );
  const r = assessReadiness(facts({
    files,
    review: review([
      ...REVIEW_DIMENSIONS.slice(1).map((id) => ({ id, verdict: "pass" })),
      {
        id: REVIEW_DIMENSIONS[0],
        verdict: "issue",
        note: `Logs ${address}`,
      },
    ]),
  }));
  assertEquals(JSON.stringify(r).includes("acme.io"), false, JSON.stringify(r));
  const by = (id: string) => r.criteria.find((c) => c.id === id)!;
  assertEquals(by("AC1").text, "Asks (email hidden)");
  assertEquals(by("AC2").checkedBy, "(email hidden)");
  assertEquals(by("AC2").manual, "Asked (email hidden)");
  assertEquals(by("AC2").ok, true);
  assertEquals(by("AC3").checkedBy, "qa@example.com");
  assertEquals(r.review?.issues[0].note, "Logs (email hidden)");
  assertStringIncludes(r.blockers.join("\n"), "Logs (email hidden)");
});

// The registry publishes a manifest with no `visibility:` line as public.
Deno.test("readiness: no visibility line is public, and blocks when the required checks failed", () => {
  const files = replace(
    "manifest.yaml",
    MANIFEST.replace("visibility: private\n", ""),
  );
  const r = assessReadiness(facts({
    files,
    visibility: { ...CHECKED, canBePublic: false },
  }));
  assertEquals(r.visibility, "public");
  assertEquals(r.ready, false);
  assertStringIncludes(r.blockers.join("\n"), "no visibility: line");
});

Deno.test("readiness: an empty or unknown visibility is public, and the blocker says why", () => {
  for (
    const [line, says] of [
      ["visibility:\n", "empty visibility:"],
      ['visibility: ""\n', "empty visibility:"],
      ["visibility: Private\n", 'not "private"'],
    ]
  ) {
    const files = replace(
      "manifest.yaml",
      MANIFEST.replace("visibility: private\n", line),
    );
    const r = assessReadiness(facts({
      files,
      visibility: { ...CHECKED, canBePublic: false },
    }));
    assertEquals(r.visibility, "public", line);
    assertEquals(r.ready, false, line);
    assertStringIncludes(r.blockers.join("\n"), says);
  }
});

Deno.test("readiness: no readable manifest blocks", () => {
  const r = assessReadiness(facts({ files: replace("manifest.yaml", ":\n") }));
  assertEquals(r.ready, false);
  assertEquals(r.package, null);
  assertStringIncludes(r.blockers.join("\n"), "manifest.yaml");
});

Deno.test("readiness: the summary fits one screen and says what is published", () => {
  const r = assessReadiness(facts());
  const lines = r.summary.split("\n");
  assertEquals(lines.length <= 24, true, r.summary);
  assertEquals(lines.every((l) => l.length <= 100), true, r.summary);
  for (
    const s of [
      "@puddleworks/obsidian-puddle-scanner 2026.10.26.1",
      "Visibility: private",
      "Ready to publish: yes",
      "https://github.com/puddle-works/obsidian-puddle-scanner/pull/1",
      "0123456",
      "14 pass, 1 n/a, 0 issue, 0 pending",
      "3 of 3 acceptance criteria checked",
      "AC3",
      "by hand (Mark): Ran the workflow on a real vault",
      "tests: 5 passed, 0 failed",
    ]
  ) assertStringIncludes(r.summary, s);
});

Deno.test("readiness: the summary lists blockers and caps a long list", () => {
  const many = Array.from({ length: 30 }, (_, i) => `AC${i + 1}`);
  const r = assessReadiness(facts({
    files: replace("spec/outcome-spec.v2.json", outcome(2, many)),
  }));
  assertEquals(r.ready, false);
  assertEquals(r.summary.split("\n").length <= 24, true, r.summary);
  assertStringIncludes(r.summary, "Ready to publish: no");
  assertStringIncludes(r.summary, "more");
});

Deno.test("readiness: a review report without every dimension blocks", () => {
  const r = assessReadiness(
    facts({ review: review([{ id: "credentials-secrets", verdict: "pass" }]) }),
  );
  assertEquals(r.ready, false);
  const missing = r.blockers.find((b) => b.includes("has no verdict for"));
  assertEquals(missing !== undefined, true, r.blockers.join("\n"));
  assertStringIncludes(missing!, "logging-quality");
  assertStringIncludes(missing!, "version-upgrades");
});

Deno.test("readiness: a commented-out or ignored test does not count", () => {
  const text = `
// Deno.test("AC1 commented", () => {});
/* Deno.test("AC2 in a block comment", () => {}); */
Deno.test({ name: "AC3 ignored", ignore: true, fn: () => {} });
Deno.test({ name: "AC4 ignored last", fn: () => {}, ignore: true });
Deno.test.ignore("AC5 ignore call", () => {});
Deno.test("AC6 ignore option", { ignore: true }, () => {});
Deno.test("AC7 real https://x.io/a // not a comment", () => {});
Deno.test({ name: "AC8 not ignored", ignore: false, fn: () => {} });
Deno.test("AC9 /* not a comment */", async (t) => {
  await t.step({ name: "AC10 ignored step", ignore: true, fn: () => {} });
  await t.step("AC11 step", () => {});
});
`;
  assertEquals(testNames(text), [
    "AC7 real https://x.io/a // not a comment",
    "AC8 not ignored",
    "AC9 /* not a comment */",
    "AC11 step",
  ]);
});

Deno.test("readiness: a step in an ignored test does not count, and ignore in a test's body does not ignore it", () => {
  const text = `
Deno.test.ignore("outer", async (t) => {
  await t.step("AC1 in an ignored test", () => {});
});
Deno.test({ name: "outer", ignore: true, fn: async (t) => {
  await t.step("AC2 in an ignored test", () => {});
} });
Deno.test("AC3 runs", () => {
  const o = { ignore: true };
  assert(o);
});
Deno.test("AC4 runs", async (t) => {
  await t.step("AC5 step) with a bracket", () => {
    const s = "}) ignore: true";
  });
});
`;
  assertEquals(testNames(text), [
    "AC3 runs",
    "AC4 runs",
    "AC5 step) with a bracket",
  ]);
});

// #50: evidence is taken from runs on the content as it is now.

const blocks = (r: ReturnType<typeof assessReadiness>, text: string) => {
  assertEquals(r.ready, false);
  assertEquals(
    r.blockers.some((b) => b.includes(text)),
    true,
    `no blocker with "${text}":\n${r.blockers.join("\n")}`,
  );
};

Deno.test("evidence: a review report named for other content is stale", () => {
  const r = assessReadiness(facts({
    quality: { ...QUALITY, contentHash: "cd34".repeat(16) },
  }));
  blocks(r, "is not for the content as it is now (cd34cd34cd34)");
});

Deno.test("evidence: no quality run, a failed gate or a missing factor blocks", () => {
  blocks(
    assessReadiness(facts({ quality: { error: "swamp is not signed in" } })),
    "quality check could not run",
  );
  blocks(
    assessReadiness(facts({
      quality: { ...QUALITY, gateFailures: ["Extension has lint issues."] },
    })),
    "Quality gate: Extension has lint issues.",
  );
  blocks(
    assessReadiness(facts({
      quality: { ...QUALITY, earnedPoints: 13, missing: ["rich-readme"] },
    })),
    "13/14 client points; earn rich-readme",
  );
});

Deno.test("evidence: a mapped test that failed, or did not run, blocks", () => {
  const failed = assessReadiness(facts({
    tests: {
      tests: PASSED.tests.map((t) => ({
        ...t,
        passed: t.name !== "run: skips done tasks",
      })),
    },
  }));
  blocks(failed, `AC2's test "run: skips done tasks" failed`);
  blocks(failed, "1 test failed");
  assertEquals(failed.criteria.find((c) => c.id === "AC2")?.ok, false);

  const missing = assessReadiness(facts({
    tests: {
      tests: PASSED.tests.filter((t) => t.name !== "in a heading"),
    },
  }));
  blocks(missing, `AC2's test "in a heading" did not run`);
});

Deno.test("evidence: tests that could not run block, even with no outcome spec", () => {
  const files = facts().files.filter((f) => !f.path.startsWith("spec/"));
  const r = assessReadiness(facts({
    files,
    tests: { tests: null, error: "deno test reported no tests (exit 1)" },
  }));
  blocks(r, "tests could not be run: deno test reported no tests");
  assertStringIncludes(r.summary, "acceptance rests on the app's tests");
  assertEquals(assessReadiness(facts({ files })).ready, true);
});

Deno.test("evidence: the summary says what readiness could not take from ci.yml for the tests", () => {
  const note =
    "ci.yml's tests command runs no deno test readiness can read, so readiness ran the tests with no permissions, not that command: deno task test";
  const r = assessReadiness(facts({ tests: { ...PASSED, note } }));
  assertStringIncludes(r.summary, `Tests: ${note}`);
  assertEquals(assessReadiness(facts()).summary.includes("Tests:"), false);
});

Deno.test("evidence: a dimension given twice, or a criterion mapped twice, blocks", () => {
  const dims = REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" }));
  blocks(
    assessReadiness(facts({
      review: review([...dims, { id: "error-handling", verdict: "pass" }]),
    })),
    "gives error-handling more than one verdict",
  );
  const twice = JSON.parse(ACCEPTANCE);
  twice.criteria.push({ id: "AC1", tests: ["run: reads only the vault"] });
  blocks(
    assessReadiness(facts({
      files: replace("spec/acceptance.json", JSON.stringify(twice)),
    })),
    "maps AC1 more than once",
  );
});

Deno.test("evidence: a manual check must say who did it and that it passed", () => {
  const withManual = (manual: unknown) => {
    const a = JSON.parse(ACCEPTANCE);
    a.criteria[2].manual = manual;
    return assessReadiness(facts({
      files: replace("spec/acceptance.json", JSON.stringify(a)),
    }));
  };
  blocks(withManual("Ran it"), "doesn't say who did it or how it went");
  blocks(
    withManual({ check: "Ran it", by: "", passed: true }),
    "needs both check and by",
  );
  blocks(
    withManual({ check: "Ran it", by: "Mark", passed: false }),
    "AC3's manual check did not pass",
  );
});

Deno.test("evidence: a manual check to run after publishing is listed, not a blocker", () => {
  const withManual = (manual: unknown) => {
    const a = JSON.parse(ACCEPTANCE);
    a.criteria[2].manual = manual;
    return assessReadiness(facts({
      files: replace("spec/acceptance.json", JSON.stringify(a)),
    }));
  };
  const later = withManual({
    check: "Pull the release on the desk",
    by: "lead",
    after: "publish",
  });
  assertEquals(later.blockers, []);
  assertEquals(later.ready, true);
  assertEquals(later.afterPublish, ["AC3"]);
  const ac3 = later.criteria.find((c) => c.id === "AC3")!;
  assertEquals([ac3.ok, ac3.afterPublish], [false, true]);
  assertStringIncludes(later.summary, "After publishing: AC3");
  // The summary marks it as waiting, and doesn't count it as unchecked.
  assertStringIncludes(later.summary, "later AC3");
  assertStringIncludes(later.summary, "1 to check after publishing");
  // Once it has run on this version, it counts like any other check.
  const ran = withManual({
    check: "Pulled the release on the desk",
    by: "lead",
    after: "publish",
    passed: true,
    version: "2026.10.26.1",
  });
  assertEquals([ran.ready, ran.afterPublish], [true, []]);
  assertEquals(ran.criteria.find((c) => c.id === "AC3")!.ok, true);
  // A pass that names no version, or an earlier one, is for this version
  // still to come.
  for (const version of [undefined, "2026.10.25.1"]) {
    const old = withManual({
      check: "Pulled the release on the desk",
      by: "lead",
      after: "publish",
      passed: true,
      ...(version ? { version } : {}),
    });
    assertEquals([old.ready, old.afterPublish], [true, ["AC3"]], version);
  }
  blocks(
    withManual({
      check: "Ran it",
      by: "lead",
      after: "publish",
      passed: false,
    }),
    "AC3's manual check did not pass",
  );
  blocks(
    withManual({ check: "Ran it", by: "lead", after: "merge" }),
    'AC3\'s manual check can only be after "publish"',
  );
  blocks(
    withManual({ check: "", by: "lead", after: "publish" }),
    "needs both check and by",
  );
});

Deno.test("evidence: a check an earlier run listed stays listed until it passes on this version", () => {
  const run = (manual: unknown, version = "2026.10.26.1") => {
    const a = JSON.parse(ACCEPTANCE);
    if (manual === undefined) a.criteria.splice(2, 1);
    else a.criteria[2].manual = manual;
    return assessReadiness(facts({
      files: replace("spec/acceptance.json", JSON.stringify(a)),
      earlier: { version, afterPublish: ["AC3"] },
    }));
  };
  // The entry lost "after" and failed, or is gone: still listed, and blocked.
  const failed = run({ check: "Pull it", by: "lead", passed: false });
  assertEquals([failed.ready, failed.afterPublish], [false, ["AC3"]]);
  const gone = run(undefined);
  assertEquals([gone.ready, gone.afterPublish], [false, ["AC3"]]);
  // Passed on this version: done.
  const ran = run({
    check: "Pulled it",
    by: "reviewer",
    after: "publish",
    passed: true,
    version: "2026.10.26.1",
  });
  assertEquals([ran.ready, ran.afterPublish], [true, []]);
  // An earlier version's list isn't carried.
  const other = run(
    { check: "Ran it", by: "lead", passed: true },
    "2026.10.25.1",
  );
  assertEquals([other.ready, other.afterPublish], [true, []]);
});

Deno.test("afterPublishPending: names the checks still to run after publishing", () => {
  const a = JSON.parse(ACCEPTANCE);
  a.criteria[1].manual = {
    check: "Ran it",
    by: "lead",
    after: "publish",
    passed: true,
  };
  a.criteria[2].manual = { check: "Pull it", by: "lead", after: "publish" };
  assertEquals(afterPublishPending(JSON.stringify(a)), ["AC3"]);
  assertEquals(afterPublishPending(ACCEPTANCE), []);
  assertEquals(afterPublishPending("not json"), []);
});

Deno.test("afterPublishPending: a check readiness listed must say it passed, with check and by", () => {
  const map = (manual?: Record<string, unknown>) => {
    const a = JSON.parse(ACCEPTANCE);
    if (manual) a.criteria[2].manual = manual;
    else a.criteria.splice(2, 1);
    return JSON.stringify(a);
  };
  const listed = ["AC3"];
  // A failed check, in step 10's usual shape, without "after".
  assertEquals(
    afterPublishPending(
      map({ check: "Pull it", by: "lead", passed: false }),
      listed,
    ),
    ["AC3"],
  );
  // The entry removed.
  assertEquals(afterPublishPending(map(), listed), ["AC3"]);
  // Passed, but not saying what was checked or by whom.
  assertEquals(
    afterPublishPending(map({ after: "publish", passed: true }), listed),
    ["AC3"],
  );
  // No map, or one that can't be read.
  assertEquals(afterPublishPending(null, listed), ["AC3"]);
  assertEquals(afterPublishPending("not json", listed), ["AC3"]);
  assertEquals(afterPublishPending(JSON.stringify({ criteria: {} }), listed), [
    "AC3",
  ]);
  // A string where the manual check should be.
  const a = JSON.parse(ACCEPTANCE);
  a.criteria[2].manual = "passed";
  assertEquals(afterPublishPending(JSON.stringify(a), listed), ["AC3"]);
  // Passed, with what was checked and by whom: nothing left.
  assertEquals(
    afterPublishPending(
      map({
        check: "Pulled it",
        by: "reviewer",
        after: "publish",
        passed: true,
        version: "2026.10.26.1",
      }),
      listed,
      "2026.10.26.1",
    ),
    [],
  );
  // Nothing listed and no map: an older build, nothing to wait for.
  assertEquals(afterPublishPending(null), []);
});

Deno.test("afterPublishPending: a pass counts only for the version it names", () => {
  const map = (...manuals: Record<string, unknown>[]) => {
    const a = JSON.parse(ACCEPTANCE);
    a.criteria.splice(
      2,
      1,
      ...manuals.map((manual) => ({ id: "AC3", tests: [], manual })),
    );
    return JSON.stringify(a);
  };
  const pass = {
    check: "Pulled it",
    by: "reviewer",
    after: "publish",
    passed: true,
  };
  const v = "2026.10.26.1";
  assertEquals(
    afterPublishPending(map({ ...pass, version: v }), ["AC3"], v),
    [],
  );
  assertEquals(afterPublishPending(map(pass), ["AC3"], v), ["AC3"]);
  assertEquals(
    afterPublishPending(map({ ...pass, version: "2026.10.25.1" }), [], v),
    ["AC3"],
  );
  // Every entry for it must pass: a second, failed one isn't hidden.
  assertEquals(
    afterPublishPending(
      map({ ...pass, version: v }, { ...pass, version: v, passed: false }),
      ["AC3"],
      v,
    ),
    ["AC3"],
  );
});

// A later request's files are in spec/requests/<id>/, the first request's
// beside them, or in spec/ itself in an app built before requests had folders.
const REQUEST_DIR = "spec/requests/req-b";

function inFolder(over: Partial<ReadinessFacts> = {}): ReadinessFacts {
  return facts({
    files: [
      ...facts().files,
      {
        path: `${REQUEST_DIR}/outcome-spec.v1.json`,
        text: outcome(1, ["L1"]),
      },
      {
        path: `${REQUEST_DIR}/acceptance.json`,
        text: JSON.stringify({
          criteria: [{ id: "L1", tests: ["run: skips done tasks"] }],
        }),
      },
    ],
    specDir: REQUEST_DIR,
    ...over,
  });
}

Deno.test("readiness: a request's criteria and map are read from its own folder", () => {
  const r = assessReadiness(inFolder());
  assertEquals(r.blockers, []);
  assertEquals(r.criteria.map((c) => [c.id, c.ok]), [["L1", true]]);
  assertStringIncludes(r.summary, `${REQUEST_DIR}/outcome-spec.v1.json`);
  // The first request's files, in spec/, are still read for it.
  assertEquals(assessReadiness(facts()).criteria.map((c) => c.id), [
    "AC1",
    "AC2",
    "AC3",
  ]);
});

Deno.test("readiness: a request with no map of its own blocks, whatever another request mapped", () => {
  const r = assessReadiness(inFolder({
    files: inFolder().files.filter((f) =>
      f.path !== `${REQUEST_DIR}/acceptance.json`
    ),
  }));
  assertEquals(r.ready, false);
  assertStringIncludes(
    r.blockers.join("\n"),
    `There is no ${REQUEST_DIR}/acceptance.json`,
  );
});

Deno.test("readiness: a check after publishing is read from the request's own map", () => {
  const later = JSON.stringify({
    criteria: [{
      id: "L1",
      manual: { check: "Run it once published", by: "Mark", after: "publish" },
    }],
  });
  const r = assessReadiness(inFolder({
    files: inFolder().files.map((f) =>
      f.path === `${REQUEST_DIR}/acceptance.json` ? { ...f, text: later } : f
    ),
    earlier: { version: "2026.10.26.1", afterPublish: ["L1"] },
  }));
  assertEquals(r.blockers, []);
  assertEquals(r.afterPublish, ["L1"]);
});

Deno.test("readiness: not knowing which request's files to read blocks, and says why", () => {
  const r = assessReadiness(facts({
    specProblem:
      "spec/requests/ holds 2 requests (a, b) and nothing says which.",
  }));
  assertEquals(r.ready, false);
  assertStringIncludes(
    r.blockers.join("\n"),
    "spec/requests/ holds 2 requests",
  );
  assertEquals(r.criteria, []);
});

Deno.test("readiness: a decision with something wrong blocks", () => {
  const r = assessReadiness(facts({
    visibility: { ...CHECKED, problems: ["Private, without saying why."] },
  }));
  assertEquals(r.ready, false);
  assertEquals(r.blockers, ["Private, without saying why."]);
});

Deno.test("readiness: a public decision checked at another commit blocks", () => {
  const at = (checked: string | null, now: string | null) =>
    assessReadiness(facts({
      visibility: {
        ...CHECKED,
        decision: "public",
        commit: { checked, now },
      },
    }));
  const a = "a".repeat(40), b = "b".repeat(40);
  assertEquals(at(a, a).ready, true, at(a, a).summary);
  for (const r of [at(a, b), at(null, b)]) {
    assertEquals(r.ready, false);
    assertStringIncludes(r.blockers.join("\n"), "run it again");
  }
});

Deno.test("readiness: the summary says what is decided, why private, and what to look at", () => {
  const priv = assessReadiness(facts()).summary;
  assertStringIncludes(priv, "Visibility: private\n");
  assertStringIncludes(priv, "Why private: It names a client's systems");
  assertStringIncludes(
    priv,
    "How long: The client agrees; public when: The client's yes",
  );
  const pub = assessReadiness(facts({
    files: replace(
      "manifest.yaml",
      MANIFEST.replace("visibility: private", "visibility: public"),
    ),
    visibility: {
      ...CHECKED,
      decision: "public",
      privateReason: undefined,
      checks: [{ id: "secrets-in-tests", role: "signal", ok: false }],
    },
  })).summary;
  assertStringIncludes(pub, "Visibility: public, as decided");
  assertStringIncludes(pub, "To look at before a yes: secrets-in-tests");
  // A build begun under the old rule: private at the push, public on one yes.
  const underWay = assessReadiness(
    facts({ visibility: { ...CHECKED, decision: "public" } }),
  ).summary;
  assertStringIncludes(
    underWay,
    "Visibility: private when pushed, then public on the same yes",
  );
});

// puddleworks-factory#219: what the skeleton leaves for the builder to replace
// must be gone before an app is published.
Deno.test("readiness: a model still holding the skeleton's stub text or untyped items blocks", () => {
  const model = "extensions/models/obsidian_puddle_scanner.ts";
  const done = `export const ResultSchema = z.object({
  items: z.array(z.object({ title: z.string() })),
});
/** Lists every open task. */
export function run(): Promise<Result["items"]> {
  return Promise.resolve([]);
}
`;
  const ready = assessReadiness(
    facts({ files: [...facts().files, { path: model, text: done }] }),
  );
  assertEquals(ready.blockers, []);
  for (
    const [left, says] of [
      [
        " * `obsidian-puddle-scanner`. `run` is a stub: replace it with\n",
        "stub",
      ],
      [
        " * TODO(draft): implement. Returns no items until then.\n",
        "TODO(draft)",
      ],
      ["  items: z.array(z.unknown()),\n", "z.unknown()"],
    ]
  ) {
    const r = assessReadiness(
      facts({
        files: [...facts().files, { path: model, text: done + left }],
      }),
    );
    assertEquals(r.ready, false, says);
    assertEquals(r.blockers.length, 1, says);
    assertStringIncludes(r.blockers[0], model);
    assertStringIncludes(r.blockers[0], says);
  }
  // A test may name the stub text, and only the app's own models count.
  assertEquals(
    assessReadiness(facts({
      files: [
        ...facts().files,
        { path: "extensions/models/x_test.ts", text: "// TODO(draft)\n" },
        { path: "docs/notes.ts", text: "items: z.array(z.unknown())\n" },
      ],
    })).blockers,
    [],
  );
});
