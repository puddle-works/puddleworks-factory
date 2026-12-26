/**
 * Tests for a build that reuses an extension Factory didn't build (#183): a
 * recipe written into an existing repo, with no Factory draft. The `reuse`
 * method records what stands in for the draft, and visibility, round,
 * readiness and result run from it.
 *
 * swamp is faked: the publish dry run reports a content hash of the manifest
 * and a review skeleton, as the real CLI does.
 *
 * Run with:
 *   $(swamp doctor extensions --json | jq -r .denoPath) test -A extensions/models/draft_reuse_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { io, model } from "./draft.ts";
import {
  cleanHistory,
  gitCheckout,
  gitIn,
  NAMES_FILE,
  NO_GLOBAL_GIT,
  readyInHand,
  tied,
  withOrigin,
} from "../lib/target_testing.ts";
import { passingTests } from "../lib/evidence_testing.ts";
import { checkGate } from "../lib/gate.ts";
import { checkoutGit } from "../lib/git.ts";
import { mainReader } from "../lib/history.ts";
import type { TestRunner } from "../lib/evidence.ts";
import { REVIEW_DIMENSIONS } from "../lib/readiness.ts";
import type { SwampRun } from "../lib/recipe_check.ts";
import { fakeRegistry, registrySwamp } from "../lib/registry_testing.ts";

/** Every package published up to a far version: these tests are about something else (#161). */
const ANY_REGISTRY = fakeRegistry({ latest: "9999.12.31.1" });

const OUTCOME_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/outcome-spec.v1.example.json", import.meta.url),
);
const OUTCOME = JSON.parse(OUTCOME_TEXT);
const REPO = "https://github.com/example/stock";
const PKG = "@puddleworks/stock";
const NAME = "stock-reorder";
const VERSION = "2026.12.09.1";
const PHRASES: string[] = OUTCOME.specification.recipe.examples.map((
  e: { phrase: string },
) => e.phrase);

/** A recipe workflow answering `pattern`, with `empty` as its empty answer. */
const recipe = (id: string, pattern: string, empty: string) => {
  const tag = {
    id,
    extension: PKG,
    pattern,
    dataName: "result",
    inputs: {},
    each: { path: "items", line: "{name}" },
    template: "Items:\n{lines}",
    empty,
  };
  return `id: ${crypto.randomUUID()}
name: "${PKG}-${id}"
tags:
  puddlerouterRecipe: '${JSON.stringify(tag).replaceAll("'", "''")}'
jobs:
  - name: main
    steps:
      - name: run
        task:
          type: model_method
          modelIdOrName: stock
          methodName: list
          inputs: {}
`;
};

/** The publish dry run: a hash of the manifest and a review skeleton. */
const swamp: SwampRun = async (args, dir) => {
  if (args[1] !== "push") {
    return { code: 1, stdout: "", stderr: `not faked: ${args}` };
  }
  const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
  const bytes = new TextEncoder().encode(manifest);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return {
    code: 0,
    stdout: JSON.stringify({
      contentHash: Array.from(hash, (b) => b.toString(16).padStart(2, "0"))
        .join(""),
      registryChecks: [],
      warnings: {
        review: [{
          ruleId: "adversarial-review-report",
          skeleton: { extension: PKG, version: VERSION },
        }],
      },
    }),
    stderr: "",
  };
};

function makeContext() {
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
    runSwamp: registrySwamp(ANY_REGISTRY, swamp),
    store,
  };
}

type Ctx = ReturnType<typeof makeContext>;

/**
 * An existing extension's repo that Factory didn't build: no spec/, no
 * Makefile, a home path in an old note, and on a branch the new recipe
 * committed. `sp` is the run's scratch folder, outside the checkout.
 */
