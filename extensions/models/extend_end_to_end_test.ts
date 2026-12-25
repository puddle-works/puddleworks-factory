/**
 * A second request changes an app the first one built, on one model instance:
 * the app is built and published for request A, `extend` takes request B's
 * agreed outcome spec, and B's review round, readiness and build result are
 * records of their own, read from B's outcome spec and acceptance map. A's
 * records stay as they were.
 *
 * And an app built before requests had folders, with its spec files in spec/
 * itself and nothing recorded but under the app's name, still passes
 * readiness and can be revised.
 *
 * swamp is faked: the publish dry run and `extension quality` report a
 * content hash taken from the checkout's files, and the recipe engine routes
 * a phrase to the recipe whose pattern matches it.
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import { model } from "./draft.ts";
import { REVIEW_DIMENSIONS } from "../lib/readiness.ts";
import {
  cleanHistory,
  gitCheckout,
  gitIn,
  NAMES_FILE,
  tiedGit,
} from "../lib/target_testing.ts";
import {
  fakeType,
  finishSkeleton,
  passingTests,
} from "../lib/evidence_testing.ts";
import { outcomeSpecHash } from "../lib/spec_source.ts";
import type { SwampRun } from "../lib/recipe_check.ts";
import { fakeRegistry, registrySwamp } from "../lib/registry_testing.ts";

/** Every package published up to a far version: these tests are about something else (#161). */
const ANY_REGISTRY = fakeRegistry({ latest: "9999.12.31.1" });

const SPEC_PATH = new URL(
  "../../docs/contracts/app-spec.v1.example.json",
  import.meta.url,
).pathname;
const SPEC_TEXT = await Deno.readTextFile(SPEC_PATH);
// sha256sum docs/contracts/app-spec.v1.example.json, taken outside the code.
const SPEC_SHA256 =
  "c1b544cdd463bdbe74e6f93f1dfa88d67e39588ffb724c36e5082c2d1251cc8c";
const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/outcome-spec.v1.example.json",
      import.meta.url,
    ),
  ),
);
const NAME = "obsidian-puddle-scanner";
const REPO = `https://github.com/example/${NAME}`;
const PKG = `@puddleworks/${NAME}`;
const COMMIT = "c5aaad329c9ceb4edc0504a98ff5d6e5528ac8fd";
const PR = `${REPO}/pull/2`;
const A_ID = EXAMPLE.request.id as string;
const B_ID = "e2d6574b-9005-4253-874e-33c44647f0e5";
const A_DIR = `spec/requests/${A_ID}`;
const B_DIR = `spec/requests/${B_ID}`;
const B_PHRASE = "send this week's orders";

/** An agreed outcome spec, as its export is. */
async function outcome(
  edit: (s: typeof EXAMPLE) => void,
): Promise<typeof EXAMPLE> {
  const spec = structuredClone(EXAMPLE);
  edit(spec);
  spec.agreement.specHash = await outcomeSpecHash(spec);
  return spec;
}

/** Request A, which the app is built for: one criterion and no phrase. */
const requestA = (version = 1, criteria = ["AC1"]) =>
  outcome((s) => {
    s.specification.version = version;
    s.specification.acceptanceCriteria = criteria.map((id) => ({
      id,
      text: `${id} holds`,
    }));
    delete s.specification.recipe;
  });

/** Request B, agreed later: a criterion and a phrase of its own. */
const requestB = () =>
  outcome((s) => {
    s.request.id = B_ID;
    s.request.title = "Send the reorder list to suppliers";
    s.request.url = `https://capture.example.com/requests/${B_ID}`;
    s.specification.acceptanceCriteria = [
      { id: "L1", text: "An order is sent to each supplier" },
    ];
    s.specification.recipe = {
      examples: [{ phrase: B_PHRASE, answer: "Who got one." }],
      pieces: [],
      whenEmpty: "Nothing to order.",
    };
  });

/** Every file under dir, relative to it, with its text. */
async function snapshot(dir: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const walk = async (d: string, at: string) => {
    for await (const e of Deno.readDir(d)) {
      const rel = at ? `${at}/${e.name}` : e.name;
      if (rel === ".git") continue;
      if (e.isDirectory) await walk(`${d}/${e.name}`, rel);
      else out.set(rel, await Deno.readTextFile(`${d}/${e.name}`));
    }
  };
  await walk(dir, "");
  return out;
}

