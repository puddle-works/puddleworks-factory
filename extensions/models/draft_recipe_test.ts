/**
 * Tests for the recipe the draft model writes beside a new app, and how
 * readiness and the build result report it.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_recipe_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.12";
import { model, renderDraft } from "./draft.ts";
import { DRAFT_LINE, recipeFromWorkflow } from "../lib/recipes.ts";
import { parseAppSpec } from "../contracts/app_spec_v1.ts";
import { REVIEW_DIMENSIONS } from "../lib/readiness.ts";
import {
  appCheckout,
  approved,
  builtAs,
  cleanHistory,
  NAMES_FILE,
  readyInHand,
  tied,
} from "../lib/target_testing.ts";
import {
  FAKE_HASH,
  fakeQuality,
  finishSkeleton,
  passingTests,
  reviewPathFor,
  roundRecord,
} from "../lib/evidence_testing.ts";
import {
  fakeRegistry,
  registrySwamp,
  stubRegistry,
} from "../lib/registry_testing.ts";

/** Every package published up to a far version: these tests are about something else (#161). */
const ANY_REGISTRY = fakeRegistry({ latest: "9999.12.31.1" });
// The one public publish here is listed; the stub lasts for this file.
stubRegistry(
  fakeRegistry({ public: { "@puddleworks/my-app": ["2026.12.03.1"] } }),
);

const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
  ),
);
const REPO = "https://github.com/example/my-app";
const REVIEW = reviewPathFor("@puddleworks/my-app");

function spec(over: Record<string, unknown> = {}) {
  return {
    ...EXAMPLE,
    name: "my-app",
    delivery: { method: "packaged_script" },
    specification: {
      ...EXAMPLE.specification,
      settings: [],
      inputs: [{
        name: "number",
        type: "integer",
        description: "The issue.",
        required: true,
      }, {
        name: "verbose",
        type: "boolean",
        description: "More.",
        required: false,
        default: false,
      }],
      output: "Each issue's {title}, one line each",
      recipe: {
        examples: [
          { phrase: "show issue 42?", answer: "Its title." },
          { phrase: "what's in issue 7", answer: "Its title." },
        ],
        pieces: [{ name: "number", shape: "int" }],
        whenEmpty: "No such issue.",
      },
      ...over,
    },
  };
}

function render(input: Record<string, unknown>) {
  const parsed = parseAppSpec(input);
  if (!parsed.ok) throw new Error(parsed.problems.join("; "));
  return renderDraft(parsed.spec, {
    now: new Date("2026-11-05T12:00:00Z"),
    uuid: "11111111-1111-4111-8111-111111111111",
    recipeUuid: "22222222-2222-4222-8222-222222222222",
    repository: REPO,
    typeScope: "@puddleworks",
  });
}

const fileOf = (files: ReturnType<typeof render>, path: string) =>
  files.find((f) => f.path === path)?.content;
const RECIPE_FILE = "workflows/workflow-my-app-recipe.yaml";
/** A call readiness makes to load the type for the app definition check. */
const typeCheck = (c: string[]) =>
  c.join(" ") === "repo init" ||
  ["extension source add", "behavior type describe"].includes(
    c.slice(0, 3).join(" "),
  );

Deno.test("recipe draft: a spec that fits gets a recipe workflow the engine accepts", () => {
  const files = render(spec());
  const text = fileOf(files, RECIPE_FILE)!;
  const workflow = parse(text) as Record<string, unknown> & {
    tags: Record<string, string>;
    inputs: unknown;
  };
  assertEquals(workflow.id, "22222222-2222-4222-8222-222222222222");
  assertEquals(workflow.name, "@puddleworks/my-app-recipe");
  assertEquals(workflow.tags.maxReruns, "3");
  assertEquals(workflow.tags.maxWallClock, "1m");
  const read = recipeFromWorkflow(workflow);
  if (!("recipe" in read)) throw new Error(read.error);
  const recipe = read.recipe as Record<string, unknown> & {
    pattern: string;
    each: { path: string; line: string };
  };
  assertEquals(recipe.id, "my-app");
  assertEquals(recipe.extension, "@puddleworks/my-app");
  assertEquals(recipe.method, "run");
  assertEquals(recipe.definition, "my-app-model");
  assertEquals(recipe.dataName, "result");
  assertEquals(recipe.inputs, { number: { capture: 1, as: "int" } });
  assertEquals(recipe.fixed, {});
  assertEquals(recipe.empty, "No such issue.");
  assertEquals(recipe.each, { path: "items", line: DRAFT_LINE });
  assertEquals(recipe.template, "Each issue's title, one line each\n{lines}");
  for (const phrase of ["show issue 42?", "what's in issue 7"]) {
    assertEquals(
      new RegExp(`^(?:${recipe.pattern})$`, "i").test(phrase),
      true,
      phrase,
    );
  }
  // The optional input stays out: the method's default applies.
  assertEquals(text.includes("verbose"), false);
});