async function withExisting(
  fn: (w: { dir: string; sp: string; outcome: string }, ctx: Ctx) => Promise<
    void
  >,
) {
  const w = await gitCheckout(REPO, "factory-reuse-");
  const sp = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-reuse-sp-" }),
  );
  try {
    await Deno.mkdir(`${w.dir}/workflows`);
    await Deno.mkdir(`${w.dir}/docs`);
    const manifest = (files: string[]) =>
      `manifestVersion: 1\nname: "${PKG}"\nversion: "${VERSION}"\n` +
      `description: "Stock levels"\nrepository: "${REPO}"\nlicense: MIT\n` +
      `labels:\n  - puddlerouter-recipe\nworkflows:\n${
        files.map((f) => `  - ${f}\n`).join("")
      }`;
    await Deno.writeTextFile(
      `${w.dir}/workflows/workflow-levels.yaml`,
      recipe("stock-levels", "^stock levels$", "No stock."),
    );
    await Deno.writeTextFile(
      `${w.dir}/manifest.yaml`,
      manifest(["workflow-levels.yaml"]),
    );
    await Deno.writeTextFile(`${w.dir}/README.md`, "# Stock\n");
    await Deno.writeTextFile(`${w.dir}/LICENSE`, "MIT License\n");
    // Already there before this build, in a file it doesn't touch.
    await Deno.writeTextFile(
      `${w.dir}/docs/notes.md`,
      "Kept in /Users/alice/stock-notes.\n",
    );
    await w.commit("stock");
    await gitIn(w.dir, "update-ref", "refs/remotes/origin/main", "HEAD");
    await gitIn(w.dir, "switch", "-q", "-c", "reuse/stock-reorder");
    await Deno.writeTextFile(
      `${w.dir}/workflows/workflow-reorder.yaml`,
      recipe(
        "stock-reorder",
        "^what (needs reordering this week|should I reorder)$",
        OUTCOME.specification.recipe.whenEmpty,
      ),
    );
    await Deno.writeTextFile(
      `${w.dir}/manifest.yaml`,
      manifest(["workflow-levels.yaml", "workflow-reorder.yaml"]),
    );
    await w.commit("reorder recipe");
    const outcome = `${sp}/outcome.json`;
    await Deno.writeTextFile(outcome, OUTCOME_TEXT);
    await fn({ dir: w.dir, sp, outcome }, makeContext());
  } finally {
    await Deno.remove(w.dir, { recursive: true });
    await Deno.remove(sp, { recursive: true });
  }
}

const reuseArgs = (
  w: { dir: string; sp: string; outcome: string },
  over: Record<string, unknown> = {},
) => ({
  name: NAME,
  verdict: "recipe-in-our-extension",
  extension: PKG,
  entryPointRef: `${PKG}-stock-reorder`,
  repository: REPO,
  targetDir: w.dir,
  outcomeSpec: w.outcome,
  specDir: w.sp,
  ...over,
});

const reuse = async (
  ctx: Ctx,
  w: { dir: string; sp: string; outcome: string },
  over: Record<string, unknown> = {},
) =>
  await model.methods.reuse.execute(
    model.methods.reuse.arguments.parse(reuseArgs(w, over)),
    ctx,
  );

const call = (ctx: Ctx, method: string, args: Record<string, unknown>) => {
  // deno-lint-ignore no-explicit-any
  const m = (model.methods as any)[method];
  return m.execute(m.arguments.parse({ name: NAME, ...args }), ctx);
};

Deno.test("reuse: records what stands in for the draft, and copies the outcome spec to the scratch folder", async () => {
  await withExisting(async (w, ctx) => {
    const asked = structuredClone(OUTCOME);
    asked.openQuestions = [{
      question: "Which day?",
      askedBy: "Sam Okafor",
      askedAt: "2026-10-08T09:00:00.000Z",
    }];
    await Deno.writeTextFile(w.outcome, JSON.stringify(asked));
    await reuse(ctx, w);
    const record = ctx.store.get(`reuse-${NAME}`)!;
    assertEquals(record.extension, PKG);
    assertEquals(record.entryPointRef, `${PKG}-stock-reorder`);
    assertEquals(record.verdict, "recipe-in-our-extension");
    assertEquals(record.repository, REPO);
    assertEquals(record.targetDir, w.dir);
    assertEquals(record.specDir, w.sp);
    assertEquals(record.request, OUTCOME.request.id);
    assertEquals(record.source, {
      url: OUTCOME.request.url,
      version: 1,
      specHash: OUTCOME.agreement.specHash,
    });
    // The agreed spec, without email addresses, where the reviewer reads it.
    const copy = await Deno.readTextFile(`${w.sp}/outcome-spec.v1.json`);
    assertEquals(copy.includes("priya@example.com"), false);
    // #233 (ADR 0030): the request's own words stay on its page, and the
    // asker is named by role.
    const kept = JSON.parse(copy);
    assertEquals(
      [kept.request.initialDescription, kept.request.currentProcess],
      ["(on the request's page)", "(on the request's page)"],
    );
    assertEquals(kept.openQuestions[0].askedBy, "Participant");
    assertEquals(copy.includes("Sam Okafor"), false);
    assertEquals(
      JSON.parse(copy).agreement.specHash,
      OUTCOME.agreement.specHash,
    );
    // Nothing is written into the repo Factory didn't build.
    assertEquals(await gitIn(w.dir, "status", "--porcelain"), "");
  });
});

