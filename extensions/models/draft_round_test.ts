/**
 * Tests for the draft model's `round` method on a real git checkout: what
 * must be fixed before a review round, the limit of eight per build, round 2's
 * diff, and a change that only bumps the version.
 *
 * swamp is faked: the push dry run and `extension quality` report a content
 * hash of what ships (manifest, README, workflows and models, not tests), as
 * the real CLI does.
 *
 * Run with:
 *   $(swamp doctor extensions --json | jq -r .denoPath) test -A extensions/models/draft_round_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { model } from "./draft.ts";
import { REVIEW_DIMENSIONS } from "../lib/readiness.ts";
import {
  approved,
  cleanHistory,
  folderIn,
  gitCheckout,
  gitIn,
  NAMES_FILE,
  NO_GLOBAL_GIT,
  readyInHand,
  tied,
  tiedGit,
  withOtherOwnerGit,
} from "../lib/target_testing.ts";
import {
  fakeType,
  finishSkeleton,
  passingTests,
} from "../lib/evidence_testing.ts";
import type { SwampRun } from "../lib/recipe_check.ts";
import { reportFile, type ReviewRound } from "../lib/rounds.ts";
import { fakeRegistry, registrySwamp } from "../lib/registry_testing.ts";

/** Every package published up to a far version: these tests are about something else (#161). */
const ANY_REGISTRY = fakeRegistry({ latest: "9999.12.31.1" });

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);
const REPO = "https://github.com/example/obsidian-puddle-scanner";
const NAME = "obsidian-puddle-scanner";
const PKG = `@puddleworks/${NAME}`;