Deno.test("recipe draft: a blank whenEmpty leaves empty out", () => {
  const s = spec();
  s.specification.recipe.whenEmpty = "   ";
  const workflow = parse(fileOf(render(s), RECIPE_FILE)!) as {
    tags: Record<string, string>;
  };
  assertEquals("empty" in JSON.parse(workflow.tags.puddlerouterRecipe), false);
});

Deno.test("recipe draft: the manifest lists it and carries the label", () => {
  const manifest = parse(fileOf(render(spec()), "manifest.yaml")!) as {
    labels: string[];
    workflows: string[];
  };
  assertEquals(manifest.labels, ["puddlerouter-recipe"]);
  assertEquals(manifest.workflows, [
    "workflow-my-app.yaml",
    "workflow-my-app-recipe.yaml",
  ]);
});

/** The recipe tag drafted for a spec with this source. */
function tagFor(source: Record<string, unknown> | undefined) {
  const { source: _s, ...rest } = spec() as Record<string, unknown>;
  const text = fileOf(
    render(source ? { ...rest, source } : rest),
    RECIPE_FILE,
  )!;
  const wf = parse(text) as { tags: { puddlerouterRecipe: string } };
  return JSON.parse(wf.tags.puddlerouterRecipe);
}

Deno.test("recipe draft: the tag carries the spec's source when the engine would keep it", () => {
  for (
    const url of [
      "https://example.com/requests/7",
      "https://example.com:8443/r?x=1#a",
      "http://localhost:8080/r/7",
      "http://127.0.0.1/r/7",
    ]
  ) {
    assertEquals(
      tagFor({ url, version: 3, specHash: "abc" }).source,
      { url, version: 3 },
      url,
    );
    assertEquals(tagFor({ url }).source, { url }, url);
  }
});

Deno.test("recipe draft: no source, or one the engine would refuse, leaves it out of the tag", () => {
  assertEquals("source" in tagFor(undefined), false);
  for (
    const url of [
      "http://example.com/r/7",
      "http://localhost.example.com/r/7",
      "http://192.168.1.5/r/7",
      "https://user@example.com/r/7",
      "https://user:pw@example.com/r/7",
      "http://user@localhost/r/7",
    ]
  ) assertEquals("source" in tagFor({ url }), false, url);
});

Deno.test("recipe draft: CLAUDE.md says how to finish it and when to remove it", () => {
  const claude = fileOf(render(spec()), "CLAUDE.md")!.replace(/\s+/g, " ");
  for (
    const part of [
      RECIPE_FILE,
      "each.line",
      '"show issue 42?"',
      "must not drop",
      "several steps",
      "manifest",
      "puddlerouter-recipe",
      "10 s",
      "latest stored result",
      "its own lock",
      "effects-read",
    ]
  ) assertStringIncludes(claude, part);
});

Deno.test("recipe draft: the entry workflow stays the third file, and no recipe changes nothing", () => {
  const { recipe: _r, ...without } = spec().specification;
  const plain = render({ ...spec(), specification: without });
  assertEquals(plain.some((f) => f.path.includes("recipe")), false);
  const manifest = fileOf(plain, "manifest.yaml")!;
  assertEquals(manifest.includes("labels"), false);
  assertEquals(fileOf(plain, "CLAUDE.md")!.includes("Recipe"), false);
  assertEquals(render(spec())[2].path, "workflows/workflow-my-app.yaml");
});