Deno.test("reuse: the name latest, which swamp keeps, is refused and nothing is recorded", async () => {
  await withExisting(async (w, ctx) => {
    await assertRejects(
      () => reuse(ctx, w, { name: "latest" }),
      Error,
      "swamp keeps for itself",
    );
    assertEquals([...ctx.store.keys()], []);
    await assertRejects(() => Deno.stat(`${w.sp}/outcome-spec.v1.json`));
  });
});

Deno.test("reuse: written once, in a scratch folder outside the checkout", async () => {
  await withExisting(async (w, ctx) => {
    await assertRejects(
      () => reuse(ctx, w, { specDir: `${w.dir}/spec` }),
      Error,
      "outside the checkout",
    );
    await assertRejects(
      () => reuse(ctx, w, { verdict: "build-functionality" }),
    );
    assertEquals(ctx.store.has(`reuse-${NAME}`), false);
    await reuse(ctx, w);
    const first = ctx.store.get(`reuse-${NAME}`);
    // The same again changes nothing; anything else is refused.
    await reuse(ctx, w);
    assertEquals(ctx.store.get(`reuse-${NAME}`), first);
    await assertRejects(
      () => reuse(ctx, w, { extension: "@puddleworks/other" }),
      Error,
      "already",
    );
    assertEquals(ctx.store.get(`reuse-${NAME}`), first);
  });
});

Deno.test("reuse: refuses a name an app Factory built already has", async () => {
  await withExisting(async (w, ctx) => {
    ctx.store.set(NAME, { name: NAME });
    await assertRejects(() => reuse(ctx, w), Error, "draft");
    assertEquals(ctx.store.has(`reuse-${NAME}`), false);
  });
});

Deno.test("visibility: runs from the reuse record, on the whole repo", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await call(ctx, "visibility", {
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    });
    const record = ctx.store.get(`visibility-${NAME}`) as {
      targetDir: string;
      findings: Array<{ file: string }>;
    };
    assertEquals(record.targetDir, w.dir);
    // A problem that was there before this build is found too.
    assertEquals(
      record.findings.some((f) => f.file === "docs/notes.md"),
      true,
      JSON.stringify(record.findings),
    );
  });
});

Deno.test("round: records a review round from the reuse record, with the scratch folder as specDir", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await call(ctx, "round", {});
    const record = ctx.store.get(`review-rounds-${NAME}`) as {
      specDir: string;
      rounds: Array<{ kind: string; round: number; version: string }>;
      latest: { skeleton: unknown; commit: string };
    };
    assertEquals(record.specDir, w.sp);
    assertEquals(record.rounds.map((r) => [r.kind, r.round, r.version]), [[
      "review",
      1,
      VERSION,
    ]]);
    assertEquals(record.latest.skeleton, { extension: PKG, version: VERSION });
    assertEquals(
      record.latest.commit,
      (await gitIn(w.dir, "rev-parse", "HEAD")).trim(),
    );
  });
});

Deno.test("result: writes the build result from the reuse record", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await call(ctx, "round", {});
    await Deno.writeTextFile(
      `${w.sp}/acceptance.json`,
      JSON.stringify({ criteria: [] }),
    );
    const head = (await gitIn(w.dir, "rev-parse", "HEAD")).trim();
    readyInHand(ctx.store, NAME, VERSION);
    await call(tied(ctx), "result", {
      buildRef: head,
      pullRequest: `${REPO}/pull/7`,
      publishedVersion: VERSION,
      publishedVisibility: "private",
      examples: PHRASES.map((phrase) => ({ phrase, passed: true })),
      out: `${w.sp}/${NAME}.build-result.json`,
    });
    const result = ctx.store.get(`build-result-${NAME}`)!;
    assertEquals(result.name, NAME);
    assertEquals(result.extension, PKG);
    assertEquals(result.entryPointRef, `${PKG}-stock-reorder`);
    assertEquals(result.repository, REPO);
    assertEquals(result.buildRef, head);
    assertEquals(result.source, {
      url: OUTCOME.request.url,
      version: 1,
      specHash: OUTCOME.agreement.specHash,
    });
    assertEquals(result.published, { version: VERSION, visibility: "private" });
    // Only the recipe that answers the agreed phrases, not the repo's others.
    assertEquals(result.recipe, {
      id: "stock-reorder",
      phrases: PHRASES,
      empty: OUTCOME.specification.recipe.whenEmpty,
    });
    assertEquals("appDefinition" in result, false);
    assertEquals(
      JSON.parse(
        await Deno.readTextFile(`${w.sp}/${NAME}.build-result.json`),
      ).extension,
      PKG,
    );
    // Publishing ends the build's rounds, as for an app Factory built.
    assertEquals(
      (ctx.store.get(`review-rounds-${NAME}`) as { published: string })
        .published,
      VERSION,
    );
  });
});

