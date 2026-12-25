/**
 * Acceptance tests for puddleworks-factory#225 part 2: bringing an app's
 * records back to ready after a publish (ADR 0029).
 *
 * Each test starts from an app published at P through the real steps
 * (render, visibility, round, the review, readiness, result), on a real git
 * checkout. Then spec/ is moved to version 2 of the outcome spec by hand, as
 * in the issue: the draft record and the build result still name version 1.
 * spec/ doesn't ship, so the content hash is still P's.
 *
 * The tests check outcomes through the public steps, not which step does the
 * work, so they hold however the review of the published content comes to
 * count again (ADR 0029, Y332 a).
 *
 * swamp is faked: the push dry run and `extension quality` report a hash of
 * what ships (manifest, README, workflows and models, not tests or spec/), and
 * the dry run says a version the fake registry holds already exists. The recipe
 * engine routes each phrase to the app.
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { model } from "./draft.ts";
import { REVIEW_DIMENSIONS } from "../lib/readiness.ts";
import { DRAFT_LINE } from "../lib/recipes.ts";
import { type ReviewRound } from "../lib/rounds.ts";
import { outcomeSpecHash } from "../lib/spec_source.ts";
import {
  approved,
  builtAs,
  cleanHistory,
  gitCheckout,
  NAMES_FILE,
} from "../lib/target_testing.ts";
import { finishSkeleton, passingTests } from "../lib/evidence_testing.ts";
import type { SwampRun } from "../lib/recipe_check.ts";
import { fakeRegistry, registrySwamp } from "../lib/registry_testing.ts";

const NAME = "my-app";
const PKG = `@puddleworks/${NAME}`;
const REPO = `https://github.com/example/${NAME}`;
/** The version published, which the private registry reports as its latest. */
const P = "2026.12.03.1";
const NEXT = "2026.12.03.2";
const RECIPE_FILE = `workflows/workflow-${NAME}-recipe.yaml`;

const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
  ),
);
const OUTCOME = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/outcome-spec.v1.example.json",
      import.meta.url,
    ),
  ),
);

const RECIPE = {
  examples: [
    { phrase: "show issue 42?", answer: "Its title." },
    { phrase: "what's in issue 7", answer: "Its title." },
  ],
  pieces: [{ name: "number", shape: "int" }],
  whenEmpty: "No such issue.",
};

/** Version 1 of the request's outcome spec, with the app's recipe. */
const V1 = structuredClone(OUTCOME);
V1.specification.recipe = { ...RECIPE, candidateExtensions: [] };
V1.agreement.specHash = await outcomeSpecHash(V1);
/** Version 2, agreed after the build: what is in scope grew. */
const V2 = structuredClone(V1);
V2.specification.version = 2;
V2.specification.changeSummary = "Issues can be closed too.";
V2.specification.scope.in.push("Closing an issue");
V2.agreement.specHash = await outcomeSpecHash(V2);

const sourceOf = (o: typeof V1) => ({
  url: o.request.url,
  version: o.specification.version,
  specHash: o.agreement.specHash,
});
const DIR = `spec/requests/${OUTCOME.request.id}`;
const CRITERIA = (OUTCOME.specification.acceptanceCriteria as Array<
  { id: string }
>).map((c) => c.id);
const TEST_NAME = "lists the issue's title";

/** The app spec the build was rendered from, at version 1 of the request. */
const APP_SPEC = {
  ...EXAMPLE,
  name: NAME,
  delivery: { method: "packaged_script" },
  source: sourceOf(V1),
  specification: {
    ...EXAMPLE.specification,
    settings: [],
    inputs: [{
      name: "number",
      type: "integer",
      description: "The issue.",
      required: true,
    }],
    output: "Each issue's {title}, one line each",
    recipe: RECIPE,
  },
};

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
  for (const d of ["extensions", "workflows"]) await walk(d).catch(() => {});
  for (const f of ["manifest.yaml", "README.md"]) {
    parts.push(`${f}\0${await Deno.readTextFile(`${dir}/${f}`)}`);
  }
  const bytes = new TextEncoder().encode(parts.sort().join("\0"));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** What the fake registry has published; the dry run refuses these. */
interface Registry {
  published: string[];
  /** Safety warnings the dry run also reports, each a blocker of its own. */
  safety?: Array<{ ruleId: string; message: string }>;
}