Deno.test("recipe draft: a spec that doesn't fit gets no recipe, and CLAUDE.md says why", () => {
  const files = render(spec({
    inputs: [{
      name: "note",
      type: "string",
      description: "Free text.",
      required: true,
    }],
    recipe: {
      examples: [{ phrase: "take a note", answer: "" }],
      pieces: [],
      whenEmpty: "",
    },
  }));
  assertEquals(fileOf(files, RECIPE_FILE), undefined);
  assertEquals(fileOf(files, "manifest.yaml")!.includes("labels"), false);
  assertStringIncludes(fileOf(files, "CLAUDE.md")!, '"note"');
});

// ---------------------------------------------------------------------------
// Through the model
// ---------------------------------------------------------------------------

function makeContext(swampCalls: string[][] = []) {
  const store = new Map<string, Record<string, unknown>>();
  return {
    globalArgs: { typeScope: "@puddleworks" },
    readHistory: cleanHistory,
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(
      _spec: string,
      name: string,
      data: Record<string, unknown>,
    ) {
      store.set(name, data);
      return Promise.resolve({ name });
    },
    readResource: (name: string) => Promise.resolve(store.get(name) ?? null),
    store,
    runTests: passingTests,
    runSwamp: registrySwamp(ANY_REGISTRY, (args: string[]) => {
      const quality = fakeQuality(args);
      if (quality) return quality;
      swampCalls.push(args);
      if (args[1] === "type") {
        return Promise.resolve({
          code: 0,
          stdout: JSON.stringify({ methods: [{ name: "run" }] }),
          stderr: "",
        });
      }
      const attributes = args.includes("match")
        ? {
          matched: true,
          recipeId: "my-app",
          captures: ["42"],
          effects: "write",
        }
        : { action: "would-ask", ok: true, text: "Would ask.", error: "" };
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ dataArtifacts: [{ attributes }] }),
        stderr: "",
      });
    }),
  };
}

async function drafted(
  input: Record<string, unknown>,
  fn: (dir: string, ctx: ReturnType<typeof makeContext>) => Promise<void>,
  swampCalls: string[][] = [],
) {
  const dir = await appCheckout(REPO, "factory-recipe-");
  try {
    const ctx = makeContext(swampCalls);
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({
          spec: JSON.stringify(input),
          targetDir: dir,
          repository: REPO,
        }),
      ),
      ctx,
    );
    // The build is the version the registry lists as published.
    await builtAs(dir, "2026.12.03.1");
    await finishSkeleton(dir);
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const readinessOf = async (
  dir: string,
  ctx: ReturnType<typeof makeContext>,
) => {
  const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
  const version = manifest.match(/^version: "(.+)"$/m)![1];
  ctx.store.set(
    "review-rounds-my-app",
    roundRecord("my-app", "@puddleworks/my-app", version),
  );
  await Deno.mkdir(`${dir}/swamp-extension-review`, { recursive: true });
  await Deno.writeTextFile(
    `${dir}/${REVIEW}`,
    JSON.stringify({
      extension: "@puddleworks/my-app",
      version,
      reviewedAt: "2026-10-26T16:00:00Z",
      dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" })),
    }),
  );
  await model.methods.visibility.execute(
    model.methods.visibility.arguments.parse({
      name: "my-app",
      quality: 100,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    }),
    ctx,
  );
  await model.methods.readiness.execute(
    model.methods.readiness.arguments.parse({ name: "my-app", review: REVIEW }),
    ctx,
  );
  return ctx.store.get("readiness-my-app")! as Record<string, unknown> & {
    blockers: string[];
    summary: string;
  };
};

const finish = async (dir: string) => {
  const path = `${dir}/${RECIPE_FILE}`;
  const text = await Deno.readTextFile(path);
  await Deno.writeTextFile(path, text.replace(DRAFT_LINE, "{title}"));
};

Deno.test("recipe through the model: render records the recipe it wrote", async () => {
  await drafted(spec(), async (dir, ctx) => {
    assertEquals(ctx.store.get("my-app")!.recipe, {
      examples: ["show issue 42?", "what's in issue 7"],
      pieces: ["number"],
      workflow: RECIPE_FILE,
    });
    assertEquals(
      (ctx.store.get("my-app")!.files as string[]).includes(RECIPE_FILE),
      true,
    );
    await Deno.stat(`${dir}/${RECIPE_FILE}`);
    assertStringIncludes(
      ctx.store.get("my-app")!.entryPointRef as string,
      "@puddleworks/my-app",
    );
    assertEquals(
      ctx.store.get("my-app")!.entryPointRef,
      "@puddleworks/my-app",
    );
  });
});