Deno.test("result: on the reuse path, a version that isn't the one readiness found ready is refused", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await Deno.writeTextFile(
      `${w.sp}/acceptance.json`,
      JSON.stringify({ criteria: [] }),
    );
    readyInHand(ctx.store, NAME, VERSION);
    // An older version swamp would stand behind, so only the build's own
    // version refuses it.
    await assertRejects(
      () =>
        call(tied(ctx), "result", {
          buildRef: "reuse/stock-reorder",
          publishedVersion: "2026.01.01.1",
          publishedVisibility: "private",
        }),
      Error,
      `publishedVersion 2026.01.01.1 is not the version this build is (${VERSION}, which readiness checked)`,
    );
    assertEquals(ctx.store.has(`build-result-${NAME}`), false);
  });
});

// A replacement checkout stands in for one that has gone, as after a merge.
// adb5274 review P1: its origin alone doesn't say what it holds, so it must be
// a clean checkout of the very commit the result names.
Deno.test("result: a replacement checkout must match the reuse repository, at the commit named, clean", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    ctx.store.get(`reuse-${NAME}`)!.targetDir = `${w.dir}/removed`;
    const head = (await gitIn(w.dir, "rev-parse", "HEAD")).trim();
    const before = (await gitIn(w.dir, "rev-parse", "HEAD~1")).trim();
    const refuses = async (args: Record<string, unknown>, says: string) => {
      await assertRejects(() => call(ctx, "result", args), Error, says);
      assertEquals(ctx.store.has(`build-result-${NAME}`), false);
    };
    // A branch can move: the commit must be named.
    await refuses(
      { buildRef: "reuse/stock-reorder", targetDir: w.dir },
      "buildRef must be the full commit",
    );
    // Another commit than the one checked out.
    await refuses(
      { buildRef: before, targetDir: w.dir },
      `has ${head} checked out, not ${before}`,
    );
    // The right commit, but files changed since.
    await Deno.writeTextFile(`${w.dir}/README.md`, "# Stock, edited\n");
    await refuses({ buildRef: head, targetDir: w.dir }, "uncommitted");
    await gitIn(w.dir, "checkout", "--", "README.md");
    await Deno.writeTextFile(`${w.dir}/workflows/extra.yaml`, "x: 1\n");
    await refuses({ buildRef: head, targetDir: w.dir }, "uncommitted");
    await Deno.remove(`${w.dir}/workflows/extra.yaml`);
    // Another repo.
    await gitIn(
      w.dir,
      "remote",
      "set-url",
      "origin",
      "https://github.com/example/other",
    );
    await refuses({ buildRef: head, targetDir: w.dir }, "not example/stock");
    await gitIn(w.dir, "remote", "set-url", "origin", REPO);
    await call(ctx, "result", { buildRef: head, targetDir: w.dir });
    const result = ctx.store.get(`build-result-${NAME}`)!;
    assertEquals(result.repository, REPO);
    assertEquals(result.buildRef, head);
  });
});

// puddleworks-factory#237: git's own settings in the environment don't make
// the replacement checkout's check read another repo.
Deno.test("result: GIT_DIR and GIT_WORK_TREE don't point the replacement checkout's check at another repo", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    ctx.store.get(`reuse-${NAME}`)!.targetDir = `${w.dir}/removed`;
    const head = (await gitIn(w.dir, "rev-parse", "HEAD")).trim();
    const other = await Deno.makeTempDir({ prefix: "factory-reuse-other-" });
    await Deno.remove(other);
    assertEquals(
      (await new Deno.Command("cp", { args: ["-a", w.dir, other] }).output())
        .code,
      0,
    );
    await gitIn(other, "commit", "-q", "--allow-empty", "-m", "another repo");
    Deno.env.set("GIT_DIR", `${other}/.git`);
    Deno.env.set("GIT_WORK_TREE", other);
    try {
      await call(ctx, "result", { buildRef: head, targetDir: w.dir });
    } finally {
      Deno.env.delete("GIT_DIR");
      Deno.env.delete("GIT_WORK_TREE");
      await Deno.remove(other, { recursive: true });
    }
    assertEquals(ctx.store.get(`build-result-${NAME}`)!.buildRef, head);
  });
});