function fakeSwamp(registry: Registry): SwampRun {
  return async (args, dir) => {
    const ok = (body: unknown) => ({
      code: 0,
      stdout: JSON.stringify(body),
      stderr: "",
    });
    if (args[0] === "extension" && args[1] === "push") {
      const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
      const version = manifest.match(/^version: "(.+)"$/m)![1];
      const taken = registry.published.includes(version);
      return {
        ...ok({
          contentHash: await shipped(dir!),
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
            ...(registry.safety ? { safety: registry.safety } : {}),
          },
        }),
        code: taken ? 1 : 0,
      };
    }
    if (args[0] === "extension" && args[1] === "quality") {
      return ok({
        cacheHash: await shipped(dir!),
        grade: "B",
        rubricVersion: 6,
        earnedPoints: 14,
        maxClientEarnablePoints: 14,
        gateFailures: [],
        factors: [{ id: "repository-verified", status: "provisional" }],
      });
    }
    if (args[1] === "type") return ok({ methods: [{ name: "run" }] });
    // The recipe engine, in its throwaway repo: each phrase reaches the app.
    return ok({
      dataArtifacts: [{
        attributes: args.includes("match")
          ? {
            matched: true,
            recipeId: NAME,
            captures: ["42"],
            effects: "write",
          }
          : { action: "would-ask", ok: true, text: "Would ask.", error: "" },
      }],
    });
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
    runSwamp: registrySwamp(
      fakeRegistry({ private: { [PKG]: P } }),
      fakeSwamp(registry),
    ),
    runTests: passingTests,
    store,
  };
}

type Ctx = ReturnType<typeof makeContext>;

const run = <M extends keyof typeof model.methods>(
  ctx: Ctx,
  m: M,
  args: Record<string, unknown>,
) =>
  // deno-lint-ignore no-explicit-any
  (model.methods[m] as any).execute(
    // deno-lint-ignore no-explicit-any
    (model.methods[m] as any).arguments.parse({ name: NAME, ...args }),
    ctx,
  );

const rounds = (ctx: Ctx) =>
  ctx.store.get(`review-rounds-${NAME}`) as {
    rounds: ReviewRound[];
    published?: string;
    latest: ReviewRound;
  };
const readinessOf = (ctx: Ctx) =>
  ctx.store.get(`readiness-${NAME}`) as {
    ready: boolean;
    version: string;
    blockers: string[];
    summary: string;
  };
const resultOf = (ctx: Ctx) =>
  ctx.store.get(`build-result-${NAME}`) as {
    source?: { version: number; specHash: string };
    published?: { version: string };
    recipe?: { id: string; phrases: string[] };
    examples?: Array<{ phrase: string; passed: boolean }>;
  };

const readiness = (ctx: Ctx) =>
  run(ctx, "readiness", { review: rounds(ctx).latest.file });
const result = (ctx: Ctx, publishedVersion = P) =>
  run(ctx, "result", {
    buildRef: `draft/${NAME}`,
    publishedVersion,
    publishedVisibility: "private",
  });

/** Write the reviewer's report for the latest round, every dimension passed. */
async function review(dir: string, ctx: Ctx) {
  const { latest } = rounds(ctx);
  await Deno.mkdir(`${dir}/swamp-extension-review`, { recursive: true });
  await Deno.writeTextFile(
    `${dir}/${latest.file}`,
    JSON.stringify({
      extension: PKG,
      version: latest.version,
      reviewedAt: "2026-12-03T12:00:00Z",
      dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" })),
    }),
  );
}

/** Make the shipped recipe tag name this version of the spec. */
async function tagSays(dir: string, version: number) {
  const path = `${dir}/${RECIPE_FILE}`;
  const text = await Deno.readTextFile(path);
  const next = text.replace(/,"version":\d+\}/, `,"version":${version}}`);
  assert(next.includes(`"source":{"url":`), "the tag carries a source");
  await Deno.writeTextFile(path, next);
}

/** spec/ moved to version 2 by hand: its outcome spec and the app spec's source. */
async function moveByHand(dir: string, v2: Record<string, unknown> = V2) {
  await Deno.writeTextFile(
    `${dir}/${DIR}/outcome-spec.v2.json`,
    JSON.stringify(v2, null, 2),
  );
  const app = JSON.parse(await Deno.readTextFile(`${dir}/spec/app-spec.json`));
  await Deno.writeTextFile(
    `${dir}/spec/app-spec.json`,
    JSON.stringify({ ...app, source: sourceOf(V2) }, null, 2),
  );
}

/**
 * An app built for version 1 of its request and published at P through the
 * real steps, its build result recorded. The registry then holds P.
 */