Deno.test("recipe through the model: render records why there is no recipe", async () => {
  const s = spec({ inputs: [] });
  await drafted(s, (_dir, ctx) => {
    const recipe = ctx.store.get("my-app")!.recipe as {
      reason: string;
      workflow?: string;
    };
    assertEquals(recipe.workflow, undefined);
    assertStringIncludes(recipe.reason, '"number"');
    return Promise.resolve();
  });
});

Deno.test("readiness through the model: a check the last run listed for after publishing stays listed", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    const first = await readinessOf(dir, ctx);
    ctx.store.set("readiness-my-app", { ...first, afterPublish: ["AC9"] });
    assertEquals((await readinessOf(dir, ctx)).afterPublish, ["AC9"]);
    // A list from another version is for that version.
    ctx.store.set("readiness-my-app", {
      ...first,
      version: "2020.01.01.1",
      afterPublish: ["AC9"],
    });
    assertEquals((await readinessOf(dir, ctx)).afterPublish, []);
  });
});

Deno.test("recipe through the model: readiness checks it and the build result reports it", async () => {
  const calls: string[][] = [];
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    const readiness = await readinessOf(dir, ctx);
    assertEquals(readiness.blockers, []);
    // The app may change things, so it isn't run, and each example says so.
    const detail =
      "The recipe engine routed this phrase to the app; the app was not run.";
    assertEquals(readiness.examples, [
      { phrase: "show issue 42?", passed: true, detail },
      { phrase: "what's in issue 7", passed: true, detail },
    ]);
    assertStringIncludes(
      readiness.recipe as string,
      "2 of 2 example phrases passed. Speed not timed",
    );
    assertStringIncludes(
      readiness.summary,
      "Recipe: 2 of 2 example phrases passed",
    );
    assertEquals(
      calls.some((c) => c.join(" ") === `extension source add ${dir} --json`),
      true,
    );
    await model.methods.result.execute(
      model.methods.result.arguments.parse({
        name: "my-app",
        buildRef: "draft/my-app",
      }),
      ctx,
    );
    const before = ctx.store.get("build-result-my-app")!;
    assertEquals(before.apiVersion, "puddleworks.dev/build-result/v2");
    assertEquals(before.examples, readiness.examples);
    // Nothing is published yet, so there is no published recipe to report.
    assertEquals("recipe" in before, false);
    await model.methods.result.execute(
      model.methods.result.arguments.parse({
        name: "my-app",
        buildRef: "draft/my-app",
        publishedVersion: "2026.12.03.1",
        publishedVisibility: "private",
      }),
      tied(ctx),
    );
    // The recipe as its tag says, with the agreed whenEmpty as its empty.
    assertEquals(ctx.store.get("build-result-my-app")!.recipe, {
      id: "my-app",
      phrases: ["show issue 42?", "what's in issue 7"],
      empty: "No such issue.",
    });
  }, calls);
  assertEquals(calls.filter((c) => c.includes("match")).length, 2);
});

/**
 * The build in hand passed readiness, as a published build did (#235): its
 * latest check, if any, keeps the checkout and recipe it found, with the
 * content hash `tied` gives result.
 */
const passed = (ctx: ReturnType<typeof makeContext>) => {
  const checked = ctx.store.get("readiness-my-app");
  if (!checked) return readyInHand(ctx.store, "my-app", "2026.12.03.1");
  ctx.store.set("readiness-my-app", {
    ...checked,
    ready: true,
    blockers: [],
    contentHash: FAKE_HASH,
  });
};

const publishedResult = async (ctx: ReturnType<typeof makeContext>) => {
  passed(ctx);
  const warnings: string[] = [];
  ctx.logger.warning = (...args: unknown[]) =>
    void warnings.push(JSON.stringify(args));
  await model.methods.result.execute(
    model.methods.result.arguments.parse({
      name: "my-app",
      buildRef: "draft/my-app",
      publishedVersion: "2026.12.03.1",
      publishedVisibility: "private",
    }),
    tied(ctx),
  );
  return {
    recipe: ctx.store.get("build-result-my-app")!.recipe,
    warnings: warnings.join(" "),
  };
};