Deno.test("result: on the reuse path, an after-publish check is read from the scratch folder's acceptance map", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await Deno.writeTextFile(
      `${w.sp}/acceptance.json`,
      JSON.stringify({
        criteria: [{ id: "AC1", manual: { after: "publish" } }],
      }),
    );
    readyInHand(ctx.store, NAME, VERSION);
    await assertRejects(
      () =>
        call(tied(ctx), "result", {
          buildRef: "reuse/stock-reorder",
          publishedVersion: VERSION,
          publishedVisibility: "private",
        }),
      Error,
      `${w.sp}/acceptance.json`,
    );
    assertEquals(ctx.store.has(`build-result-${NAME}`), false);
  });
});

/**
 * swamp for readiness: the publish dry run as above, a quality score with the
 * same content hash, and the recipe engine, which matches the checkout's
 * recipes as the real one does. The type describe that reads an app
 * definition is not faked, so asking for it fails.
 */
const readinessSwamp = (missing: string[] = []): SwampRun => {
  const recipes = async (dir: string) =>
    (parseYaml(await Deno.readTextFile(`${dir}/puddlerouter.yaml`)) as {
      recipes: Array<{ id: string; pattern: string }>;
    }).recipes;
  const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
  const gives = (attributes: unknown) =>
    ok(JSON.stringify({ dataArtifacts: [{ attributes }] }));
  return async (args, dir) => {
    const at = args.slice(0, 2).join(" ");
    if (at === "extension push") return await swamp(args, dir);
    if (at === "extension quality") {
      const push = await swamp(["extension", "push"], dir);
      return ok(JSON.stringify({
        cacheHash: JSON.parse(push.stdout).contentHash,
        grade: "B",
        rubricVersion: 6,
        earnedPoints: 14 - missing.length,
        maxClientEarnablePoints: 14,
        gateFailures: [],
        factors: missing.map((id) => ({ id, status: "missing" })),
      }));
    }
    if (["repo init", "extension pull", "behavior create"].includes(at)) {
      return ok("{}");
    }
    if (args[3] === "match") {
      const text = args.find((a) => a.startsWith("text="))!.slice(5);
      const hit = (await recipes(dir)).find((r) =>
        new RegExp(`^(?:${r.pattern})$`, "i").test(text)
      );
      return gives(
        hit
          ? { matched: true, recipeId: hit.id, captures: [] }
          : { matched: false },
      );
    }
    if (args[3] === "execute") return gives({ ok: true });
    return { code: 1, stdout: "", stderr: `not faked: ${args}` };
  };
};

/** The criteria of the agreed outcome spec, each mapped to the repo's test. */
const MAPPED = {
  criteria: OUTCOME.specification.acceptanceCriteria.map((
    c: { id: string },
  ) => ({ id: c.id, tests: ["lists stock"] })),
};

/**
 * A reuse build as @puddleworks/capture's would be: tests of its own, no app
 * definition and no Makefile, and everything a build does up to readiness.
 * `before` changes the repo or scratch folder first, and what it leaves in
 * the repo is committed.
 */
async function withReviewedReuse(
  fn: (
    w: { dir: string; sp: string },
    check: (
      over?: { runTests?: TestRunner; missing?: string[] },
    ) => Promise<Record<string, unknown>>,
    ctx: Ctx,
  ) => Promise<void>,
  before: (w: { dir: string; sp: string }) => Promise<void> = async () => {},
) {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await Deno.remove(`${w.dir}/docs`, { recursive: true });
    await Deno.mkdir(`${w.dir}/extensions/models`, { recursive: true });
    await Deno.writeTextFile(
      `${w.dir}/extensions/models/stock_test.ts`,
      'Deno.test("lists stock", () => {});\n',
    );
    await Deno.writeTextFile(
      `${w.sp}/acceptance.json`,
      JSON.stringify(MAPPED),
    );
    await before(w);
    await gitIn(w.dir, "add", "-A");
    await gitIn(w.dir, "commit", "-qm", "ready for review");
    await call(ctx, "visibility", {
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    });
    await call(ctx, "round", {});
    const { file } = (ctx.store.get(`review-rounds-${NAME}`) as {
      latest: { file: string };
    }).latest;
    await Deno.mkdir(`${w.dir}/swamp-extension-review`, { recursive: true });
    await Deno.writeTextFile(
      `${w.dir}/${file}`,
      JSON.stringify({
        extension: PKG,
        version: VERSION,
        reviewedAt: "2026-12-09T16:00:00Z",
        dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" })),
      }),
    );
    const check = async (
      { runTests = passingTests, missing }: {
        runTests?: TestRunner;
        missing?: string[];
      } = {},
    ) => {
      await call(
        { ...ctx, runSwamp: readinessSwamp(missing), runTests } as Ctx,
        "readiness",
        { review: file, pullRequest: `${REPO}/pull/7` },
      );
      return ctx.store.get(`readiness-${NAME}`)!;
    };
    await fn(w, check, ctx);
  });
}