/** SHA-256 over what ships: manifest, README, workflows and models. */
async function shipped(dir: string): Promise<string> {
  const parts: string[] = [];
  const walk = async (rel: string) => {
    for await (const e of Deno.readDir(`${dir}/${rel}`)) {
      const path = `${rel}/${e.name}`;
      if (e.isDirectory) await walk(path);
      else if (!e.name.endsWith("_test.ts")) {
        parts.push(`${path}\0${await Deno.readTextFile(`${dir}/${path}`)}`);
      }
    }
  };
  for (const d of ["extensions", "workflows"]) {
    await walk(d).catch(() => {});
  }
  for (const f of ["manifest.yaml", "README.md"]) {
    parts.push(`${f}\0${await Deno.readTextFile(`${dir}/${f}`)}`);
  }
  const bytes = new TextEncoder().encode(parts.sort().join("\0"));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What the fake swamp's dry run adds; set per test. */
interface Registry {
  warnings?: Record<string, unknown[]>;
  published?: string[];
  /** The push fails before it hashes anything, saying this on stderr. */
  broken?: string;
}

function fakeSwamp(registry: Registry): SwampRun {
  return async (args, dir) => {
    const type = await fakeType(args, dir!);
    if (type) return type;
    const hash = await shipped(dir!);
    if (args[1] === "quality") {
      return {
        code: 0,
        stdout: JSON.stringify({
          cacheHash: hash,
          grade: "B",
          earnedPoints: 14,
          maxClientEarnablePoints: 14,
          gateFailures: [],
          factors: [],
        }),
        stderr: "",
      };
    }
    if (args[1] === "push" && registry.broken) {
      return {
        code: 1,
        stdout: JSON.stringify({ status: "failed" }),
        stderr: registry.broken,
      };
    }
    if (args[1] === "push") {
      const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
      const version = manifest.match(/^version: "(.+)"$/m)![1];
      const taken = registry.published?.includes(version);
      return {
        code: taken ? 1 : 0,
        stdout: JSON.stringify({
          contentHash: hash,
          registryChecks: taken
            ? [{
              name: "version-exists",
              status: "failed",
              message: `Version ${version} already exists for ${PKG}.`,
            }]
            : [],
          warnings: {
            review: [{
              ruleId: "adversarial-review-report",
              skeleton: { extension: PKG, version },
            }],
            ...registry.warnings,
          },
        }),
        stderr: "",
      };
    }
    return { code: 1, stdout: "", stderr: `not faked: ${args}` };
  };
}

function makeContext(registry: Registry) {
  const store = new Map<string, Record<string, unknown>>();
  return {
    globalArgs: { typeScope: "@puddleworks" },
    readHistory: cleanHistory,
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(_spec: string, name: string, data: Record<string, unknown>) {
      store.set(name, structuredClone(data));
      return Promise.resolve({ name });
    },
    readResource(name: string) {
      return Promise.resolve(structuredClone(store.get(name) ?? null));
    },
    runSwamp: registrySwamp(ANY_REGISTRY, fakeSwamp(registry)),
    runTests: passingTests,
    store,
  };
}

type Ctx = ReturnType<typeof makeContext>;

/**
 * A behavior at `version`, with a no-op upgrade to each of `upgrades`. The
 * export is spelt in pieces, so swamp doesn't index this test as a model.
 */
const behavior = (version: string, upgrades: string[], body = "") =>
  `${"export"} const model = {
  type: "${PKG}/app",
  version: "${version}",
  upgrades: [${
    upgrades.map((v) => `
    {
      toVersion: "${v}",
      description: "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },`).join("")
  }
  ],
  methods: {${body}},
};
`;

/** A rendered draft in a real git checkout, committed. */
async function withDraft(
  fn: (
    w: { dir: string; commit: (m?: string) => Promise<string> },
    ctx: Ctx,
    registry: Registry,
  ) => Promise<void>,
  repository = REPO,
) {
  const w = await gitCheckout(repository, "factory-round-");
  const registry: Registry = {};
  const ctx = makeContext(registry);
  try {
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({
          spec: EXAMPLE_TEXT,
          targetDir: w.dir,
          repository,
        }),
      ),
      ctx,
    );
    await finishSkeleton(w.dir);
    await Deno.writeTextFile(
      `${w.dir}/extensions/models/app.ts`,
      behavior(await versionOf(w.dir), [await versionOf(w.dir)]),
    );
    await w.commit("draft");
    await fn(w, ctx, registry);
  } finally {
    await Deno.remove(w.dir, { recursive: true });
  }
}

const versionOf = async (dir: string) =>
  (await Deno.readTextFile(`${dir}/manifest.yaml`)).match(
    /^version: "(.+)"$/m,
  )![1];

const round = (ctx: Ctx, over: Record<string, unknown> = {}) =>
  model.methods.round.execute(
    model.methods.round.arguments.parse({ name: NAME, ...over }),
    ctx,
  );

const record = (ctx: Ctx) =>
  ctx.store.get(`review-rounds-${NAME}`) as {
    rounds: ReviewRound[];
    latest: ReviewRound & { skeleton: unknown; previous: unknown };
  };

/** The reviewer's report for the latest round, every dimension passed. */
async function review(dir: string, ctx: Ctx) {
  const { latest } = record(ctx);
  await Deno.mkdir(`${dir}/swamp-extension-review`, { recursive: true });
  await Deno.writeTextFile(
    `${dir}/${latest.file}`,
    JSON.stringify({
      extension: PKG,
      version: latest.version,
      reviewedAt: "2026-11-11T12:00:00Z",
      dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" })),
    }),
  );
}

/** A change to what ships. */
async function fix(dir: string, n: number) {
  const readme = `${dir}/README.md`;
  await Deno.writeTextFile(
    readme,
    `${await Deno.readTextFile(readme)}\nFix ${n}.\n`,
  );
}

Deno.test("round: a change that isn't committed is refused, the reviewer's own files aren't", async () => {
  await withDraft(async ({ dir }, ctx) => {
    await fix(dir, 1);
    await assertRejects(() => round(ctx), Error, "README.md");
    await Deno.writeTextFile(`${dir}/README.md`, "");
    await assertRejects(() => round(ctx), Error, "Commit these");
    assertEquals(record(ctx), undefined);
  });
});

// puddleworks-factory#157: git quotes a path with special characters, and
// names a renamed file twice.
Deno.test("round: a review report that is renamed, or whose name git quotes, isn't a change to commit", async () => {
  await withDraft(async ({ dir, commit }, ctx) => {
    await Deno.mkdir(`${dir}/swamp-extension-review`);
    const report = "x".repeat(200);
    await Deno.writeTextFile(`${dir}/swamp-extension-review/a.json`, report);
    await commit("report");
    await gitIn(
      dir,
      "mv",
      "swamp-extension-review/a.json",
      "swamp-extension-review/b.json",
    );
    await Deno.writeTextFile(
      `${dir}/swamp-extension-review/c \u00e9.json`,
      "{}",
    );
    await round(ctx);
    assertEquals(record(ctx).latest.round, 1);
  });
});

Deno.test("round: a file renamed into the review folder is a change to commit, by its old name", async () => {
  await withDraft(async ({ dir, commit }, ctx) => {
    await Deno.writeTextFile(`${dir}/old notes.md`, "x".repeat(200));
    await Deno.mkdir(`${dir}/swamp-extension-review`);
    await commit("notes");
    await Deno.mkdir(`${dir}/swamp-extension-review`, { recursive: true });
    await gitIn(dir, "mv", "old notes.md", "swamp-extension-review/n.json");
    const error = await assertRejects(() => round(ctx), Error);
    assertStringIncludes(
      error.message,
      "so it reviews a commit: old notes.md.",
    );
    assertEquals(record(ctx), undefined);
  });
});

Deno.test("round: starts a review for an Amp-hosted project", async () => {
  await withDraft(async (_w, ctx) => {
    await round(ctx);
    assertEquals(record(ctx).latest.kind, "review");
    assertEquals(record(ctx).latest.round, 1);
  }, "https://ampcode.com/@puddleworks/behavior-upgrade-check");
});

// cbfc6d1 review F4 (M7): an Amp project has no ci.yml to accept a warning
// in, so every dry-run warning blocks its round.
Deno.test("round: a dry-run warning blocks an Amp project's round", async () => {
  await withDraft(async (w, ctx, registry) => {
    registry.warnings = {
      safety: [{
        ruleId: "deno-command",
        message: "Line 4 uses Deno.Command()",
      }],
    };
    await assertRejects(() => round(ctx), Error, "[deno-command]");
    assertEquals(record(ctx), undefined);
    // Stack review N1: a ci.yml in an Amp checkout is not its contract, so a
    // warning it accepts still blocks.
    await Deno.mkdir(`${w.dir}/.github/workflows`, { recursive: true });
    await Deno.writeTextFile(
      `${w.dir}/.github/workflows/ci.yml`,
      "jobs:\n  publish:\n    uses: puddle-works/puddle-tooling/.github/" +
        "workflows/publish.yml@v0.2.3\n    with:\n" +
        "      accepted-warnings: deno-command\n",
    );
    await w.commit("a ci.yml that accepts the warning");
    await assertRejects(() => round(ctx), Error, "[deno-command]");
    assertEquals(record(ctx), undefined);
  }, "https://ampcode.com/@puddleworks/behavior-upgrade-check");
});

Deno.test("round: every other dry-run warning, and a published version, is fixed before round 1", async () => {
  await withDraft(async (w, ctx, registry) => {
    registry.warnings = {
      safety: [{
        ruleId: "deno-command",
        message: "Line 4 uses Deno.Command()",
      }],
    };
    await assertRejects(() => round(ctx), Error, "[deno-command]");
    assertEquals(record(ctx), undefined);

    // An app accepts a warning on purpose in ci.yml, as publish.sh does.
    const ci = `${w.dir}/.github/workflows/ci.yml`;
    await Deno.writeTextFile(
      ci,
      (await Deno.readTextFile(ci)).replace(
        /^(\s*)dry-run:.*$/m,
        "$&\n$1accepted-warnings: deno-command",
      ),
    );
    await w.commit("accept");
    registry.published = [await versionOf(w.dir)];
    await assertRejects(() => round(ctx), Error, "already exists");
    registry.published = [];
    await round(ctx);
    assertEquals(record(ctx).latest.round, 1);
  });
});

// puddleworks-factory#237: git's own settings in round's environment don't
// point it at another repo, as with result's tie (#235 review F2).
Deno.test("round: GIT_DIR and GIT_WORK_TREE don't point it at another repo", async () => {
  await withDraft(async ({ dir }, ctx) => {
    const head = (await gitIn(dir, "rev-parse", "HEAD")).trim();
    const other = await Deno.makeTempDir({ prefix: "factory-round-other-" });
    await Deno.remove(other);
    assertEquals(
      (await new Deno.Command("cp", { args: ["-a", dir, other] }).output())
        .code,
      0,
    );
    await gitIn(other, "commit", "-q", "--allow-empty", "-m", "another repo");
    Deno.env.set("GIT_DIR", `${other}/.git`);
    Deno.env.set("GIT_WORK_TREE", other);
    try {
      await round(ctx);
    } finally {
      Deno.env.delete("GIT_DIR");
      Deno.env.delete("GIT_WORK_TREE");
      await Deno.remove(other, { recursive: true });
    }
    assertEquals(record(ctx).latest.commit, head);
  });
});

// puddleworks-factory#237, as the stack's L1 test does for result: a folder
// the checkout recheck accepts, inside another repo, isn't read as that repo.
Deno.test("round: a checkout whose .git isn't a repo isn't read as the repo above", async () => {
  await withDraft(async ({ dir }, ctx) => {
    const above = await gitCheckout(REPO, "factory-round-above-");
    try {
      const inner = await folderIn(above.dir, dir);
      await above.commit("above");
      ctx.store.set(NAME, { ...ctx.store.get(NAME)!, targetDir: inner });
      await assertRejects(() => round(ctx), Error, "not a git repository");
      assertEquals(record(ctx), undefined);
    } finally {
      await Deno.remove(above.dir, { recursive: true });
    }
  });
});

// #242 (Y370-Y373 a): git refuses a checkout owned by another user and
// advises a global safe.directory, which Factory's local reads don't read, so
// Factory says what to do instead, naming the checkout by its folder only.
Deno.test("round: a checkout owned by another user is refused in Factory's words, without git's advice or the full path", async () => {
  await withDraft(async ({ dir }, ctx) => {
    const e = await withOtherOwnerGit(() =>
      assertRejects(() => round(ctx), Error, "belongs to another user")
    );
    assertStringIncludes(e.message, dir.split("/").at(-1)!);
    assertStringIncludes(e.message, "clone it again as yourself");
    assertEquals(e.message.includes("safe.directory"), false, e.message);
    assertEquals(e.message.includes(dir), false, e.message);
    assertEquals(record(ctx), undefined);
  });
});

// Follow-up stack review L1: what tiedGit doesn't answer itself goes to the
// product's own local git, so a flow built on it reads a checkout as Factory
// does, ceiling included, not with a plain git that would read the repo above.
Deno.test("tiedGit: other git commands run as the product's local git", async () => {
  const above = await gitCheckout(REPO, "factory-tied-above-");
  const own = await gitCheckout(REPO, "factory-tied-own-");
  try {
    const inner = await folderIn(above.dir, own.dir);
    await above.commit("above");
    const out = await tiedGit({}).runGit(
      ["rev-parse", "--show-toplevel"],
      inner,
    );
    assertEquals(out.code === 0, false, out.stdout);
  } finally {
    await Deno.remove(above.dir, { recursive: true });
    await Deno.remove(own.dir, { recursive: true });
  }
});

// MC-PF3 T2: asking for the round in progress again leaves that round's own
// uncommitted report in place; only an earlier round's is removed (#221).
Deno.test("round: asking for the same round again keeps that round's report", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    await review(w.dir, ctx);
    await fix(w.dir, 1);
    await w.commit("fix 1");
    await round(ctx);
    const two = record(ctx).latest;
    assertEquals(two.round, 2);
    await review(w.dir, ctx);
    const report = await Deno.readTextFile(`${w.dir}/${two.file}`);
    await round(ctx);
    assertEquals(record(ctx).latest.round, 2);
    assertEquals(
      await Deno.readTextFile(`${w.dir}/${two.file}`).catch(() => null),
      report,
      "round 2's own report is kept",
    );
  });
});

Deno.test("round: an earlier round's committed report stays, even edited since", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    const one = record(ctx).latest;
    await review(w.dir, ctx);
    await fix(w.dir, 1);
    await w.commit("fix 1 with round 1's report");
    const path = `${w.dir}/${one.file}`;
    const edited = (await Deno.readTextFile(path)) + "\n";
    await Deno.writeTextFile(path, edited);
    await round(ctx);
    assertEquals(record(ctx).latest.round, 2);
    assertEquals(await Deno.readTextFile(path).catch(() => null), edited);
  });
});

// puddleworks-factory#221: round 1's report is never committed, since the
// fixes change its content hash. round 2 reads it as previous before anything
// removes it, then removes it itself, and an acceptance map committed with the
// fixes counts as changed.
Deno.test("round: round 2 keeps round 1's uncommitted report as previous, then removes it, and lists the acceptance map", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    const one = record(ctx).latest;
    await review(w.dir, ctx);
    const specDir = (ctx.store.get(`review-rounds-${NAME}`) as {
      specDir: string;
    }).specDir;
    const map = `${specDir}/acceptance.json`.replace(`${w.dir}/`, "");
    await Deno.mkdir(`${w.dir}/${specDir.replace(`${w.dir}/`, "")}`, {
      recursive: true,
    });
    await Deno.writeTextFile(`${w.dir}/${map}`, '{"criteria":[]}\n');
    await fix(w.dir, 1);
    // The builder commits the fixes and the map, not round 1's report.
    const report = await Deno.readTextFile(`${w.dir}/${one.file}`);
    await Deno.remove(`${w.dir}/${one.file}`);
    await w.commit("fix 1 with round 1's map");
    await Deno.writeTextFile(`${w.dir}/${one.file}`, report);

    await round(ctx);
    const two = record(ctx).latest;
    assertEquals(two.round, 2);
    assertEquals(
      (two.previous as { version: string; dimensions: unknown[] }).version,
      one.version,
    );
    assertEquals(
      (two.previous as { dimensions: unknown[] }).dimensions.length,
      REVIEW_DIMENSIONS.length,
    );
    assertEquals(two.changed.sort(), [map, "README.md"].sort());
    assertEquals(
      await Deno.stat(`${w.dir}/${one.file}`).then(() => true, () => false),
      false,
      "round 1's uncommitted report is removed",
    );
    // A report that was committed is left alone.
    await review(w.dir, ctx);
    await w.commit("round 2's report");
    await fix(w.dir, 2);
    await w.commit("fix 2");
    await round(ctx);
    assertEquals(
      await Deno.stat(`${w.dir}/${two.file}`).then(() => true, () => false),
      true,
    );
    assertEquals(
      (record(ctx).latest.previous as { version: string }).version,
      two.version,
    );
  });
});

// puddleworks-factory#222: step 7's real run writes the model instance to
// models/ in the checkout. It is ignored, so git add -A leaves it out and round
// isn't stopped by it, while the app's own extensions/models/ still counts.
Deno.test("round: the instance a real run leaves in models/ is ignored, and extensions/models/ is not", async () => {
  await withDraft(async (w, ctx) => {
    const instance = `models/@puddleworks/${NAME}/${NAME}-model.yaml`;
    await Deno.mkdir(`${w.dir}/models/@puddleworks/${NAME}`, {
      recursive: true,
    });
    await Deno.writeTextFile(`${w.dir}/${instance}`, "globalArguments: {}\n");
    const head = await w.commit("after a real run");
    const tracked = await new Deno.Command("git", {
      args: ["-C", w.dir, "ls-files"],
      clearEnv: true,
      env: NO_GLOBAL_GIT,
      stdout: "piped",
    }).output();
    const files = new TextDecoder().decode(tracked.stdout).split("\n");
    assertEquals(files.includes(instance), false, "git add -A leaves it out");
    assertEquals(files.includes(".gitignore"), true);
    assertEquals(
      files.some((f) => f.startsWith("extensions/models/")),
      true,
      "the app's own models are still committed",
    );
    await round(ctx);
    assertEquals(record(ctx).latest.round, 1);
    assertEquals(record(ctx).latest.commit, head);
  });
});

// puddleworks-factory#181: Claude runs up to eight rounds without asking.
Deno.test("round: eight rounds without a yes, then each one more needs it", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    const one = record(ctx).latest;
    assertEquals([one.kind, one.round, one.base, one.granted], [
      "review",
      1,
      null,
      false,
    ]);
    assertEquals(one.skeleton, { extension: PKG, version: one.version });
    await review(w.dir, ctx);

    await fix(w.dir, 1);
    const fixed = await w.commit("fix 1");
    await round(ctx);
    const two = record(ctx).latest;
    assertEquals([two.round, two.base, two.commit], [2, one.commit, fixed]);
    assertEquals(two.changed, ["README.md"]);
    // Round 2 starts from round 1's verdicts.
    assertEquals(
      (two.previous as { dimensions: unknown[] }).dimensions.length,
      REVIEW_DIMENSIONS.length,
    );
    await review(w.dir, ctx);

    for (let n = 2; n < 8; n++) {
      await fix(w.dir, n);
      await w.commit(`fix ${n}`);
      await round(ctx);
      assertEquals([record(ctx).latest.round, record(ctx).latest.granted], [
        n + 1,
        false,
      ]);
      await review(w.dir, ctx);
    }

    await fix(w.dir, 8);
    await w.commit("fix 8");
    await assertRejects(() => round(ctx), Error, "Round 9 would pass");
    assertEquals(record(ctx).rounds.length, 8);
    await round(ctx, { grant: true });
    assertEquals([record(ctx).latest.round, record(ctx).latest.granted], [
      9,
      true,
    ]);

    await fix(w.dir, 9);
    await w.commit("fix 9");
    await assertRejects(() => round(ctx), Error, "Round 10 would pass");
  });
});

Deno.test("round: the same content again is the same round", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    // A change that doesn't ship (a test) keeps the content hash.
    await Deno.writeTextFile(`${w.dir}/extensions/models/x_test.ts`, "");
    await w.commit("test");
    await round(ctx);
    assertEquals(record(ctx).rounds.length, 1);
    assertEquals(record(ctx).latest.round, 1);
  });
});

Deno.test("round: freezes what ships after round 8, as readiness says", async () => {
  await withDraft(async (w, ctx) => {
    await model.methods.visibility.execute(
      model.methods.visibility.arguments.parse({
        name: NAME,
        quality: 100,
        repoVisibility: "private",
        namesFile: NAMES_FILE,
      }),
      ctx,
    );
    for (let n = 1; n <= 8; n++) {
      await fix(w.dir, n);
      await w.commit(`fix ${n}`);
      await round(ctx);
      await review(w.dir, ctx);
    }
    const ready = async () => {
      await model.methods.readiness.execute(
        model.methods.readiness.arguments.parse({
          name: NAME,
          review: record(ctx).latest.file,
        }),
        ctx,
      );
      return ctx.store.get(`readiness-${NAME}`)!;
    };
    const ok = await ready();
    assertEquals(ok.ready, true, String(ok.summary));
    assertStringIncludes(String(ok.summary), "round 8 of 8");

    await fix(w.dir, 9);
    const late = await ready();
    assertEquals(late.ready, false);
    assertStringIncludes(
      (late.blockers as string[]).join("\n"),
      "after round 8, which froze it",
    );
  });
});

/** Write the build result, as the skill does at each step that has one. */
const result = (ctx: Ctx, over: Record<string, unknown> = {}) =>
  model.methods.result.execute(
    model.methods.result.arguments.parse({
      name: NAME,
      buildRef: `draft/${NAME}`,
      ...over,
    }),
    ctx,
  );

/** Publish the reviewed version: commit the report, and record it. */
async function publish(
  w: { dir: string; commit: (m?: string) => Promise<string> },
  ctx: Ctx,
  registry: Registry,
) {
  await review(w.dir, ctx);
  const buildRef = await w.commit("Review for publishing");
  const version = await versionOf(w.dir);
  registry.published = [...(registry.published ?? []), version];
  readyInHand(ctx.store, NAME, version);
  await result(tied(ctx), {
    buildRef,
    publishedVersion: version,
    publishedVisibility: "private",
  });
}

/** Bump the manifest and the behavior to `next`, with a no-op upgrade. */
async function bump(dir: string, next: string, body = "") {
  const old = await versionOf(dir);
  const manifest = `${dir}/manifest.yaml`;
  await Deno.writeTextFile(
    manifest,
    (await Deno.readTextFile(manifest)).replace(
      `version: "${old}"`,
      `version: "${next}"`,
    ),
  );
  await Deno.writeTextFile(
    `${dir}/extensions/models/app.ts`,
    behavior(next, [old, next], body),
  );
}

/**
 * Run `fn`, and say how many factory-carry- copies of the checkout it made
 * and which of them are still there (#245). Only its own are looked at: the
 * temp folder is shared, and another process's copy may be there for a
 * moment.
 */
async function carryCopies(
  fn: () => Promise<unknown>,
): Promise<{ made: number; left: string[] }> {
  const makeTempDir = Deno.makeTempDir;
  const made: string[] = [];
  Deno.makeTempDir = async (options?: Deno.MakeTempOptions) => {
    const dir = await makeTempDir(options);
    if (options?.prefix === "factory-carry-") made.push(dir);
    return dir;
  };
  try {
    await fn();
  } finally {
    Deno.makeTempDir = makeTempDir;
  }
  const left = made.filter((dir) => {
    try {
      Deno.lstatSync(dir);
      return true;
    } catch (e) {
      if (e instanceof Deno.errors.NotFound) return false;
      throw e;
    }
  });
  return { made: made.length, left };
}

Deno.test("round: a change that only bumps the version carries the review over", async () => {
  await withDraft(async (w, ctx, registry) => {
    await round(ctx);
    await publish(w, ctx, registry);
    const reviewed = record(ctx).latest;

    await Deno.writeTextFile(
      `${w.dir}/.github/workflows/extra.yml`,
      "on: {}\n",
    );
    await bump(w.dir, "2099.1.1.1");
    await w.commit("Release 2099.1.1.1");
    // The copy it carried the review from is removed afterwards (#245 F1).
    const copies = await carryCopies(() => round(ctx));
    assertEquals(copies.made > 0, true, "the round made no copy to check");
    assertEquals(copies.left, []);
    const carried = record(ctx).latest;
    assertEquals(carried.kind, "carried");
    assertEquals(carried.round, 0);
    assertEquals(carried.carriedFrom, {
      version: reviewed.version,
      contentHash: reviewed.contentHash,
    });
    assertEquals(record(ctx).rounds.length, 2);
    const report = JSON.parse(
      await Deno.readTextFile(`${w.dir}/${carried.file}`),
    );
    assertEquals(report.version, "2099.1.1.1");
    assertEquals(report.extension, PKG);
    assertEquals(report.dimensions.length, REVIEW_DIMENSIONS.length);
  });
});

// puddleworks-factory#157: the carried report is written like every other
// file, never through a symlink out of the checkout.
Deno.test("round: a carried report isn't written through a symlink", async () => {
  const outside = await Deno.makeTempDir({ prefix: "factory-outside-" });
  try {
    await withDraft(async (w, ctx, registry) => {
      await round(ctx);
      await publish(w, ctx, registry);
      await bump(w.dir, "2099.1.1.1");
      await w.commit("Release 2099.1.1.1");
      const before = record(ctx);
      await Deno.remove(`${w.dir}/swamp-extension-review`, { recursive: true });
      await Deno.symlink(outside, `${w.dir}/swamp-extension-review`);
      await Deno.writeTextFile(
        `${w.dir}/.git/info/exclude`,
        "swamp-extension-review\n",
      );
      await assertRejects(
        () => round(ctx),
        Error,
        "swamp-extension-review in the checkout is a symlink",
      );
      assertEquals([...Deno.readDirSync(outside)], []);
      assertEquals(record(ctx), before);
    });
  } finally {
    await Deno.remove(outside, { recursive: true });
  }
});

// Carrying a review over needs a copy of the checkout. A file that can't be
// copied, such as one a tool left unreadable in an ignored folder, means no
// review is carried: not an OS error, and no copy left in the temp folder.
Deno.test("round: a checkout that can't be copied carries no review, and leaves no copy behind", async () => {
  await withDraft(async (w, ctx, registry) => {
    await round(ctx);
    await publish(w, ctx, registry);
    await Deno.writeTextFile(`${w.dir}/.gitignore`, "cache/\n");
    await bump(w.dir, "2099.1.1.1");
    await w.commit("Release 2099.1.1.1");
    await Deno.mkdir(`${w.dir}/cache`);
    const locked = `${w.dir}/cache/locked`;
    await Deno.writeTextFile(locked, "x");
    await Deno.chmod(locked, 0o000);
    // As root every file can be read, and there is nothing to show.
    const readable = await Deno.readTextFile(locked).then(
      () => true,
      () => false,
    );
    let copies: { made: number; left: string[] };
    try {
      copies = await carryCopies(() => round(ctx));
    } finally {
      await Deno.chmod(locked, 0o600);
    }
    if (!readable) assertEquals(record(ctx).latest.kind === "carried", false);
    assertEquals(copies.made > 0, true, "the round made no copy to check");
    assertEquals(copies.left, []);
  });
});

Deno.test("round: a bump with any other change that ships is a new build's round 1", async () => {
  await withDraft(async (w, ctx, registry) => {
    await round(ctx);
    await fix(w.dir, 1);
    await w.commit("fix 1");
    await round(ctx);
    await publish(w, ctx, registry);

    await bump(w.dir, "2099.1.1.1", "\n    run: {},\n  ");
    await w.commit("Release with a change");
    await round(ctx);
    const next = record(ctx).latest;
    assertEquals([next.kind, next.round, next.base], ["review", 1, null]);
    assertEquals(
      await Deno.stat(`${w.dir}/${next.file}`).then(() => true, () => false),
      false,
    );
  });
});

Deno.test("round: a report already committed for this content needs no round", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    await review(w.dir, ctx);
    await w.commit("Review for publishing");
    // A new instance's record, as on another desk: nothing recorded yet.
    ctx.store.delete(`review-rounds-${NAME}`);
    await round(ctx);
    assertEquals([record(ctx).latest.kind, record(ctx).latest.round], [
      "committed",
      0,
    ]);
  });
});

Deno.test("round: a bump during a build carries the review that a round of the build wrote", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    await review(w.dir, ctx);
    await w.commit("Review for publishing");
    // The version turned out to be taken: only the version moves.
    await bump(w.dir, "2099.1.1.1");
    await w.commit("Release 2099.1.1.1");
    await round(ctx);
    assertEquals(record(ctx).rounds.map((r) => [r.kind, r.round]), [
      ["review", 1],
      ["carried", 0],
    ]);
  });
});

/** Copy the latest round's report to where the content as it is now wants one. */
async function copyReport(dir: string, ctx: Ctx) {
  const from = `${dir}/${record(ctx).latest.file}`;
  const to = `${dir}/${reportFile(PKG, await shipped(dir))}`;
  await Deno.copyFile(from, to);
}

Deno.test("round: a report committed by hand during a build is not a round, and doesn't pass the limit", async () => {
  await withDraft(async (w, ctx) => {
    await round(ctx);
    await review(w.dir, ctx);

    // After round 1 a copied report doesn't stand in for round 2.
    await fix(w.dir, 1);
    await copyReport(w.dir, ctx);
    await w.commit("fix 1, with a report nobody reviewed");
    await round(ctx);
    assertEquals([record(ctx).latest.kind, record(ctx).latest.round], [
      "review",
      2,
    ]);
    await review(w.dir, ctx);

    for (let n = 2; n < 8; n++) {
      await fix(w.dir, n);
      await w.commit(`fix ${n}`);
      await round(ctx);
      await review(w.dir, ctx);
    }

    // After round 8 it doesn't get a change past the limit either.
    await fix(w.dir, 8);
    await w.commit("fix 8");
    await assertRejects(() => round(ctx), Error, "Round 9 would pass");
    await copyReport(w.dir, ctx);
    await w.commit("a report nobody reviewed");
    await assertRejects(() => round(ctx), Error, "Round 9 would pass");
    // Nor is it a review that a bump of the version carries over.
    await bump(w.dir, "2099.1.1.1");
    await w.commit("Release 2099.1.1.1");
    await assertRejects(() => round(ctx), Error, "Round 9 would pass");
    assertEquals(
      record(ctx).rounds.map((r) => [r.kind, r.round]),
      Array.from({ length: 8 }, (_, i) => ["review", i + 1]),
    );
    await round(ctx, { grant: true });
    assertEquals(
      [
        record(ctx).latest.kind,
        record(ctx).latest.round,
        record(ctx).latest.granted,
      ],
      ["review", 9, true],
    );
  });
});

Deno.test("round: a build result written before publishing keeps where the last build ended", async () => {
  await withDraft(async (w, ctx, registry) => {
    await round(ctx);
    await fix(w.dir, 1);
    await w.commit("fix 1");
    await round(ctx);
    await publish(w, ctx, registry);
    const published = await versionOf(w.dir);

    // The next build: its first result has nothing published yet, and so
    // has the one written when the user stops before publishing.
    await bump(w.dir, "2099.1.1.1", "\n    run: {},\n  ");
    await w.commit("Release with a change");
    await result(ctx);
    assertEquals(
      (ctx.store.get(`build-result-${NAME}`) as { published?: unknown })
        .published,
      undefined,
    );
    await round(ctx);
    const one = record(ctx).latest;
    assertEquals([one.kind, one.round, one.base], ["review", 1, null]);
    await review(w.dir, ctx);

    // It has its own eight rounds, and no more without a yes.
    await fix(w.dir, 2);
    await w.commit("fix 2");
    await result(ctx, { pullRequest: `${REPO}/pull/2` });
    await round(ctx);
    assertEquals(record(ctx).latest.round, 2);
    await review(w.dir, ctx);
    for (let n = 3; n <= 8; n++) {
      await fix(w.dir, n);
      await w.commit(`fix ${n}`);
      await round(ctx);
      assertEquals(record(ctx).latest.round, n);
      await review(w.dir, ctx);
    }
    await fix(w.dir, 9);
    await w.commit("fix 9");
    await assertRejects(() => round(ctx), Error, "Round 9 would pass");
    assertEquals(
      (record(ctx) as unknown as { published: string }).published,
      published,
    );
  });
});

Deno.test("round: a publish dry run that fails says what swamp said", async () => {
  await withDraft(async (_w, ctx, registry) => {
    registry.broken =
      "Error: Model file not found: extensions/models/missing.ts\n";
    const e = await assertRejects(() => round(ctx), Error);
    assertStringIncludes(e.message, "swamp extension push exited 1");
    assertStringIncludes(e.message, "Model file not found");
    assertEquals(record(ctx), undefined);
  });
});

// puddleworks-factory#180 (RF3): a publish recorded at a version no round
// reviewed still ends the build, so the next change starts again at round 1.
Deno.test("round: a publish at a version no round reviewed still ends the build's rounds", async () => {
  await withDraft(async (w, ctx, registry) => {
    await round(ctx);
    await review(w.dir, ctx);
    await bump(w.dir, "2099.1.1.1");
    const buildRef = await w.commit("Release 2099.1.1.1");
    registry.published = ["2099.1.1.1"];
    readyInHand(ctx.store, NAME, "2099.1.1.1");
    await result(tied(ctx), {
      buildRef,
      publishedVersion: "2099.1.1.1",
      publishedVisibility: "private",
    });
    assertEquals(record(ctx).rounds.map((r) => r.version), [
      record(ctx).rounds[0].version,
    ]);
    await fix(w.dir, 1);
    await bump(w.dir, "2099.1.1.2");
    await w.commit("Next build");
    await round(ctx);
    const next = record(ctx).latest;
    assertEquals([next.kind, next.round, next.base], ["review", 1, null]);
  });
});

// #161: each part of the `counts` condition, which a committed or carried
// report must meet once a build has a round.

/** A complete, all-pass report written by hand for the content as it is now. */
async function handReport(dir: string) {
  await Deno.mkdir(`${dir}/swamp-extension-review`, { recursive: true });
  await Deno.writeTextFile(
    `${dir}/${reportFile(PKG, await shipped(dir))}`,
    JSON.stringify({
      extension: PKG,
      version: await versionOf(dir),
      reviewedAt: "2026-11-11T12:00:00Z",
      dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" })),
    }),
  );
}

Deno.test("round: a build that backs its change out to a bump carries the published review, though it has had a round", async () => {
  await withDraft(async (w, ctx, registry) => {
    const v0 = await versionOf(w.dir);
    await round(ctx);
    await publish(w, ctx, registry);
    // The next build changes what ships and has its round 1.
    await bump(w.dir, "2099.1.1.1", "\n    run: {},\n  ");
    await w.commit("Release with a change");
    await round(ctx);
    assertEquals([record(ctx).latest.kind, record(ctx).latest.round], [
      "review",
      1,
    ]);
    // Then backs the change out: only the version differs from what was
    // published, so the published review, a recorded round of the last
    // build, is carried.
    await Deno.writeTextFile(
      `${w.dir}/extensions/models/app.ts`,
      behavior("2099.1.1.1", [v0, "2099.1.1.1"]),
    );
    await w.commit("Back the change out");
    await round(ctx);
    assertEquals([record(ctx).latest.kind, record(ctx).latest.round], [
      "carried",
      0,
    ]);
  });
});

Deno.test("round: after a publish, a report committed before the next build's first round counts", async () => {
  await withDraft(async (w, ctx, registry) => {
    await round(ctx);
    await publish(w, ctx, registry);
    await bump(w.dir, "2099.1.1.1", "\n    run: {},\n  ");
    await handReport(w.dir);
    await w.commit("Release with a change, reviewed before any round");
    await round(ctx);
    assertEquals([record(ctx).latest.kind, record(ctx).latest.round], [
      "committed",
      0,
    ]);
  });
});

Deno.test("round: a build whose only round was carried is building, so a hand-committed report doesn't count", async () => {
  await withDraft(async (w, ctx, registry) => {
    await round(ctx);
    await publish(w, ctx, registry);
    await bump(w.dir, "2099.1.1.1");
    await w.commit("Release 2099.1.1.1");
    await round(ctx);
    assertEquals(record(ctx).latest.kind, "carried");
    await fix(w.dir, 1);
    await handReport(w.dir);
    await w.commit("fix 1, with a report nobody reviewed");
    await round(ctx);
    assertEquals([record(ctx).latest.kind, record(ctx).latest.round], [
      "review",
      1,
    ]);
  });
});

// #161: a committed report that `counts` passes over is logged, so the
// caller sees why round starts a review instead of taking it.
Deno.test("round: says in the log when a committed report for this content isn't counted", async () => {
  await withDraft(async (w, ctx) => {
    const logged: string[] = [];
    (ctx.logger as { info: unknown }).info = (
      msg: string,
      props: Record<string, unknown> = {},
    ) => logged.push(msg.replace(/\{(\w+)\}/g, (_, k) => String(props[k])));
    await round(ctx);
    await review(w.dir, ctx);
    await fix(w.dir, 1);
    await handReport(w.dir);
    await w.commit("fix 1, with a report nobody reviewed");
    await round(ctx);
    assertEquals(record(ctx).latest.round, 2);
    const line = logged.find((l) => l.includes("isn't counted"));
    assertEquals(typeof line, "string", logged.join("\n"));
    assertStringIncludes(line!, reportFile(PKG, await shipped(w.dir)));
    assertStringIncludes(line!, "no recorded round");
  });
});

// puddleworks-factory#225: a round of a checkout moved to another spec
// version by hand would be filed for a build the record says is another.
Deno.test("round: a draft record at another spec version than spec/app-spec.json is refused, naming revise", async () => {
  await withDraft(async ({ dir, commit }, ctx) => {
    const v = (version: number) => ({
      url: "https://capture.example/requests/r1",
      version,
      specHash: String(version).repeat(64),
    });
    ctx.store.set(NAME, { ...ctx.store.get(NAME)!, source: v(1) });
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify({ ...JSON.parse(EXAMPLE_TEXT), source: v(2) }),
    );
    await commit("moved to v2 by hand");
    const e = await assertRejects(() => round(ctx), Error);
    assertStringIncludes(e.message, "spec/app-spec.json");
    assertStringIncludes(e.message, "version 2");
    assertStringIncludes(e.message, "@puddleworks/puddleworks-factory-revise");
    assertEquals(record(ctx), undefined);
    // Back at the recorded version, the round goes ahead.
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify({ ...JSON.parse(EXAMPLE_TEXT), source: v(1) }),
    );
    await commit("back to v1");
    await round(ctx);
    assertEquals(record(ctx).latest.round, 1);
  });
});