const PUBLISHED_RECIPE = {
  id: "my-app",
  phrases: ["show issue 42?", "what's in issue 7"],
  empty: "No such issue.",
};

/** The draft record of a recipe added by hand: it names no recipe workflow. */
const forgetRecipe = (ctx: ReturnType<typeof makeContext>) => {
  const { recipe: _r, ...draft } = ctx.store.get("my-app")!;
  ctx.store.set("my-app", draft);
};

Deno.test("recipe through the model: a draft record with no recipe still reports the one the manifest lists", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    await readinessOf(dir, ctx);
    forgetRecipe(ctx);
    assertEquals((await publishedResult(ctx)).recipe, PUBLISHED_RECIPE);
  });
});

Deno.test("recipe through the model: the recipe is read from the checkout readiness checked", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    // A revision: the record still names the first build's worktree.
    ctx.store.set("my-app", {
      ...ctx.store.get("my-app")!,
      targetDir: `${dir}-removed-draft`,
    });
    await model.methods.readiness.execute(
      model.methods.readiness.arguments.parse({
        name: "my-app",
        review: REVIEW,
        targetDir: dir,
      }),
      ctx,
    );
    assertEquals((await publishedResult(ctx)).recipe, PUBLISHED_RECIPE);
  });
});

Deno.test("recipe through the model: with no recipe to find, the result says it left it out", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    await readinessOf(dir, ctx);
    forgetRecipe(ctx);
    await Deno.remove(`${dir}/${RECIPE_FILE}`);
    const { recipe, warnings } = await publishedResult(ctx);
    assertEquals(recipe, undefined);
    assertStringIncludes(warnings, "leaves out the recipe");
    assertStringIncludes(warnings, "puddlerouterRecipe");
  });
});

Deno.test("recipe through the model: two recipes and a record naming neither reports none", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    await readinessOf(dir, ctx);
    forgetRecipe(ctx);
    const second = "workflows/workflow-my-app-other.yaml";
    await Deno.copyFile(`${dir}/${RECIPE_FILE}`, `${dir}/${second}`);
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      manifest.replace(
        /^workflows:\n/m,
        "workflows:\n  - workflow-my-app-other.yaml\n",
      ),
    );
    const { recipe, warnings } = await publishedResult(ctx);
    assertEquals(recipe, undefined);
    assertStringIncludes(warnings, "workflow-my-app-other.yaml");
  });
});

// Two recipe workflows, their tags copied from @puddleworks/agent-exchange
// 2026.12.03.1 (Capture request #228), where the result left both out.
const EXCHANGE_EMPTY =
  "Nothing to pick up: no open handoff for factory and no agreed request you''re on.";
const HAND_RECIPE = `id: ae1c9fe3-8169-470d-b8da-9c56463e83e4
name: "@puddleworks/agent-exchange-recipe"
version: 1
tags:
  puddlerouterRecipe: '{"id":"agent-exchange-hand","extension":"@puddleworks/agent-exchange","pattern":"^hand #?([1-9][0-9]*) to factory(?: ?[?.!]+)?$","dataName":"result","inputs":{"number":{"capture":1,"as":"int"}},"template":"{text}","empty":"${EXCHANGE_EMPTY}"}'
inputs:
  type: object
  properties:
    number:
      type: integer
  required:
    - number
jobs:
  - name: main
    steps:
      - name: run
        task:
          type: model_method
          modelIdOrName: agent-exchange-model
          methodName: run
          inputs:
            number: \${{ inputs.number }}
`;
const PICK_UP_RECIPE = `id: 62d2f846-4688-4269-a598-02234b7dd6c9
name: "@puddleworks/agent-exchange-recipe-pick-up"
version: 1
tags:
  puddlerouterRecipe: '{"id":"agent-exchange-pick-up","extension":"@puddleworks/agent-exchange","pattern":"^pick up the last thing from capture(?: ?[?.!]+)?$","dataName":"result","inputs":{},"each":{"path":"items","line":"{name} #{number} {title}"},"template":"{text}","empty":"${EXCHANGE_EMPTY}"}'
jobs:
  - name: main
    steps:
      - name: run
        task:
          type: model_method
          modelIdOrName: agent-exchange-model
          methodName: run
          inputs:
            number: 0
`;
const PICK_UP = "pick up the last thing from capture";
const HAND = "hand #42 to factory";
const EMPTY = EXCHANGE_EMPTY.replace("''", "'");