// RU5 (c): every check that applies to any repo runs, and the two that need
// what Factory gives its own apps are named, not left out quietly (#197).
Deno.test("readiness: a reuse build in a repo with no app definition and no Makefile is ready, and names them as not applicable", async () => {
  await withReviewedReuse(async (w, check) => {
    const data = await check();
    assertEquals(data.blockers, []);
    assertEquals(data.ready, true);
    assertEquals(data.package, PKG);
    assertEquals(data.targetDir, w.dir);
    assertEquals(data.notApplicable, [
      "app definition",
      "builder profile",
      "Makefile targets",
    ]);
    const summary = String(data.summary);
    assertStringIncludes(
      summary,
      "Not applicable, since Factory didn't build this repo: app definition, builder profile, Makefile targets",
    );
    // The criteria and phrases are the agreed ones, from the scratch folder.
    assertEquals(
      (data.criteria as Array<{ id: string; ok: boolean }>)
        .map((c) => [c.id, c.ok]),
      MAPPED.criteria.map((c: { id: string }) => [c.id, true]),
    );
    assertEquals(
      (data.examples as Array<{ phrase: string; passed: boolean }>)
        .map((e) => [e.phrase, e.passed]),
      PHRASES.map((p) => [p, true]),
    );
    // The summary goes into the pull request, so it doesn't name the folder.
    assertEquals(JSON.stringify(data).includes(w.sp), false);
    assertStringIncludes(summary, "specDir/outcome-spec.v1.json");
  });
});

Deno.test("readiness: on the reuse path, each check that applies to any repo still blocks", async () => {
  const blocks = async (
    want: string,
    { before, after, over }: {
      before?: (w: { dir: string; sp: string }) => Promise<void>;
      after?: (w: { dir: string; sp: string }, ctx: Ctx) => Promise<void>;
      over?: { runTests?: TestRunner; missing?: string[] };
    },
  ) =>
    await withReviewedReuse(async (w, check, ctx) => {
      await after?.(w, ctx);
      const data = await check(over);
      const blockers = data.blockers as string[];
      assertEquals(data.ready, false, want);
      assertEquals(
        blockers.some((b) => b.includes(want)),
        true,
        `${want}: ${JSON.stringify(blockers)}`,
      );
      assertEquals(
        JSON.stringify(blockers).includes("app-definition"),
        false,
      );
    }, before);

  await blocks("client points; earn has-readme", {
    over: { missing: ["has-readme"] },
  });
  await blocks('1 test failed: "lists stock"', {
    over: {
      runTests: () =>
        Promise.resolve({ tests: [{ name: "lists stock", passed: false }] }),
    },
  });
  await blocks("The app's tests could not be run", {
    over: { runTests: () => Promise.resolve({ tests: null }) },
  });
  await blocks("required checks failed (internal-details)", {
    before: (w) =>
      Deno.writeTextFile(`${w.dir}/NOTES.md`, "Kept in /Users/alice/stock.\n"),
  });
  await blocks("The visibility check has not run", {
    after: (_w, ctx) => {
      ctx.store.delete(`visibility-${NAME}`);
      return Promise.resolve();
    },
  });
  await blocks("is checked out now: run it again", {
    after: (_w, ctx) => {
      ctx.readHistory = async () => ({
        ...await cleanHistory(),
        head: "b".repeat(40),
      });
      return Promise.resolve();
    },
  });
  await blocks("Review issue, logging-quality", {
    after: async (w, ctx) => {
      const { file } = (ctx.store.get(`review-rounds-${NAME}`) as {
        latest: { file: string };
      }).latest;
      const report = JSON.parse(await Deno.readTextFile(`${w.dir}/${file}`));
      report.dimensions.find((d: { id: string }) => d.id === "logging-quality")
        .verdict = "issue";
      await Deno.writeTextFile(`${w.dir}/${file}`, JSON.stringify(report));
    },
  });
  await blocks("No review round is recorded", {
    after: (_w, ctx) => {
      ctx.store.delete(`review-rounds-${NAME}`);
      return Promise.resolve();
    },
  });
  await blocks("There is no specDir/acceptance.json", {
    after: (w) => Deno.remove(`${w.sp}/acceptance.json`),
  });
  // With no spec there would be no criteria and no phrases to fail.
  await blocks("specDir/outcome-spec.v1.json", {
    after: (w) => Deno.remove(`${w.sp}/outcome-spec.v1.json`),
  });
  await blocks("The recipe does not answer", {
    before: async (w) => {
      const path = `${w.dir}/workflows/workflow-reorder.yaml`;
      await Deno.writeTextFile(
        path,
        (await Deno.readTextFile(path)).replace("|should I reorder", ""),
      );
    },
  });
  await blocks("still has TODO(draft)", {
    before: (w) =>
      Deno.writeTextFile(
        `${w.dir}/extensions/models/stock.ts`,
        "// TODO(draft): implement.\n",
      ),
  });
});