async function published(
  fn: (
    w: { dir: string; commit: (m?: string) => Promise<string> },
    ctx: Ctx,
    registry: Registry,
  ) => Promise<void>,
  /** The spec version the shipped recipe tag names when P is published. */
  tagVersion = 1,
) {
  const w = await gitCheckout(REPO, "factory-republish-", `draft/${NAME}`);
  const registry: Registry = { published: [] };
  const ctx = makeContext(registry);
  const { dir } = w;
  try {
    await run(ctx, "render", {
      ...(await approved({
        spec: JSON.stringify(APP_SPEC),
        targetDir: dir,
        repository: REPO,
      })),
      name: undefined,
    });
    await builtAs(dir, P);
    await finishSkeleton(dir);
    const recipe = `${dir}/${RECIPE_FILE}`;
    await Deno.writeTextFile(
      recipe,
      (await Deno.readTextFile(recipe)).replace(DRAFT_LINE, "{title}"),
    );
    await tagSays(dir, tagVersion);
    // The behaviour's test, and every criterion mapped to it.
    const models = `${dir}/extensions/models`;
    const testFile = [...Deno.readDirSync(models)]
      .find((e) => e.name.endsWith("_test.ts"))!.name;
    await Deno.writeTextFile(
      `${models}/${testFile}`,
      `${await Deno.readTextFile(`${models}/${testFile}`)}\n` +
        `Deno.test(${JSON.stringify(TEST_NAME)}, () => {});\n`,
    );
    await Deno.mkdir(`${dir}/${DIR}`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/${DIR}/outcome-spec.v1.json`,
      JSON.stringify(V1, null, 2),
    );
    // The builder completes the starter profile (#232): its method serves the
    // request, as end_to_end_test's builder does.
    const profile = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/factory.json`),
    );
    profile.methods[0].serves = [OUTCOME.request.id];
    await Deno.writeTextFile(
      `${dir}/spec/factory.json`,
      JSON.stringify(profile, null, 2) + "\n",
    );
    await Deno.writeTextFile(
      `${dir}/${DIR}/acceptance.json`,
      JSON.stringify({
        criteria: CRITERIA.map((id) => ({ id, tests: [TEST_NAME] })),
      }),
    );
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify(APP_SPEC, null, 2),
    );
    await run(ctx, "visibility", {
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    });
    await w.commit("build");
    await run(ctx, "round", {});
    await review(dir, ctx);
    await w.commit("review");
    await readiness(ctx);
    assertEquals(readinessOf(ctx).ready, true, readinessOf(ctx).summary);
    registry.published.push(P);
    await result(ctx);
    assertEquals(resultOf(ctx).source?.version, 1);
    assertEquals(rounds(ctx).published, P);
    await fn(w, ctx, registry);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/**
 * Part 1's way out, in the build's own checkout: revise refuses the hand-moved
 * checkout as #144 does and names the file to delete; deleting it and running
 * revise again records version 2 with its change plan.
 */
async function wayOut(dir: string, ctx: Ctx) {
  const e = await assertRejects(
    () => run(ctx, "revise", { outcomeSpec: JSON.stringify(V2) }),
    Error,
    "or was written by hand",
  );
  assertEquals(
    (ctx.store.get(NAME) as { source: { version: number } })
      .source.version,
    1,
  );
  const named = e.message.match(/Delete (\S+) and run revise again/)?.[1];
  assertEquals(named, `${DIR}/outcome-spec.v2.json`);
  await Deno.remove(`${dir}/${named}`);
  await run(ctx, "revise", { outcomeSpec: JSON.stringify(V2) });
  assertEquals(
    (ctx.store.get(NAME) as { source: unknown }).source,
    sourceOf(V2),
  );
  await Deno.stat(`${dir}/${DIR}/change-plan.v2.md`);
}

/**
 * The review step after a publish (ADR 0029, Y332 a): round answers with the
 * published version's own round, and records no new one.
 */
async function reviewAgain(ctx: Ctx) {
  const before = rounds(ctx).rounds;
  await run(ctx, "round", {});
  const after = rounds(ctx);
  assertEquals(after.rounds, before);
  assertEquals(after.latest.version, P);
  assertEquals(after.latest.contentHash, before[0].contentHash);
  assertEquals(after.latest.round, 1);
}