/**
 * The agent-exchange checkout's two recipes: the draft's recipe file is the
 * hand recipe, and the manifest lists the pick-up recipe beside it, and any
 * `more` workflows as well.
 */
async function twoRecipes(dir: string, more: Record<string, string> = {}) {
  await Deno.writeTextFile(`${dir}/${RECIPE_FILE}`, HAND_RECIPE);
  const files = {
    "workflow-my-app-recipe-pick-up.yaml": PICK_UP_RECIPE,
    ...more,
  };
  const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
  await Deno.writeTextFile(
    `${dir}/manifest.yaml`,
    manifest.replace(
      /^workflows:\n/m,
      `workflows:\n${Object.keys(files).map((f) => `  - ${f}\n`).join("")}`,
    ),
  );
  for (const [file, text] of Object.entries(files)) {
    await Deno.writeTextFile(`${dir}/workflows/${file}`, text);
  }
}

/** The published result for `examples` as the builder passes them. */
const publishedWith = async (
  ctx: ReturnType<typeof makeContext>,
  examples: Array<{ phrase: string; passed: boolean }>,
) => {
  passed(ctx);
  const warnings: string[] = [];
  ctx.logger.warning = (...args: unknown[]) =>
    void warnings.push(JSON.stringify(args));
  await model.methods.result.execute(
    model.methods.result.arguments.parse({
      name: "my-app",
      buildRef: "draft/my-app",
      publishedVersion: "2026.12.03.1",
      publishedVisibility: "public",
      examples,
    }),
    tied(ctx),
  );
  const result = ctx.store.get("build-result-my-app")!;
  return {
    recipe: result.recipe,
    recipes: result.recipes,
    warnings: warnings.join(" "),
  };
};

/** In the order of the agreed phrases, though the draft recorded hand. */
const EXCHANGE_RECIPES = [
  { id: "agent-exchange-pick-up", phrases: [PICK_UP], empty: EMPTY },
  { id: "agent-exchange-hand", phrases: [HAND], empty: EMPTY },
];

Deno.test("recipe through the model: two published recipes are each reported with the phrases they answer", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await twoRecipes(dir);
    const { recipe, recipes, warnings } = await publishedWith(ctx, [
      { phrase: PICK_UP, passed: true },
      { phrase: HAND, passed: true },
    ]);
    assertEquals(recipe, undefined);
    assertEquals(recipes, EXCHANGE_RECIPES);
    assertEquals(warnings, "");
  });
});

Deno.test("recipe through the model: two recipes the manifest lists are reported when the draft names neither", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await twoRecipes(dir);
    forgetRecipe(ctx);
    const { recipe, recipes } = await publishedWith(ctx, [
      { phrase: PICK_UP, passed: true },
      { phrase: HAND, passed: true },
    ]);
    assertEquals(recipe, undefined);
    assertEquals(recipes, EXCHANGE_RECIPES);
    // The order is the agreed phrases', not the manifest's.
    const turned = await publishedWith(ctx, [
      { phrase: HAND, passed: true },
      { phrase: PICK_UP, passed: true },
    ]);
    assertEquals(turned.recipes, [...EXCHANGE_RECIPES].reverse());
  });
});

Deno.test("recipe through the model: a phrase is matched as the router does, whole and in any case", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await twoRecipes(dir);
    const { recipes } = await publishedWith(ctx, [
      { phrase: "Pick Up the last thing from Capture?", passed: true },
      { phrase: HAND, passed: true },
      { phrase: "hand #7 to factory", passed: true },
    ]);
    assertEquals(recipes, [
      {
        id: "agent-exchange-pick-up",
        phrases: ["Pick Up the last thing from Capture?"],
        empty: EMPTY,
      },
      {
        id: "agent-exchange-hand",
        phrases: [HAND, "hand #7 to factory"],
        empty: EMPTY,
      },
    ]);
  });
});