// The recipe can be written into a repo that keeps its own requests' specs:
// their phrases must go on working (#168).
Deno.test("readiness: on the reuse path, a phrase another request in the repo agreed is checked too", async () => {
  await withReviewedReuse(async (_w, check) => {
    const data = await check();
    assertEquals(data.ready, false);
    assertStringIncludes(
      (data.blockers as string[]).join("\n"),
      '"how much stock", agreed for the request in spec/requests/req-old',
    );
  }, async (w) => {
    await Deno.mkdir(`${w.dir}/spec/requests/req-old`, { recursive: true });
    await Deno.writeTextFile(
      `${w.dir}/spec/requests/req-old/outcome-spec.v1.json`,
      JSON.stringify({
        specification: {
          version: 1,
          acceptanceCriteria: [{ id: "OLD1", text: "Another request's" }],
          recipe: { examples: [{ phrase: "how much stock" }] },
        },
      }),
    );
  });
});

// Step 12 saves the request's newest export in the scratch folder, addresses
// and all, to see whether it changed. The build is of the version recorded.
Deno.test("readiness: on the reuse path, only the outcome spec version recorded is read", async () => {
  await withReviewedReuse(async (w, check) => {
    const newer = structuredClone(OUTCOME);
    newer.specification.version = 2;
    newer.specification.acceptanceCriteria = [{ id: "NEW1", text: "Newer" }];
    await Deno.writeTextFile(
      `${w.sp}/outcome-spec.latest.json`,
      JSON.stringify(newer),
    );
    const data = await check();
    assertEquals(data.ready, true, String(data.summary));
    assertEquals(JSON.stringify(data).includes("NEW1"), false);
  });
});

Deno.test("result: on the reuse path, the examples are what readiness found", async () => {
  await withReviewedReuse(async (_w, check, ctx) => {
    await check();
    await call(ctx, "result", { buildRef: "reuse/stock-reorder" });
    assertEquals(
      (ctx.store.get(`build-result-${NAME}`)!.examples as Array<
        { phrase: string; passed: boolean }
      >).map((e) => [e.phrase, e.passed]),
      PHRASES.map((p) => [p, true]),
    );
  });
});

Deno.test("publication: runs from the reuse record, on the package the recipe went into", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    const asked: string[] = [];
    const fetched: string[] = [];
    using _fetch = stub(io, "fetch", (url) => {
      fetched.push(String(url));
      return Promise.resolve(new Response("{}", { status: 404 }));
    });
    const run: SwampRun = (args, dir) => {
      asked.push(`${args.join(" ")} in ${dir}`);
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ before: "private", after: "private" }),
        stderr: "",
      });
    };
    await call({ ...ctx, runSwamp: run }, "publication", {
      decision: "private",
    });
    assertEquals(asked, [
      `extension visibility ${PKG} --json in ${w.dir}`,
    ]);
    assertEquals(fetched.length, 1);
    assertStringIncludes(fetched[0], PKG);
    const record = ctx.store.get(`publication-${NAME}`) as {
      extension: string;
      decision: string;
      problems: string[];
    };
    assertEquals(record.extension, PKG);
    assertEquals(record.decision, "private");
    assertEquals(record.problems, []);
  });
});

Deno.test("visibility, round, readiness, result and publication: with neither a draft nor a reuse record, say what to run", async () => {
  await withExisting(async (_w, ctx) => {
    for (
      const [method, args] of [
        ["visibility", {
          quality: 100,
          repoVisibility: "private",
          namesFile: NAMES_FILE,
        }],
        ["round", {}],
        ["readiness", { review: "report.json" }],
        ["result", { buildRef: "main" }],
        ["publication", { decision: "private" }],
      ] as const
    ) {
      const e = await assertRejects(() => call(ctx, method, args));
      assertStringIncludes((e as Error).message, `No draft of "${NAME}"`);
      assertStringIncludes(
        (e as Error).message,
        "@puddleworks/puddleworks-factory-reuse",
      );
    }
  });
});

