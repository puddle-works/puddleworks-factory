/**
 * Tests for a build that reuses an extension Factory didn't build (#183): a
 * recipe written into an existing repo, with no Factory draft. The `reuse`
 * method records what stands in for the draft, and visibility, round and
 * result run from it; readiness is checked by hand on this path for now.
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
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { io, model } from "./draft.ts";
import {
  cleanHistory,
  gitCheckout,
  gitIn,
  NAMES_FILE,
} from "../lib/target_testing.ts";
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
    await call(ctx, "result", {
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

Deno.test("result: on the reuse path, an after-publish check is read from the scratch folder's acceptance map", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await Deno.writeTextFile(
      `${w.sp}/acceptance.json`,
      JSON.stringify({
        criteria: [{ id: "AC1", manual: { after: "publish" } }],
      }),
    );
    await assertRejects(
      () =>
        call(ctx, "result", {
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

Deno.test("readiness: on the reuse path, says it is checked by hand", async () => {
  await withExisting(async (w, ctx) => {
    await reuse(ctx, w);
    await assertRejects(
      () =>
        call(ctx, "readiness", {
          review: "swamp-extension-review/report.json",
        }),
      Error,
      "by hand",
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

Deno.test("visibility, round, result and publication: with neither a draft nor a reuse record, say what to run", async () => {
  await withExisting(async (_w, ctx) => {
    for (
      const [method, args] of [
        ["visibility", {
          quality: 100,
          repoVisibility: "private",
          namesFile: NAMES_FILE,
        }],
        ["round", {}],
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