/** SHA-256 over what push would package: the extension, workflows, manifest. */
async function contentHash(dir: string): Promise<string> {
  const files = [...(await snapshot(dir))]
    .filter(([p]) =>
      /^(extensions|workflows)\//.test(p) || p === "manifest.yaml" ||
      p === "README.md"
    )
    .sort(([a], [b]) => a < b ? -1 : 1);
  const bytes = new TextEncoder().encode(
    files.map(([p, t]) => `${p}\0${t}\0`).join(""),
  );
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The recipe ids and patterns of the checkout's workflows. */
async function recipesIn(dir: string) {
  const found: Array<{ id: string; pattern: RegExp }> = [];
  for (const [path, text] of await snapshot(dir)) {
    if (!path.startsWith("workflows/")) continue;
    const tag = (parseYaml(text) as { tags?: Record<string, string> } | null)
      ?.tags?.puddlerouterRecipe;
    if (!tag) continue;
    const recipe = JSON.parse(tag);
    found.push({ id: recipe.id, pattern: new RegExp(recipe.pattern, "i") });
  }
  return found;
}

/** swamp, over the app's checkout as it is now. */
function fakeSwamp(app: string) {
  const run: SwampRun = async (args, dir) => {
    const json = (value: unknown) => ({
      code: 0,
      stdout: JSON.stringify(value),
      stderr: "",
    });
    if (args[0] === "extension" && args[1] === "push") {
      return json({
        contentHash: await contentHash(dir!),
        registryChecks: [],
        warnings: {
          review: [{
            ruleId: "adversarial-review-report",
            skeleton: { extension: PKG },
          }],
        },
      });
    }
    if (args[0] === "extension" && args[1] === "quality") {
      return json({
        cacheHash: await contentHash(dir!),
        grade: "B",
        rubricVersion: 6,
        earnedPoints: 14,
        maxClientEarnablePoints: 14,
        gateFailures: [],
        factors: [{ id: "repository-verified", status: "provisional" }],
      });
    }
    // A type as readiness loads it for the app definition check, and as the
    // recipe engine loads its own, in their throwaway repos.
    const type = await fakeType(args, dir!).catch(() => undefined);
    if (args[1] === "type") {
      return json({
        ...(type ? JSON.parse(type.stdout) : {}),
        methods: [{ name: "run" }],
      });
    }
    if (type) return type;
    const text = args.find((a) => a.startsWith("text="))?.slice(5);
    const attributes = text === undefined
      ? { action: "would-ask", ok: true, text: "Would ask.", error: "" }
      : (() => {
        return recipesIn(app).then((recipes) => {
          const hit = recipes.find((r) => r.pattern.test(text));
          return hit
            ? {
              matched: true,
              recipeId: hit.id,
              captures: [],
              effects: "write",
            }
            : { matched: false };
        });
      })();
    return json({ dataArtifacts: [{ attributes: await attributes }] });
  };
  return run;
}

type Store = Map<string, Record<string, unknown>>;

/** A model context over a store that outlives it, as swamp's data does. */
function contextOver(store: Store, dir: string) {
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
    runSwamp: registrySwamp(ANY_REGISTRY, fakeSwamp(dir)),
    runTests: passingTests,
  };
}

const run = <M extends keyof typeof model.methods>(
  m: M,
  args: Record<string, unknown>,
  ctx: ReturnType<typeof contextOver>,
) =>
  // deno-lint-ignore no-explicit-any
  (model.methods[m] as any).execute(
    // deno-lint-ignore no-explicit-any
    (model.methods[m] as any).arguments.parse(args),
    ctx,
  );

/** Add a test to the drafted behaviour's test file, as implement does. */
async function implement(dir: string, test: string) {
  await finishSkeleton(dir);
  const models = `${dir}/extensions/models`;
  const file =
    [...Deno.readDirSync(models)].find((e) => e.name.endsWith("_test.ts"))!
      .name;
  await Deno.writeTextFile(
    `${models}/${file}`,
    `${await Deno.readTextFile(`${models}/${file}`)}\n` +
      `Deno.test(${JSON.stringify(test)}, () => {});\n`,
  );
}

const writeJson = async (path: string, value: unknown) => {
  await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
  await Deno.writeTextFile(path, JSON.stringify(value, null, 2) + "\n");
};

/**
 * Commit the checkout, start a review round, and write the independent
 * review's report where the round says. Gives the round's record.
 */
async function review(dir: string, store: Store, record: string) {
  const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
  const version = manifest.match(/^version: "(.+)"$/m)![1];
  await gitIn(dir, "add", "-A");
  await gitIn(dir, "commit", "-q", "--allow-empty", "-m", "build");
  await run("round", { name: NAME }, contextOver(store, dir));
  const rounds = store.get(record)! as {
    request?: string;
    specDir?: string;
    rounds: unknown[];
    latest: { file: string; round: number; kind: string };
  };
  await writeJson(`${dir}/${rounds.latest.file}`, {
    extension: PKG,
    version,
    reviewedAt: "2026-11-10T12:00:00Z",
    dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" })),
  });
  return rounds;
}