Deno.test("recipe through the model: a passed phrase no recipe answers leaves the recipes out, and says which", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await twoRecipes(dir);
    const { recipe, recipes, warnings } = await publishedWith(ctx, [
      { phrase: PICK_UP, passed: true },
      { phrase: HAND, passed: true },
      // Part of the turn isn't enough: the pattern must match it whole.
      { phrase: `please ${HAND}`, passed: true },
    ]);
    assertEquals([recipe, recipes], [undefined, undefined]);
    assertStringIncludes(warnings, "leaves out the recipe");
    assertStringIncludes(warnings, `please ${HAND}`);
  });
});

Deno.test("recipe through the model: a phrase two recipes both answer leaves the recipes out, and names them", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await twoRecipes(dir, {
      "workflow-my-app-recipe-any-hand.yaml": HAND_RECIPE
        .replace('"agent-exchange-hand"', '"agent-exchange-any-hand"')
        .replace("^hand #?([1-9][0-9]*)", "^hand #?([0-9]+)"),
    });
    const { recipe, recipes, warnings } = await publishedWith(ctx, [
      { phrase: PICK_UP, passed: true },
      { phrase: HAND, passed: true },
    ]);
    assertEquals([recipe, recipes], [undefined, undefined]);
    assertStringIncludes(warnings, HAND);
    assertStringIncludes(warnings, "agent-exchange-hand");
    assertStringIncludes(warnings, "agent-exchange-any-hand");
  });
});

Deno.test("recipe through the model: a recipe that answers no agreed phrase isn't listed", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await twoRecipes(dir, {
      "workflow-my-app-recipe-other.yaml": PICK_UP_RECIPE
        .replace('"agent-exchange-pick-up"', '"agent-exchange-other"')
        .replace("^pick up the last", "^drop the last"),
    });
    const both = await publishedWith(ctx, [
      { phrase: PICK_UP, passed: true },
      { phrase: HAND, passed: true },
      // A phrase that failed the check is answered by no recipe.
      { phrase: "drop the last thing from capture", passed: false },
    ]);
    assertEquals(both.recipes, EXCHANGE_RECIPES);
    assertEquals(both.warnings, "");
    // When only one of them answers an agreed phrase, it is the recipe.
    const one = await publishedWith(ctx, [
      { phrase: PICK_UP, passed: false },
      { phrase: HAND, passed: true },
    ]);
    assertEquals([one.recipe, one.recipes], [EXCHANGE_RECIPES[1], undefined]);
  });
});

Deno.test("recipe through the model: two recipes with one id leave the recipes out", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await twoRecipes(dir, {
      "workflow-my-app-recipe-twin.yaml": PICK_UP_RECIPE
        .replace('"agent-exchange-pick-up"', '"agent-exchange-hand"')
        .replace("^pick up the last", "^drop the last"),
    });
    const { recipe, recipes, warnings } = await publishedWith(ctx, [
      { phrase: PICK_UP, passed: true },
      { phrase: HAND, passed: true },
      { phrase: "drop the last thing from capture", passed: true },
    ]);
    assertEquals([recipe, recipes], [undefined, undefined]);
    assertStringIncludes(warnings, "workflow-my-app-recipe-twin.yaml");
    assertStringIncludes(warnings, "agent-exchange-hand");
  });
});

Deno.test("recipe through the model: a blank whenEmpty blocks readiness, so no published result is recorded", async () => {
  const base = spec().specification.recipe;
  await drafted(
    spec({ recipe: { ...base, whenEmpty: "" } }),
    async (dir, ctx) => {
      await finish(dir);
      const readiness = await readinessOf(dir, ctx);
      assertStringIncludes(readiness.blockers.join(" "), "no empty answer");
      await assertRejects(
        () =>
          model.methods.result.execute(
            model.methods.result.arguments.parse({
              name: "my-app",
              buildRef: "draft/my-app",
              publishedVersion: "2026.12.03.1",
              publishedVisibility: "private",
            }),
            tied(ctx),
          ),
        Error,
        "no empty answer",
      );
      assertEquals(ctx.store.has("build-result-my-app"), false);
    },
  );
});

Deno.test("recipe through the model: the draft's each.line left in blocks readiness", async () => {
  await drafted(spec(), async (dir, ctx) => {
    const readiness = await readinessOf(dir, ctx);
    assertStringIncludes(readiness.blockers.join(" "), "each.line");
  });
});