Deno.test("republish: with only spec/ changed, the way out, review and readiness get back to ready at P, and the result records version 2 with its recipe", async () => {
  // The build shipped for version 2 (its recipe tag says so); only spec/ and
  // the records were left at version 1.
  await published(async ({ dir, commit }, ctx) => {
    const hash = await shipped(dir);
    await moveByHand(dir);
    await commit("spec moved to v2 by hand");
    await wayOut(dir, ctx);
    await commit("revise to v2");
    // Nothing that ships changed, and no new version was needed.
    assertEquals(await shipped(dir), hash);
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/manifest.yaml`),
      `version: "${P}"`,
    );
    await reviewAgain(ctx);
    await readiness(ctx);
    const ready = readinessOf(ctx);
    assertEquals(ready.ready, true, ready.blockers.join("\n"));
    assertEquals(ready.version, P);
    await result(ctx);
    const built = resultOf(ctx);
    assertEquals(built.source, sourceOf(V2));
    assertEquals(built.published?.version, P);
    assertEquals(built.recipe?.id, NAME);
    assertEquals(
      built.recipe?.phrases,
      RECIPE.examples.map((e) => e.phrase),
    );
    assertEquals(
      built.examples?.map(({ phrase, passed }) => ({ phrase, passed })),
      RECIPE.examples.map((e) => ({ phrase: e.phrase, passed: true })),
    );
  }, 2);
});

Deno.test("republish: when something that ships changed, P is refused and the next version needs a round", async () => {
  await published(async ({ dir, commit }, ctx) => {
    await moveByHand(dir);
    await commit("spec moved to v2 by hand");
    await wayOut(dir, ctx);
    const readme = `${dir}/README.md`;
    await Deno.writeTextFile(
      readme,
      `${await Deno.readTextFile(readme)}\nIssues can be closed too.\n`,
    );
    await commit("revise to v2, and a change that ships");
    await assertRejects(
      () => run(ctx, "round", {}),
      Error,
      "Choose the next version",
    );
    await readiness(ctx);
    assertEquals(readinessOf(ctx).ready, false);
    // The next version, and a review of what changed.
    await builtAs(dir, NEXT);
    await commit("next version");
    await run(ctx, "round", {});
    const latest = rounds(ctx).latest;
    assertEquals(latest.version, NEXT);
    assertEquals(latest.kind, "review");
  });
});

Deno.test("republish: a shipped recipe tag at another spec version than the one recorded needs the next version (Y335)", async () => {
  await published(async ({ dir, commit }, ctx) => {
    const hash = await shipped(dir);
    await moveByHand(dir);
    await commit("spec moved to v2 by hand");
    await wayOut(dir, ctx);
    await commit("revise to v2");
    // Only spec/ changed, but what ships still names version 1.
    assertEquals(await shipped(dir), hash);
    const e = await assertRejects(() => run(ctx, "round", {}), Error);
    assertStringIncludes(e.message, `${RECIPE_FILE}`);
    assertStringIncludes(e.message, "version 1");
    assertStringIncludes(e.message, "Choose the next version");
    await readiness(ctx);
    assertEquals(readinessOf(ctx).ready, false);
    // The tag brought up to version 2 changes what ships: the next version,
    // and a round of it.
    await tagSays(dir, 2);
    await builtAs(dir, NEXT);
    await commit("tag at version 2, at the next version");
    await run(ctx, "round", {});
    assertEquals(rounds(ctx).latest.version, NEXT);
    assertEquals(rounds(ctx).latest.kind, "review");
  });
});

Deno.test("republish: after a publish, part 1 still blocks a hand-moved checkout, by version, by specHash and with no agreement (probe D)", async () => {
  const bare = structuredClone(V2);
  delete bare.agreement;
  const otherHash = structuredClone(V2);
  otherHash.agreement.specHash = "9".repeat(64);
  for (const v2 of [V2, otherHash, bare]) {
    await published(async ({ dir, commit }, ctx) => {
      await moveByHand(dir, v2);
      await commit("spec moved to v2 by hand");
      await assertRejects(
        () => run(ctx, "round", {}),
        Error,
        "@puddleworks/puddleworks-factory-revise",
      );
      await readiness(ctx);
      const data = readinessOf(ctx);
      assertEquals(data.ready, false);
      assert(
        data.blockers.some((b) =>
          b.includes("@puddleworks/puddleworks-factory-revise")
        ),
        data.blockers.join("\n"),
      );
      // The record stays at version 1: nothing moved it.
      assertEquals(
        (ctx.store.get(NAME) as { source: { version: number } }).source
          .version,
        1,
      );
    });
  }
});

Deno.test("republish: a version the registry holds but no result recorded as published is still refused", async () => {
  await published(async ({ commit }, ctx, registry) => {
    // Published at the next version by hand, with no result recorded.
    const dir = (ctx.store.get(NAME) as { targetDir: string }).targetDir;
    await builtAs(dir, NEXT);
    await commit("next version");
    registry.published.push(NEXT);
    await assertRejects(
      () => run(ctx, "round", {}),
      Error,
      "already exists",
    );
  });
});

Deno.test("republish: after a publish, a ninth review round of the next build still needs the user's yes", async () => {
  await published(async ({ dir, commit }, ctx) => {
    const readme = `${dir}/README.md`;
    await Deno.writeTextFile(
      readme,
      `${await Deno.readTextFile(readme)}\nA change.\n`,
    );
    await builtAs(dir, NEXT);
    await commit("a change, at the next version");
    // Eight review rounds of the next build, already recorded.
    const record = rounds(ctx);
    const first = record.rounds[0];
    const eight = Array.from({ length: 8 }, (_, i) => ({
      ...first,
      version: NEXT,
      round: i + 1,
      contentHash: String(i).repeat(64),
      commit: String(i).repeat(40),
    }));
    ctx.store.set(`review-rounds-${NAME}`, {
      ...record,
      rounds: [...record.rounds, ...eight],
    });
    await assertRejects(
      () => run(ctx, "round", {}),
      Error,
      "would pass the limit of 8",
    );
  });
});

// Review F1: P had two rounds, of content H1 and then H2, and was published
// from H2. Undoing the change since brings back H1, which didn't ship: the
// earlier round doesn't hold again. The record is set as two real rounds of
// P would leave it, since round refuses a second one after the publish.
Deno.test("republish: an earlier round of P, not the one P was published from, doesn't hold again", async () => {
  await published(async ({ dir, commit }, ctx) => {
    const record = rounds(ctx);
    const first = record.rounds[0];
    ctx.store.set(`review-rounds-${NAME}`, {
      ...record,
      rounds: [first, {
        ...first,
        round: 2,
        contentHash: "e5".repeat(32),
        commit: "e".repeat(40),
        file: first.file.replace(first.contentHash, "e5".repeat(32)),
      }],
    });
    await moveByHand(dir);
    await commit("spec moved to v2 by hand");
    await wayOut(dir, ctx);
    await commit("revise to v2");
    await assertRejects(
      () => run(ctx, "round", {}),
      Error,
      "Choose the next version",
    );
    assertEquals(rounds(ctx).rounds.length, 2);
    await readiness(ctx);
    assertEquals(readinessOf(ctx).ready, false);
    assert(
      readinessOf(ctx).blockers.some((b) =>
        b.includes("No review round is recorded")
      ),
      readinessOf(ctx).blockers.join("\n"),
    );
    // So no result records P for this content: the one for version 1 stays
    // (#235).
    const before = structuredClone(ctx.store.get(`build-result-${NAME}`));
    await assertRejects(
      () => result(ctx),
      Error,
      "No review round is recorded",
    );
    assertEquals(ctx.store.get(`build-result-${NAME}`), before);
  }, 2);
});

// Review F3: the published round answers only when being published is the
// dry run's one blocker, and the blocker it is.
Deno.test("republish: another dry-run blocker beside version-exists still refuses the round", async () => {
  await published(async ({ dir, commit }, ctx, registry) => {
    await moveByHand(dir);
    await commit("spec moved to v2 by hand");
    await wayOut(dir, ctx);
    await commit("revise to v2");
    registry.safety = [{ ruleId: "deno-command", message: "Line 4 runs it" }];
    const e = await assertRejects(() => run(ctx, "round", {}), Error);
    assertStringIncludes(e.message, "[deno-command] Line 4 runs it");
    assertStringIncludes(e.message, "already exists");
  }, 2);
});

Deno.test("republish: one dry-run blocker that isn't version-exists still refuses the round", async () => {
  await published(async ({ dir, commit }, ctx, registry) => {
    await moveByHand(dir);
    await commit("spec moved to v2 by hand");
    await wayOut(dir, ctx);
    await commit("revise to v2");
    // The dry run doesn't say P exists, and finds something else.
    registry.published = [];
    registry.safety = [{ ruleId: "deno-command", message: "Line 4 runs it" }];
    const e = await assertRejects(() => run(ctx, "round", {}), Error);
    assertStringIncludes(e.message, "[deno-command] Line 4 runs it");
  }, 2);
});