Deno.test("check draft-rendered: passes with a reuse record and no draft", async () => {
  const check = model.checks["draft-rendered"];
  const result = await check.execute({
    modelType: "@puddleworks/puddleworks-factory",
    modelId: "m",
    methodName: "round",
    dataRepository: {
      findAllForModel: () =>
        Promise.resolve([{ name: `reuse-${NAME}` }, {
          name: `visibility-${NAME}`,
        }]),
    },
    // deno-lint-ignore no-explicit-any
  } as any);
  assertEquals(result, { pass: true });
});

// The reuse path counts rounds as an app Factory built does: up to eight,
// and a ninth only with the user's yes (#181).
Deno.test("round: on the reuse path, a ninth round needs grant=true", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    const change = async (n: number) => {
      const path = `${w.dir}/manifest.yaml`;
      const text = await Deno.readTextFile(path);
      await Deno.writeTextFile(
        path,
        text.replace(/^description: .*$/m, `description: "Stock levels ${n}"`),
      );
      await gitIn(w.dir, "commit", "-qam", `change ${n}`);
    };
    for (let n = 1; n <= 8; n++) {
      if (n > 1) await change(n);
      await call(ctx, "round", {});
    }
    await change(9);
    await assertRejects(() => call(ctx, "round", {}));
    await call(ctx, "round", { grant: true });
    const record = ctx.store.get(`review-rounds-${NAME}`) as {
      rounds: Array<{ round: number; granted: boolean }>;
    };
    assertEquals(record.rounds.map((r) => r.round), [
      1,
      2,
      3,
      4,
      5,
      6,
      7,
      8,
      9,
    ]);
    assertEquals(record.rounds[8].granted, true);
  });
});

Deno.test("reuse: takes a package name with more than two parts", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w, {
      extension: "@swamp/aws/ec2",
      entryPointRef: "@swamp/aws/ec2-stock-reorder",
    });
    assertEquals(ctx.store.get(`reuse-${NAME}`)!.extension, "@swamp/aws/ec2");
  });
});

// Request 312, AC2: the gate, with Factory's real visibility and readiness
// behind its swamp commands, on a build with a reuse record and no draft.
Deno.test("gate AC2: a reuse build with no draft is assessed, and is ready", async () => {
  await withReviewedReuse(async (w, _check, ctx) => {
    await gitIn(w.dir, "add", "-A");
    await gitIn(w.dir, "commit", "-qm", "the review report");
    const head = (await gitIn(w.dir, "rev-parse", "HEAD")).trim();
    const origin = await withOrigin(w.dir, REPO);
    try {
      await gitIn(
        w.dir,
        "push",
        "-q",
        "origin",
        "refs/remotes/origin/main:refs/heads/main",
      );
      assertEquals(ctx.store.has(NAME), false, "no draft");
      const real = readinessSwamp();
      const ran: string[] = [];
      const out = (value: unknown) => ({
        code: 0,
        stdout: JSON.stringify(value),
        stderr: "",
      });
      const swampFor: SwampRun = async (args, dir) => {
        if (args[0] === "data") {
          const name = /name == "([^"]+)"/.exec(args[2])![1];
          const held = ctx.store.get(name);
          return out({ results: held ? [held] : [] });
        }
        if (args[0] === "extension") {
          const { stdout } = await real(args, dir);
          return out({ ...JSON.parse(stdout), percentage: 100 });
        }
        const method = args[2].split("-").at(-1)!;
        ran.push(method);
        const inputs = Object.fromEntries(
          args.filter((_, i) => args[i - 1] === "--input").map((a) => {
            const [key, ...value] = a.split("=");
            const text = value.join("=");
            return [key, /uality$/.test(key) ? Number(text) : text];
          }),
        );
        await call(
          {
            ...ctx,
            runSwamp: real,
            runTests: passingTests,
            readHistory: async () => ({ ...await cleanHistory(), head }),
          } as Ctx,
          method,
          inputs,
        );
        return out({ status: "succeeded" });
      };
      const answer = await checkGate(
        { app: NAME, commit: head },
        {
          factoryRepo: "/records",
          ownRepo: "/records",
          captureSpec: "capture-spec-model",
        },
        {
          swamp: swampFor,
          gh: () => Promise.resolve(out({ visibility: "PRIVATE" })),
          git: checkoutGit,
          main: mainReader({ env: NO_GLOBAL_GIT }),
          now: () => new Date(),
        },
      );
      assertEquals(answer.blockers, []);
      assertEquals(answer.ready, true);
      assertEquals(answer.commit, head);
      assertEquals(answer.package, PKG);
      assertEquals(ran, ["visibility", "readiness"]);
    } finally {
      await Deno.remove(origin, { recursive: true });
    }
  });
});