const checkReady = (dir: string, store: Store, reviewFile: string) =>
  run("readiness", {
    name: NAME,
    review: reviewFile,
    pullRequest: PR,
    commit: COMMIT,
  }, contextOver(store, dir));

/**
 * An app rendered and implemented for request A in a git checkout, with A's
 * outcome spec and acceptance map where `specDir` says, and the visibility
 * check run.
 */
async function builtForA(
  specDir: string,
  fn: (dir: string, store: Store) => Promise<void>,
) {
  const { dir } = await gitCheckout(REPO, "factory-extend-e2e-", "main");
  const store: Store = new Map();
  try {
    const ctx = contextOver(store, dir);
    // As in the skill, step 3 copies the outcome spec before step 5 renders,
    // so the starter profile serves request A.
    await Deno.mkdir(`${dir}/${specDir}`, { recursive: true });
    await writeJson(`${dir}/${specDir}/outcome-spec.v1.json`, await requestA());
    await run("render", {
      spec: SPEC_PATH,
      specDigest: SPEC_SHA256,
      targetDir: dir,
      repository: REPO,
    }, ctx);
    await implement(dir, "lists open tasks");
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, SPEC_TEXT);
    await writeJson(`${dir}/${specDir}/acceptance.json`, {
      criteria: [{ id: "AC1", tests: ["lists open tasks"] }],
    });
    await run("visibility", {
      name: NAME,
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    }, ctx);
    await fn(dir, store);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/**
 * Request A reviewed, ready and recorded as published at the manifest's
 * version, which ends its build. Gives its rounds.
 */
async function publishA(dir: string, store: Store) {
  const rounds = await review(dir, store, `review-rounds-${NAME}`);
  await checkReady(dir, store, rounds.latest.file);
  const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
  await run("result", {
    name: NAME,
    buildRef: COMMIT,
    pullRequest: `${REPO}/pull/1`,
    publishedVersion: manifest.match(/^version: "(.+)"$/m)![1],
    publishedVisibility: "private",
  }, tiedGit(contextOver(store, dir)));
  return rounds;
}

const setVersion = async (dir: string, version: string) => {
  const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
  await Deno.writeTextFile(
    `${dir}/manifest.yaml`,
    manifest.replace(/^version: ".+"$/m, `version: "${version}"`),
  );
};

/** Round, readiness and a published result, with the app's name only. */
async function buildByName(dir: string, store: Store, reviewFile: string) {
  await gitIn(dir, "add", "-A");
  await gitIn(dir, "commit", "-q", "--allow-empty", "-m", "build");
  const ctx = () => contextOver(store, dir);
  const round = await run("round", { name: NAME }, ctx()).then(
    () => "started",
    (e: Error) => e.message,
  );
  await checkReady(dir, store, reviewFile);
  const result = await run("result", {
    name: NAME,
    buildRef: COMMIT,
    publishedVersion: "2026.12.05.1",
    publishedVisibility: "private",
  }, tiedGit(ctx())).then(() => "written", (e: Error) => e.message);
  return { round, result };
}

/** A recipe workflow that answers request B's phrase with one method. */
const B_RECIPE = `id: 4d6f1c2e-7a35-4b0e-9a51-2f1f6f3f8f10
name: "${PKG}-send-orders"
version: 1
tags:
  puddlerouterRecipe: '{"id":"${NAME}-send-orders","extension":"${PKG}","pattern":"^send this week''s orders(?: ?[?.!]+)?$","dataName":"result","inputs":{},"template":"{text}","empty":"Nothing to order."}'
jobs:
  - name: main
    steps:
      - name: run
        task:
          type: model_method
          modelIdOrName: ${NAME}-model
          methodName: run
          inputs: {}
`;

/** What the builder does for request B: a test, a recipe, and a new version. */
async function implementB(dir: string) {
  await implement(dir, "sends an order to each supplier");
  // The profile says which method serves B.
  const profile = JSON.parse(
    await Deno.readTextFile(`${dir}/spec/factory.json`),
  );
  profile.methods[0].serves.push(B_ID);
  await Deno.writeTextFile(
    `${dir}/spec/factory.json`,
    JSON.stringify(profile, null, 2) + "\n",
  );
  await Deno.writeTextFile(
    `${dir}/workflows/workflow-send-orders.yaml`,
    B_RECIPE,
  );
  const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
  await Deno.writeTextFile(
    `${dir}/manifest.yaml`,
    manifest
      .replace(/^version: ".+"$/m, 'version: "2026.12.04.1"')
      .replace(
        /^workflows:\n/m,
        "workflows:\n  - workflow-send-orders.yaml\n",
      ) +
      "labels:\n  - puddlerouter-recipe\n",
  );
  await writeJson(`${dir}/${B_DIR}/acceptance.json`, {
    criteria: [{ id: "L1", tests: ["sends an order to each supplier"] }],
  });
}

Deno.test("extend end to end: request B changes the app request A built, with records of its own", async () => {
  await builtForA(A_DIR, async (dir, store) => {
    // Request A, to a recorded publish.
    await publishA(dir, store);
    assertEquals(
      store.get(`readiness-${NAME}`)!.ready,
      true,
      String(store.get(`readiness-${NAME}`)!.summary),
    );
    const recordsOfA = structuredClone([...store].sort());
    assertEquals(recordsOfA.map(([name]) => name), [
      `build-result-${NAME}`,
      NAME,
      `readiness-${NAME}`,
      `review-rounds-${NAME}`,
      `visibility-${NAME}`,
    ]);
    const code = [...await snapshot(dir)].filter(([p]) =>
      !p.startsWith("spec/")
    );

    // Request B: the outcome spec and a plan, and nothing else in the repo.
    const b = await requestB();
    await run(
      "extend",
      { name: NAME, outcomeSpec: JSON.stringify(b) },
      contextOver(store, dir),
    );
    assertEquals(
      [...await snapshot(dir)].filter(([p]) => !p.startsWith("spec/")),
      code,
    );
    assertEquals(
      [...(await snapshot(dir)).keys()].filter((p) => p.startsWith(B_DIR))
        .sort(),
      [`${B_DIR}/change-plan.v1.md`, `${B_DIR}/outcome-spec.v1.json`],
    );

    // The builder works from the plan, then B is reviewed as a build of its
    // own: round 1, though A's build had a round too.
    await implementB(dir);
    await run("visibility", {
      name: NAME,
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    }, contextOver(store, dir));
    const roundsB = await review(
      dir,
      store,
      `review-rounds-${NAME}.${B_ID}`,
    );
    assertEquals(roundsB.request, B_ID);
    assertEquals(roundsB.specDir, B_DIR);
    assertEquals(roundsB.rounds.length, 1);
    assertEquals([roundsB.latest.kind, roundsB.latest.round], ["review", 1]);

    // Readiness reads B's criteria, B's map and B's phrase.
    await checkReady(dir, store, roundsB.latest.file);
    const ready = store.get(`readiness-${NAME}.${B_ID}`)! as {
      ready: boolean;
      request: string;
      summary: string;
      criteria: Array<{ id: string; ok: boolean }>;
      examples: Array<{ phrase: string; passed: boolean }>;
    };
    assertEquals(ready.ready, true, ready.summary);
    assertEquals(ready.request, B_ID);
    assertEquals(ready.criteria.map((c) => [c.id, c.ok]), [["L1", true]]);
    assertEquals(
      ready.examples.map((e) => [e.phrase, e.passed]),
      [[B_PHRASE, true]],
    );
    assertStringIncludes(ready.summary, `${B_DIR}/outcome-spec.v1.json`);

    // The build result is B's: its source, and the recipe B asked for.
    const out = `${await Deno.makeTempDir()}/result.json`;
    await run("result", {
      name: NAME,
      buildRef: COMMIT,
      pullRequest: PR,
      publishedVersion: "2026.12.04.1",
      publishedVisibility: "private",
      out,
    }, tiedGit(contextOver(store, dir)));
    const result = JSON.parse(await Deno.readTextFile(out));
    await Deno.remove(out.slice(0, out.lastIndexOf("/")), { recursive: true });
    assertEquals(result, store.get(`build-result-${NAME}.${B_ID}`));
    assertEquals(result.apiVersion, "puddleworks.dev/build-result/v2");
    assertEquals(result.name, NAME);
    assertEquals(result.source, {
      url: b.request.url,
      version: 1,
      specHash: b.agreement.specHash,
    });
    assertEquals(result.pullRequest, PR);
    assertEquals(result.published.version, "2026.12.04.1");
    assertEquals(result.recipe, {
      id: `${NAME}-send-orders`,
      phrases: [B_PHRASE],
      empty: "Nothing to order.",
    });
    assertEquals(
      store.get(`review-rounds-${NAME}.${B_ID}`)!.published,
      "2026.12.04.1",
    );

    // Everything recorded for request A is as it was.
    for (const [name, record] of recordsOfA) {
      assertEquals(store.get(name), record, name);
    }
    assertEquals(
      [...store.keys()].filter((k) => !recordsOfA.some(([n]) => n === k))
        .sort(),
      [
        `build-result-${NAME}.${B_ID}`,
        `readiness-${NAME}.${B_ID}`,
        `requests-${NAME}`,
        `review-rounds-${NAME}.${B_ID}`,
        `visibility-${NAME}.${B_ID}`,
      ],
    );
  });
});

Deno.test("extend end to end: request B is not ready on request A's criteria, map or review", async () => {
  await builtForA(A_DIR, async (dir, store) => {
    const roundsA = await publishA(dir, store);
    assertEquals(store.get(`readiness-${NAME}`)!.ready, true);
    await run(
      "extend",
      { name: NAME, outcomeSpec: JSON.stringify(await requestB()) },
      contextOver(store, dir),
    );
    // Nothing built for B yet: A's map, round and visibility check are A's.
    await checkReady(dir, store, roundsA.latest.file);
    const blocked = store.get(`readiness-${NAME}.${B_ID}`)! as {
      ready: boolean;
      blockers: string[];
    };
    assertEquals(blocked.ready, false);
    const blockers = blocked.blockers.join("\n");
    assertStringIncludes(blockers, `There is no ${B_DIR}/acceptance.json`);
    assertStringIncludes(blockers, "No review round is recorded");
    assertStringIncludes(blockers, "No recipe answers the phrases agreed");
    assertEquals(store.get(`readiness-${NAME}`)!.ready, true);
  });
});

Deno.test("extend end to end: request B's plan review and its check after publishing are its own", async () => {
  await builtForA(A_DIR, async (dir, store) => {
    await publishA(dir, store);
    await run(
      "extend",
      { name: NAME, outcomeSpec: JSON.stringify(await requestB()) },
      contextOver(store, dir),
    );
    const plan = `${dir}/${B_DIR}/change-plan.v1.md`;
    await run(
      "planReview",
      { name: NAME, plan, verdict: "pending" },
      contextOver(store, dir),
    );
    assertEquals(store.get(`plan-review-${NAME}.${B_ID}`)!.plan, plan);
    assertEquals(store.has(`plan-review-${NAME}`), false);

    // L1 can only be checked on the published version.
    await implementB(dir);
    const byHand = (over: Record<string, unknown>) =>
      writeJson(`${dir}/${B_DIR}/acceptance.json`, {
        criteria: [{
          id: "L1",
          manual: { check: "Sent a real order", by: "Jo", ...over },
        }],
      });
    await byHand({ after: "publish" });
    await run("visibility", {
      name: NAME,
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    }, contextOver(store, dir));
    const rounds = await review(dir, store, `review-rounds-${NAME}.${B_ID}`);
    await checkReady(dir, store, rounds.latest.file);
    const ready = store.get(`readiness-${NAME}.${B_ID}`)!;
    assertEquals(ready.ready, true, String(ready.summary));
    assertEquals(ready.afterPublish, ["L1"]);
    const published = {
      name: NAME,
      buildRef: COMMIT,
      publishedVersion: "2026.12.04.1",
      publishedVisibility: "private",
    };
    await assertRejects(
      () => run("result", published, tiedGit(contextOver(store, dir))),
      Error,
      `${dir}/${B_DIR}/acceptance.json doesn't say it passed yet`,
    );
    await byHand({ passed: true, version: "2026.12.04.1" });
    await run("result", published, tiedGit(contextOver(store, dir)));
    assertEquals(
      (store.get(`build-result-${NAME}.${B_ID}`)!.published as {
        version: string;
      }).version,
      "2026.12.04.1",
    );
  });
});

Deno.test("old layout end to end: an app with its spec files in spec/ still passes readiness, and can be revised", async () => {
  await builtForA("spec", async (dir, store) => {
    const rounds = await review(dir, store, `review-rounds-${NAME}`);
    assertEquals(rounds.specDir, "spec");
    await checkReady(dir, store, rounds.latest.file);
    const ready = store.get(`readiness-${NAME}`)! as {
      ready: boolean;
      summary: string;
      criteria: Array<{ id: string }>;
    };
    assertEquals(ready.ready, true, ready.summary);
    assertEquals(ready.criteria.map((c) => c.id), ["AC1"]);
    assertStringIncludes(ready.summary, "spec/outcome-spec.v1.json");
    // Nothing is recorded but under the app's own name.
    assertEquals([...store.keys()].sort(), [
      NAME,
      `readiness-${NAME}`,
      `review-rounds-${NAME}`,
      `visibility-${NAME}`,
    ]);

    // A newer version of the same request: its files move into its folder,
    // and the records stay the app's own.
    await run("revise", {
      name: NAME,
      outcomeSpec: JSON.stringify(await requestA(2, ["AC1", "AC2"])),
    }, contextOver(store, dir));
    assertEquals(
      [...(await snapshot(dir)).keys()].filter((p) => p.startsWith("spec/"))
        .sort(),
      [
        "spec/app-spec.json",
        "spec/factory.json",
        `${A_DIR}/acceptance.json`,
        `${A_DIR}/change-plan.v2.md`,
        `${A_DIR}/outcome-spec.v1.json`,
        `${A_DIR}/outcome-spec.v2.json`,
      ],
    );
    // git sees the moves as renames.
    await gitIn(dir, "add", "-A");
    assertStringIncludes(
      await gitIn(dir, "status", "--porcelain"),
      `R  spec/outcome-spec.v1.json -> ${A_DIR}/outcome-spec.v1.json`,
    );

    await implement(dir, "counts two stockrooms");
    const again = await review(dir, store, `review-rounds-${NAME}`);
    assertEquals(again.specDir, A_DIR);
    assertEquals(again.rounds.length, 2);
    await checkReady(dir, store, again.latest.file);
    const blocked = store.get(`readiness-${NAME}`)! as { blockers: string[] };
    assertEquals(blocked.blockers.length, 1, blocked.blockers.join("\n"));
    assertStringIncludes(
      blocked.blockers[0],
      `AC2 is not in ${A_DIR}/acceptance.json`,
    );
    await writeJson(`${dir}/${A_DIR}/acceptance.json`, {
      criteria: [
        { id: "AC1", tests: ["lists open tasks"] },
        { id: "AC2", tests: ["counts two stockrooms"] },
      ],
    });
    await checkReady(dir, store, again.latest.file);
    assertEquals(
      store.get(`readiness-${NAME}`)!.ready,
      true,
      String(store.get(`readiness-${NAME}`)!.summary),
    );
    assertEquals([...store.keys()].sort(), [
      NAME,
      `readiness-${NAME}`,
      `review-rounds-${NAME}`,
      `visibility-${NAME}`,
    ]);
  });
});

// The request being built is a pointer on the model, and round, readiness and
// result take only the app's name. So each checks the checkout is that
// request's before it files anything under it.
Deno.test("extend end to end: a checkout without the request being built gets no round, readiness or result for it", async () => {
  await builtForA(A_DIR, async (dir, store) => {
    const roundsA = await publishA(dir, store);
    await gitIn(dir, "add", "-A");
    await gitIn(dir, "commit", "-q", "-m", "request A, published");
    // B has criteria and no phrases, so nothing else would block it.
    const b = await requestB();
    delete b.specification.recipe;
    b.agreement.specHash = await outcomeSpecHash(b);
    await run(
      "extend",
      { name: NAME, outcomeSpec: JSON.stringify(b) },
      contextOver(store, dir),
    );
    // B's branch is dropped: the checkout is the app as A left it.
    await gitIn(dir, "checkout", "-q", "--", "spec/app-spec.json");
    await Deno.remove(`${dir}/${B_DIR}`, { recursive: true });
    assertEquals(store.get(`requests-${NAME}`)!.building, B_ID);
    // A patch build of the app, with nothing said about any request.
    await implement(dir, "a fix");
    await setVersion(dir, "2026.12.05.1");
    const before = [...store.keys()].sort();
    const { round, result } = await buildByName(
      dir,
      store,
      roundsA.latest.file,
    );
    for (const refusal of [round, result]) {
      assertStringIncludes(refusal, `being changed for request ${B_ID}`);
      assertStringIncludes(refusal, `${B_DIR} has no outcome spec`);
      assertStringIncludes(refusal, "puddleworks-factory-revise");
    }
    const ready = store.get(`readiness-${NAME}.${B_ID}`)! as {
      ready: boolean;
      blockers: string[];
      criteria: unknown[];
    };
    assertEquals(ready.ready, false);
    assertStringIncludes(
      ready.blockers.join("\n"),
      `${B_DIR} has no outcome spec`,
    );
    // Nothing else is filed under B, and A's records are as they were.
    assertEquals(
      [...store.keys()].sort(),
      [...before, `readiness-${NAME}.${B_ID}`].sort(),
    );
  });
});

Deno.test("extend end to end: the request's outcome spec at another version than recorded is refused too", async () => {
  await builtForA(A_DIR, async (dir, store) => {
    const roundsA = await publishA(dir, store);
    const b = await requestB();
    await run(
      "extend",
      { name: NAME, outcomeSpec: JSON.stringify(b) },
      contextOver(store, dir),
    );
    // The folder holds version 2, which no revise recorded.
    const b2 = await outcome((s) => {
      Object.assign(s, structuredClone(b));
      s.specification.version = 2;
    });
    await writeJson(`${dir}/${B_DIR}/outcome-spec.v2.json`, b2);
    const { round, result } = await buildByName(
      dir,
      store,
      roundsA.latest.file,
    );
    for (const refusal of [round, result]) {
      assertStringIncludes(
        refusal,
        `${B_DIR} holds version 2 of its outcome spec`,
      );
      assertStringIncludes(refusal, "version 1");
    }
    assertEquals(store.has(`review-rounds-${NAME}.${B_ID}`), false);
    assertEquals(store.has(`build-result-${NAME}.${B_ID}`), false);
    const ready = store.get(`readiness-${NAME}.${B_ID}`)!;
    assertEquals(ready.ready, false);
    // Another spec at the recorded version is not the agreed one either.
    await Deno.remove(`${dir}/${B_DIR}/outcome-spec.v2.json`);
    await writeJson(
      `${dir}/${B_DIR}/outcome-spec.v1.json`,
      await outcome((s) => {
        Object.assign(s, structuredClone(b));
        s.specification.desiredOutcome = "Something else.";
      }),
    );
    const other = await buildByName(dir, store, roundsA.latest.file);
    assertStringIncludes(other.round, "is not the one recorded");
    assertStringIncludes(other.result, "is not the one recorded");
  });
});

// revise can make an earlier request the one being built again. A checkout
// that holds a later request never published is that request's work, not the
// earlier one's.
Deno.test("extend end to end: a later request's unpublished checkout is not filed under the request turned back to", async () => {
  await builtForA(A_DIR, async (dir, store) => {
    const roundsA = await publishA(dir, store);
    const recordsOfA = structuredClone([...store].sort());
    const b = await requestB();
    await run(
      "extend",
      { name: NAME, outcomeSpec: JSON.stringify(b) },
      contextOver(store, dir),
    );
    await implementB(dir);
    // Back to request A, at the version it has. B is not published, so the
    // turn is refused until the builder says B's build is left.
    const turn = (leave: boolean) =>
      requestA().then((a) =>
        run(
          "revise",
          { name: NAME, outcomeSpec: JSON.stringify(a), leave },
          contextOver(store, dir),
        )
      );
    await assertRejects(() => turn(false), Error, "is not finished");
    // And not in this checkout, which holds B's work: revise refuses it.
    await assertRejects(
      () => turn(true),
      Error,
      "can't be built in this checkout",
    );
    assertEquals(store.get(`requests-${NAME}`)!.building, B_ID);
    // The turn is made in a checkout without B's work, such as main's.
    const away = await Deno.makeTempDir({ prefix: "factory-b-away-" });
    await Deno.rename(`${dir}/${B_DIR}`, `${away}/b`);
    await turn(true);
    await Deno.rename(`${away}/b`, `${dir}/${B_DIR}`);
    await Deno.remove(away, { recursive: true });
    assertEquals(store.get(`requests-${NAME}`)!.building, null);
    assertEquals(
      (store.get(`requests-${NAME}`)!.left as Array<{ request: string }>).map(
        (l) => l.request,
      ),
      [B_ID],
    );
    const { round, result } = await buildByName(
      dir,
      store,
      roundsA.latest.file,
    );
    for (const refusal of [round, result]) {
      assertStringIncludes(refusal, `holds request ${B_ID}`);
      assertStringIncludes(refusal, "has not been published");
      assertStringIncludes(refusal, "puddleworks-factory-revise");
    }
    const blocked = store.get(`readiness-${NAME}`)! as {
      ready: boolean;
      blockers: string[];
    };
    assertEquals(blocked.ready, false);
    assertStringIncludes(
      blocked.blockers.join("\n"),
      `holds request ${B_ID}`,
    );
    // A's rounds and build result are as they were.
    for (const [name, record] of recordsOfA) {
      if (name !== `readiness-${NAME}`) {
        assertEquals(store.get(name), record, name);
      }
    }

    // Turned to B again, B is built and published from this checkout.
    await run(
      "revise",
      { name: NAME, outcomeSpec: JSON.stringify(b) },
      contextOver(store, dir),
    );
    assertEquals(store.get(`requests-${NAME}`)!.building, B_ID);
    await run("visibility", {
      name: NAME,
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    }, contextOver(store, dir));
    const roundsB = await review(dir, store, `review-rounds-${NAME}.${B_ID}`);
    await checkReady(dir, store, roundsB.latest.file);
    await run("result", {
      name: NAME,
      buildRef: COMMIT,
      publishedVersion: "2026.12.04.1",
      publishedVisibility: "private",
    }, tiedGit(contextOver(store, dir)));
    const entry = (store.get(`requests-${NAME}`)!.requests as Array<
      { id: string; published?: string }
    >)[0];
    assertEquals([entry.id, entry.published], [B_ID, "2026.12.04.1"]);

    // B is published and merged, so a checkout that holds it may be A's.
    await run(
      "revise",
      { name: NAME, outcomeSpec: JSON.stringify(await requestA()) },
      contextOver(store, dir),
    );
    await implement(dir, "a fix for A");
    await setVersion(dir, "2026.12.05.1");
    await gitIn(dir, "add", "-A");
    await gitIn(dir, "commit", "-q", "-m", "patch");
    await run("round", { name: NAME }, contextOver(store, dir));
    assertEquals(
      (store.get(`review-rounds-${NAME}`)!.rounds as unknown[]).length,
      2,
    );
  });
});

// puddleworks-factory#231: an app this swamp repo never drafted is adopted
// by extend, then reviewed, checked and recorded for its request as any
// later request is.
Deno.test("extend end to end: an adopted app's request is reviewed, ready and recorded with its own source", async () => {
  await builtForA(A_DIR, async (dir) => {
    // Another swamp repo: none of the records of A's build are here.
    const store: Store = new Map();
    const b = await requestB();
    await run("extend", {
      name: NAME,
      outcomeSpec: JSON.stringify(b),
      targetDir: dir,
      adopt: true,
    }, contextOver(store, dir));
    assertEquals(
      (store.get(NAME) as { adopted?: unknown }).adopted !== undefined,
      true,
    );
    await implementB(dir);
    await run("visibility", {
      name: NAME,
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    }, contextOver(store, dir));
    const rounds = await review(dir, store, `review-rounds-${NAME}.${B_ID}`);
    assertEquals([rounds.latest.kind, rounds.latest.round], ["review", 1]);
    await checkReady(dir, store, rounds.latest.file);
    const ready = store.get(`readiness-${NAME}.${B_ID}`)! as {
      ready: boolean;
      summary: string;
      criteria: Array<{ id: string; ok: boolean }>;
    };
    assertEquals(ready.ready, true, ready.summary);
    assertEquals(ready.criteria.map((c) => [c.id, c.ok]), [["L1", true]]);
    await run("result", {
      name: NAME,
      buildRef: COMMIT,
      pullRequest: PR,
      publishedVersion: "2026.12.04.1",
      publishedVisibility: "private",
    }, tiedGit(contextOver(store, dir)));
    const result = store.get(`build-result-${NAME}.${B_ID}`)! as {
      source: unknown;
      published: { version: string };
      recipe: { phrases: string[] };
    };
    assertEquals(result.source, {
      url: b.request.url,
      version: 1,
      specHash: b.agreement.specHash,
    });
    assertEquals(result.published.version, "2026.12.04.1");
    assertEquals(result.recipe.phrases, [B_PHRASE]);
  });
});

// puddleworks-factory#225 part 2 (ADR 0029, review G1): after request B is
// published, B revised to version 2 counts the round B was published from
// again, since only spec/ changed and B's shipped tag already names version
// 2. The tag is held to B's own record, not request A's.
Deno.test("extend end to end: a later request revised after its publish counts its published round, its tag held to its own record", async () => {
  await builtForA(A_DIR, async (dir, store) => {
    await publishA(dir, store);
    const b = await requestB();
    await run(
      "extend",
      { name: NAME, outcomeSpec: JSON.stringify(b) },
      contextOver(store, dir),
    );
    await implementB(dir);
    // B's recipe tag says it was built for version 2 of B's spec.
    const file = `${dir}/workflows/workflow-send-orders.yaml`;
    const tagged = (await Deno.readTextFile(file)).replace(
      `"empty":"Nothing to order."}`,
      `"empty":"Nothing to order.","source":{"url":"${b.request.url}","version":2}}`,
    );
    assertStringIncludes(tagged, `"version":2}}`);
    await Deno.writeTextFile(file, tagged);
    await run("visibility", {
      name: NAME,
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    }, contextOver(store, dir));
    const record = `review-rounds-${NAME}.${B_ID}`;
    const roundsB = await review(dir, store, record);
    await checkReady(dir, store, roundsB.latest.file);
    const readyB = () =>
      store.get(`readiness-${NAME}.${B_ID}`)! as {
        ready: boolean;
        blockers: string[];
        summary: string;
      };
    assertEquals(readyB().ready, true, readyB().blockers.join("\n"));
    await run("result", {
      name: NAME,
      buildRef: COMMIT,
      pullRequest: PR,
      publishedVersion: "2026.12.04.1",
      publishedVisibility: "private",
    }, tiedGit(contextOver(store, dir)));
    assertEquals(store.get(record)!.published, "2026.12.04.1");

    // B is revised to version 2: only spec/ changes.
    const b2 = await outcome((s) => {
      Object.assign(s, structuredClone(b));
      s.specification.version = 2;
      s.specification.changeSummary = "Orders go out on Mondays too.";
    });
    const hash = await contentHash(dir);
    await run(
      "revise",
      { name: NAME, outcomeSpec: JSON.stringify(b2) },
      contextOver(store, dir),
    );
    assertEquals(await contentHash(dir), hash);
    await gitIn(dir, "add", "-A");
    await gitIn(dir, "commit", "-q", "-m", "revise B to v2");
    await checkReady(dir, store, roundsB.latest.file);
    assertEquals(readyB().ready, true, readyB().blockers.join("\n"));
    assertStringIncludes(
      readyB().summary,
      "the review of 2026.12.04.1 as published, since only spec/ changed",
    );
    assertEquals(
      (store.get(record)! as { rounds: unknown[] }).rounds.length,
      1,
    );
  });
});