const FREE_TEXT = {
  inputs: [{
    name: "note",
    type: "string",
    description: "Free text.",
    required: true,
  }],
  recipe: {
    examples: [{ phrase: "take a note", answer: "" }],
    pieces: [],
    whenEmpty: "",
  },
};

Deno.test("recipe through the model: no recipe leaves examples out, and says why", async () => {
  const calls: string[][] = [];
  await drafted(spec(FREE_TEXT), async (dir, ctx) => {
    const readiness = await readinessOf(dir, ctx);
    assertEquals(readiness.blockers, []);
    assertEquals("examples" in readiness, false);
    assertStringIncludes(readiness.recipe as string, '"note"');
    assertStringIncludes(readiness.summary, "Recipe: none.");
    // The whole reason, not its first hundred characters.
    assertStringIncludes(readiness.summary, "taken from the phrase.");
    await model.methods.result.execute(
      model.methods.result.arguments.parse({
        name: "my-app",
        buildRef: "draft/my-app",
      }),
      ctx,
    );
    assertEquals("examples" in ctx.store.get("build-result-my-app")!, false);
  }, calls);
  // Only the app definition's type check, never the recipe engine.
  assertEquals(calls.filter((c) => !typeCheck(c)), []);
});

Deno.test("recipe through the model: a required number with no piece blocks, it isn't free text", async () => {
  await drafted(
    spec({
      inputs: [{
        name: "number",
        type: "integer",
        description: "An issue number.",
        required: true,
      }],
      recipe: {
        examples: [{ phrase: "show the notes", answer: "" }],
        pieces: [],
        whenEmpty: "",
      },
    }),
    async (dir, ctx) => {
      const readiness = await readinessOf(dir, ctx);
      assertStringIncludes(readiness.blockers.join(" "), '"number"');
      assertEquals(readiness.summary.includes("Recipe: none."), false);
    },
  );
});

Deno.test("recipe through the model: a spec that could have a recipe blocks until it does", async () => {
  await drafted(spec({ inputs: [] }), async (dir, ctx) => {
    const readiness = await readinessOf(dir, ctx);
    assertStringIncludes(readiness.blockers.join(" "), '"number"');
    assertEquals(readiness.summary.includes("Recipe: none."), false);
  });
});

Deno.test("recipe through the model: a result after a new draft doesn't report the old draft's phrases", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    await readinessOf(dir, ctx);
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({
          spec: JSON.stringify(spec({
            recipe: {
              examples: [{ phrase: "show ticket 9", answer: "" }],
              pieces: [{ name: "number", shape: "int" }],
              whenEmpty: "",
            },
          })),
          targetDir: dir,
          repository: REPO,
          overwrite: true,
        }),
      ),
      ctx,
    );
    await finishSkeleton(dir);
    await model.methods.result.execute(
      model.methods.result.arguments.parse({
        name: "my-app",
        buildRef: "draft/my-app",
      }),
      ctx,
    );
    assertEquals("examples" in ctx.store.get("build-result-my-app")!, false);
  });
});

Deno.test("recipe through the model: examples the builder passes still win", async () => {
  await drafted(spec(), async (dir, ctx) => {
    await finish(dir);
    await readinessOf(dir, ctx);
    const given = [{ phrase: "show issue 42?", passed: false, detail: "No." }];
    await model.methods.result.execute(
      model.methods.result.arguments.parse({
        name: "my-app",
        buildRef: "draft/my-app",
        examples: given,
      }),
      ctx,
    );
    assertEquals(ctx.store.get("build-result-my-app")!.examples, given);
  });
});

Deno.test("recipe through the model: a spec without a recipe never starts swamp", async () => {
  const calls: string[][] = [];
  const { recipe: _r, ...without } = spec().specification;
  await drafted({ ...spec(), specification: without }, async (dir, ctx) => {
    const readiness = await readinessOf(dir, ctx);
    assertEquals(readiness.blockers, []);
    assertEquals(readiness.recipe, null);
    assertEquals(readiness.summary.includes("Recipe"), false);
  }, calls);
  // Only the app definition's type check, never the recipe engine.
  assertEquals(calls.filter((c) => !typeCheck(c)), []);
});
