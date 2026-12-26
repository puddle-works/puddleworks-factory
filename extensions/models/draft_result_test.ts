/**
 * Tests for the draft model's `result` method: after a build, write a
 * puddleworks.dev/build-result/v1 that says what was built and where.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_result_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { io, model } from "./draft.ts";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import {
  type FakeRegistry,
  fakeRegistry,
  registrySwamp,
  stubRegistry,
} from "../lib/registry_testing.ts";
import { parseBuildResultV2 as parseBuildResult } from "../contracts/build_result_v2.ts";
import {
  appCheckout,
  approved,
  builtAs,
  gitIn,
  NO_GLOBAL_GIT,
  tied,
} from "../lib/target_testing.ts";
import { FAKE_HASH, fakeQuality } from "../lib/evidence_testing.ts";
import { gitRunner as tieRunnerOf } from "../lib/git.ts";
import type { SwampRun } from "../lib/recipe_check.ts";

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);

const REPO = "https://github.com/example/my-apps";
const PR = "https://github.com/example/my-apps/pull/42";

/**
 * A context that keeps what is written, so a later method can read it. Its
 * git and swamp answer result's tie to buildRef (#235) as `tied` does.
 */
function makeContext() {
  const store = new Map<string, Record<string, unknown>>();
  const writes: Array<{ specName: string; name: string }> = [];
  const ctx = {
    globalArgs: { typeScope: "@puddleworks" },
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(
      specName: string,
      name: string,
      data: Record<string, unknown>,
    ) {
      writes.push({ specName, name });
      store.set(name, data);
      return Promise.resolve({ name });
    },
    readResource(name: string) {
      return Promise.resolve(store.get(name) ?? null);
    },
    store,
    writes,
  };
  return tied(ctx);
}

async function withDraft(
  fn: (dir: string, ctx: ReturnType<typeof makeContext>) => Promise<void>,
  spec = EXAMPLE_TEXT,
) {
  const dir = await appCheckout(REPO, "puddle-apps-");
  try {
    const ctx = makeContext();
    await model.methods.render.execute(
      await approved({
        spec,
        targetDir: dir,
        repository: REPO,
        overwrite: false,
        visibility: "public",
      }),
      ctx,
    );
    // The build each test records as published is 2026.10.26.1.
    await builtAs(dir, "2026.10.26.1");
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

function resultArgs(overrides: Record<string, unknown> = {}) {
  return model.methods.result.arguments.parse({
    name: "obsidian-puddle-scanner",
    repository: REPO,
    buildRef: "draft/obsidian-puddle-scanner",
    pullRequest: PR,
    ...overrides,
  });
}

Deno.test("result: records a build-result/v2 for the last draft", async () => {
  await withDraft(async (_dir, ctx) => {
    await model.methods.result.execute(resultArgs(), ctx);
    const last = ctx.writes.at(-1)!;
    assertEquals(last.specName, "buildResult");
    assertEquals(last.name, "build-result-obsidian-puddle-scanner");
    const parsed = parseBuildResult(ctx.store.get(last.name));
    assertEquals(parsed.ok, true, JSON.stringify(parsed));
    if (!parsed.ok) return;
    const { builtAt: _b, ...rest } = parsed.result;
    assertEquals(rest, {
      apiVersion: "puddleworks.dev/build-result/v2",
      kind: "BuildResult",
      name: "obsidian-puddle-scanner",
      extension: "@puddleworks/obsidian-puddle-scanner",
      entryPointRef: "@puddleworks/obsidian-scan",
      repository: REPO,
      buildRef: "draft/obsidian-puddle-scanner",
      pullRequest: PR,
      appDefinition: "obsidian-puddle-scanner.app-definition.json",
    });
  });
});

// The draft already knows its repository, so the result need not be told again.
Deno.test("result: the repository defaults to the draft's", async () => {
  await withDraft(async (_dir, ctx) => {
    const args = model.methods.result.arguments.parse({
      name: "obsidian-puddle-scanner",
      buildRef: "draft/obsidian-puddle-scanner",
    });
    await model.methods.result.execute(args, ctx);
    const written = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals(written.repository, REPO);
  });
});

Deno.test("result: out writes the same build result to a file", async () => {
  await withDraft(async (dir, ctx) => {
    const out = `${dir}/out/build-result.json`;
    await model.methods.result.execute(resultArgs({ out }), ctx);
    const written = JSON.parse(await Deno.readTextFile(out));
    assertEquals(
      written,
      ctx.store.get("build-result-obsidian-puddle-scanner"),
    );
  });
});

Deno.test("result: says where it wrote the out file", async () => {
  await withDraft(async (dir, ctx) => {
    const out = `${dir}/out/build-result.json`;
    const logged: string[] = [];
    await model.methods.result.execute(resultArgs({ out }), {
      ...ctx,
      logger: {
        debug: () => {},
        info: (msg: string, props?: Record<string, unknown>) =>
          logged.push(`${msg} ${JSON.stringify(props ?? {})}`),
        warning: () => {},
      },
    });
    const line = logged.find((l) => l.includes("{out}"));
    assertEquals(line?.includes(JSON.stringify(out)), true, logged.join("\n"));
  });
});

Deno.test("result: an out with no directory writes that file and the app definition, and no folder", async () => {
  await withDraft(async (_dir, ctx) => {
    const cwd = await Deno.makeTempDir({ prefix: "factory-result-" });
    const before = Deno.cwd();
    Deno.chdir(cwd);
    try {
      await model.methods.result.execute(
        resultArgs({ out: "build-result.json" }),
        ctx,
      );
      const names = [];
      for await (const e of Deno.readDir(cwd)) names.push(e.name);
      assertEquals(names.sort(), [
        "build-result.json",
        "obsidian-puddle-scanner.app-definition.json",
      ]);
    } finally {
      Deno.chdir(before);
      await Deno.remove(cwd, { recursive: true });
    }
  });
});

Deno.test("result: a blank pull request or out is left out", async () => {
  await withDraft(async (dir, ctx) => {
    await model.methods.result.execute(
      resultArgs({ pullRequest: "", out: "" }),
      ctx,
    );
    const data = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals("pullRequest" in data, false);
    assertEquals([...Deno.readDirSync(dir)].map((e) => e.name).sort(), [
      ".git",
      ".github",
      ".gitignore",
      ".swamp.yaml",
      "CLAUDE.md",
      "LICENSE",
      "README.md",
      "extensions",
      "manifest.yaml",
      "obsidian-puddle-scanner.app-definition.json",
      "spec",
      "workflows",
    ]);
  });
});

Deno.test("result: with no draft for the name it says what to run", async () => {
  const ctx = makeContext();
  const err = await assertRejects(
    () => model.methods.result.execute(resultArgs(), ctx),
    Error,
  );
  assertStringIncludes(err.message, "obsidian-puddle-scanner");
  assertStringIncludes(err.message, "@puddleworks/puddleworks-factory-build");
  assertEquals(ctx.writes.length, 0);
});

Deno.test("result: a link that is not https writes nothing", async () => {
  await withDraft(async (_dir, ctx) => {
    const before = ctx.writes.length;
    const err = await assertRejects(
      () =>
        model.methods.result.execute(
          resultArgs({ repository: "git@github.com:puddle-works/x.git" }),
          ctx,
        ),
      Error,
    );
    assertStringIncludes(err.message, "repository");
    assertEquals(ctx.writes.length, before);
  });
});

Deno.test("result: a repository with a login in it writes nothing", async () => {
  await withDraft(async (_dir, ctx) => {
    const before = ctx.writes.length;
    const err = await assertRejects(
      () =>
        model.methods.result.execute(
          resultArgs({
            repository: "https://x-access-token:s3cret@github.com/example/x",
          }),
          ctx,
        ),
      Error,
      "login",
    );
    assertEquals(err.message.includes("s3cret"), false, err.message);
    assertEquals(ctx.writes.length, before);
  });
});

Deno.test("result: a pull request with a login or query writes nothing", async () => {
  await withDraft(async (_dir, ctx) => {
    const before = ctx.writes.length;
    for (
      const pullRequest of [
        "https://bot:pw@github.com/acme/app/pull/1",
        "https://github.com/acme/app/pull/1?token=SEKRET_PR",
      ]
    ) {
      const err = await assertRejects(
        () => model.methods.result.execute(resultArgs({ pullRequest }), ctx),
        Error,
        "pullRequest",
      );
      for (const s of ["bot:pw", "SEKRET_PR"]) {
        assertEquals(err.message.includes(s), false, err.message);
      }
    }
    assertEquals(ctx.writes.length, before);
  });
});

Deno.test("result: carries where the spec was agreed into the build result", async () => {
  const source = {
    url: "http://localhost:3001/requests/8f0c6a52",
    version: 2,
    specHash: "3736f9d3",
  };
  const spec = JSON.stringify({ ...JSON.parse(EXAMPLE_TEXT), source });
  await withDraft(async (_dir, ctx) => {
    await model.methods.result.execute(resultArgs(), ctx);
    const parsed = parseBuildResult(
      ctx.store.get("build-result-obsidian-puddle-scanner"),
    );
    assertEquals(parsed.ok, true, JSON.stringify(parsed));
    if (parsed.ok) assertEquals(parsed.result.source, source);
  }, spec);
});

Deno.test("result: a spec with no source gives a build result with none", async () => {
  await withDraft(async (_dir, ctx) => {
    await model.methods.result.execute(resultArgs(), ctx);
    const data = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals("source" in data, false);
  });
});

Deno.test("result: records the published version and visibility", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    readinessListing(ctx, dir, []);
    await model.methods.result.execute(
      resultArgs({
        publishedVersion: "2026.10.26.1",
        publishedVisibility: "public",
      }),
      ctx,
    );
    const data = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals(data.published, {
      version: "2026.10.26.1",
      visibility: "public",
    });
  });
});

Deno.test("result: a published version needs its visibility, and the other way round", async () => {
  await withDraft(async (_dir, ctx) => {
    for (
      const extra of [
        { publishedVersion: "2026.10.26.1" },
        { publishedVisibility: "private" },
      ]
    ) {
      const before = ctx.writes.length;
      const err = await assertRejects(
        () => model.methods.result.execute(resultArgs(extra), ctx),
        Error,
      );
      assertStringIncludes(err.message, "publishedVersion");
      assertStringIncludes(err.message, "publishedVisibility");
      assertEquals(ctx.writes.length, before);
    }
  });
});

Deno.test("result: blank published inputs record nothing published", async () => {
  await withDraft(async (_dir, ctx) => {
    await model.methods.result.execute(
      resultArgs({ publishedVersion: "", publishedVisibility: "" }),
      ctx,
    );
    const data = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals("published" in data, false);
  });
});

Deno.test("result: what it stores and logs has no URL login, query or secret", async () => {
  await withDraft(async (dir, ctx) => {
    const logged: string[] = [];
    const logging = {
      ...ctx,
      logger: {
        debug: () => {},
        info: (msg: string, props?: Record<string, unknown>) => {
          logged.push(`${msg} ${JSON.stringify(props ?? {})}`);
        },
        warning: () => {},
      },
    };
    const out = `${dir}/build-result.json`;
    await model.methods.result.execute(
      resultArgs({ buildRef: "https://u:pw1@x.acme.io/b?token=SEKRET1", out }),
      logging,
    );
    const stored = JSON.stringify(
      ctx.store.get("build-result-obsidian-puddle-scanner"),
    );
    const file = await Deno.readTextFile(out);
    for (const text of [stored, file, ...logged]) {
      for (const s of ["pw1", "SEKRET1"]) {
        assertEquals(text.includes(s), false, text);
      }
    }
    assertStringIncludes(stored, "https://x.acme.io/b");
  });
});

const EXAMPLES = [
  { phrase: "which notes need a request", passed: true },
  {
    phrase: "what is waiting in my vault",
    passed: false,
    detail: "Answered for one folder only.",
  },
];

Deno.test("result: records how each example went", async () => {
  await withDraft(async (_dir, ctx) => {
    await model.methods.result.execute(resultArgs({ examples: EXAMPLES }), ctx);
    const parsed = parseBuildResult(
      ctx.store.get("build-result-obsidian-puddle-scanner"),
    );
    assertEquals(parsed.ok, true, JSON.stringify(parsed));
    if (parsed.ok) assertEquals(parsed.result.examples, EXAMPLES);
  });
});

// Workflows pass [] for an input left blank. An empty list would say every
// example had been checked when none was, so it is left out.
Deno.test("result: blank or empty examples are left out", async () => {
  await withDraft(async (_dir, ctx) => {
    for (const examples of ["", [], undefined]) {
      await model.methods.result.execute(resultArgs({ examples }), ctx);
      const data = ctx.store.get("build-result-obsidian-puddle-scanner")!;
      assertEquals("examples" in data, false, JSON.stringify(examples));
    }
  });
});

Deno.test("result: examples out of shape are refused before anything is written", () => {
  for (
    const examples of [
      [{ phrase: "no outcome" }],
      [{ phrase: "", passed: true }],
      [{ phrase: "x", passed: true, detail: "z".repeat(2_001) }],
      Array(51).fill({ phrase: "x", passed: true }),
      "not a list",
    ]
  ) {
    assertEquals(
      model.methods.result.arguments.safeParse({
        name: "obsidian-puddle-scanner",
        buildRef: "draft/obsidian-puddle-scanner",
        examples,
      }).success,
      false,
      JSON.stringify(examples).slice(0, 80),
    );
  }
});

Deno.test("result: an example's detail keeps no URL login, query or secret", async () => {
  await withDraft(async (dir, ctx) => {
    const out = `${dir}/build-result.json`;
    await model.methods.result.execute(
      resultArgs({
        out,
        examples: [{
          phrase: "which notes need a request",
          passed: false,
          detail: "Fetching https://u:pw1@x.acme.io/b?token=SEKRET1 failed.",
        }],
      }),
      ctx,
    );
    const stored = JSON.stringify(
      ctx.store.get("build-result-obsidian-puddle-scanner"),
    );
    for (const text of [stored, await Deno.readTextFile(out)]) {
      for (const s of ["pw1", "SEKRET1"]) {
        assertEquals(text.includes(s), false, text);
      }
    }
  });
});

// ADR-004: the build result points to the app definition, and a copy goes
// beside its out file, so whoever reads the result has both.
Deno.test("result: names the app definition and writes a copy beside out", async () => {
  await withDraft(async (dir, ctx) => {
    const out = `${dir}/out/build-result.json`;
    await model.methods.result.execute(resultArgs({ out }), ctx);
    const file = "obsidian-puddle-scanner.app-definition.json";
    assertEquals(
      ctx.store.get("build-result-obsidian-puddle-scanner")!.appDefinition,
      file,
    );
    assertEquals(
      await Deno.readTextFile(`${dir}/out/${file}`),
      await Deno.readTextFile(`${dir}/${file}`),
    );
  });
});

Deno.test("result: with no app definition it leaves the field out, and says why", async () => {
  await withDraft(async (dir, ctx) => {
    await Deno.remove(`${dir}/obsidian-puddle-scanner.app-definition.json`);
    const warned: string[] = [];
    await model.methods.result.execute(resultArgs(), {
      ...ctx,
      logger: {
        ...ctx.logger,
        warning: (msg: string, props?: Record<string, unknown>) =>
          warned.push(`${msg} ${JSON.stringify(props ?? {})}`),
      },
    });
    const data = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals("appDefinition" in data, false);
    assertStringIncludes(warned.join("\n"), "leaves out the app definition");
  });
});

/** A current readiness record that listed these checks for after publishing. */
function readinessListing(
  ctx: ReturnType<typeof makeContext>,
  dir: string,
  afterPublish: string[],
  {
    ready = true,
    version = "2026.10.26.1",
    minutes = 1,
    blockers = [] as string[],
    contentHash = FAKE_HASH as string | null | undefined,
  } = {},
) {
  ctx.store.set("readiness-obsidian-puddle-scanner", {
    name: "obsidian-puddle-scanner",
    targetDir: dir,
    ready,
    package: "@puddleworks/obsidian-puddle-scanner",
    version,
    visibility: "public",
    recommendation: "public",
    reviewFile: "",
    review: null,
    criteria: [],
    blockers,
    afterPublish,
    ...(contentHash === undefined ? {} : { contentHash }),
    summary: "",
    pullRequest: PR,
    commit: null,
    assessedAt: new Date(Date.now() + minutes * 60_000).toISOString(),
  });
}

Deno.test("result: a check readiness listed for after publishing can't be dropped or failed", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    readinessListing(ctx, dir, ["AC9"]);
    const published = resultArgs({
      publishedVersion: "2026.10.26.1",
      publishedVisibility: "public",
    });
    const before = ctx.writes.length;
    const refuses = async (text: string | null) => {
      await Deno.mkdir(`${dir}/spec`, { recursive: true });
      if (text === null) {
        await Deno.remove(`${dir}/spec/acceptance.json`).catch(() => {});
      } else await Deno.writeTextFile(`${dir}/spec/acceptance.json`, text);
      const err = await assertRejects(
        () => model.methods.result.execute(published, ctx),
        Error,
      );
      assertStringIncludes(err.message, "AC9");
      assertEquals(ctx.writes.length, before);
    };
    const with9 = (manual: unknown) =>
      JSON.stringify({ criteria: [{ id: "AC9", tests: [], manual }] });
    // The map is missing.
    await refuses(null);
    // A failed check, without "after".
    await refuses(with9({ check: "Pull it", by: "lead", passed: false }));
    // The entry is gone.
    await refuses(JSON.stringify({ criteria: [] }));
    // Passed, with no check or by.
    await refuses(with9({ after: "publish", passed: true }));
    await Deno.writeTextFile(
      `${dir}/spec/acceptance.json`,
      with9({
        check: "Pulled it",
        by: "reviewer",
        after: "publish",
        passed: true,
        version: "2026.10.26.1",
      }),
    );
    await model.methods.result.execute(published, ctx);
    assertEquals(ctx.writes.length, before + 1);
  });
});

Deno.test("result: a published version waits for the checks to run after publishing", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const map = (passed?: boolean) =>
      Deno.writeTextFile(
        `${dir}/spec/acceptance.json`,
        JSON.stringify({
          criteria: [{
            id: "AC9",
            tests: [],
            manual: {
              check: "Pull the release on the desk",
              by: "lead",
              after: "publish",
              ...(passed === undefined
                ? {}
                : { passed, version: "2026.10.26.1" }),
            },
          }],
        }),
      );
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    await map();
    readinessListing(ctx, dir, []);
    const published = resultArgs({
      publishedVersion: "2026.10.26.1",
      publishedVisibility: "public",
    });
    const before = ctx.writes.length;
    const err = await assertRejects(
      () => model.methods.result.execute(published, ctx),
      Error,
    );
    assertStringIncludes(err.message, "AC9");
    assertStringIncludes(err.message, "after publishing");
    assertEquals(ctx.writes.length, before);
    // Nothing published yet: the branch's result doesn't wait for it.
    await model.methods.result.execute(resultArgs(), ctx);
    assertEquals(ctx.writes.length, before + 1);
    await map(true);
    await model.methods.result.execute(published, ctx);
    const data = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals(
      (data.published as { version: string }).version,
      "2026.10.26.1",
    );
  });
});

// #161, ADR 0022: a published version is recorded only when the registry
// stands behind it. Every case here uses the fake registry; none asks the
// real one.
const PKG = "@puddleworks/obsidian-puddle-scanner";
const RESULT = "build-result-obsidian-puddle-scanner";

async function publishAs(
  ctx: ReturnType<typeof makeContext>,
  reg: FakeRegistry,
  version: string,
  visibility: "public" | "private",
) {
  using _fetch = stubRegistry(reg);
  return await model.methods.result.execute(
    resultArgs({ publishedVersion: version, publishedVisibility: visibility }),
    { ...ctx, runSwamp: registrySwamp(reg, ctx.runSwamp) },
  );
}

/** The call is refused with `text`, and nothing is written. */
async function refused(
  ctx: ReturnType<typeof makeContext>,
  call: () => Promise<unknown>,
  text: string,
) {
  const before = ctx.writes.length;
  const e = await assertRejects(call, Error, text);
  assertStringIncludes(e.message, "Nothing was recorded");
  assertEquals(ctx.writes.length, before);
  assertEquals(ctx.store.has(RESULT), false);
  return e;
}

// #235: a published version is recorded only for a build whose latest
// readiness check since the render is at that version and ready, with the
// content hash it checked.
Deno.test("result: with publishedVersion, no readiness check since the render is refused", async () => {
  await withDraft(async (dir, ctx) => {
    const reg = fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } });
    const e = await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.1", "public"),
      "No readiness check of obsidian-puddle-scanner since its latest draft",
    );
    assertStringIncludes(e.message, "run readiness");
    // One from before the latest render is of another build.
    readinessListing(ctx, dir, [], { minutes: -60 });
    await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.1", "public"),
      "No readiness check of obsidian-puddle-scanner since its latest draft",
    );
  });
});

Deno.test("result: with publishedVersion, a readiness check at another version is refused", async () => {
  await withDraft(async (dir, ctx) => {
    // The registry lists both: it only says that some version exists.
    const reg = fakeRegistry({
      public: { [PKG]: ["2026.10.26.1", "2026.10.26.2"] },
    });
    readinessListing(ctx, dir, []);
    await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.2", "public"),
      "publishedVersion 2026.10.26.2 is not the version this build is (2026.10.26.1, which readiness checked)",
    );
  });
});

Deno.test("result: with publishedVersion, a readiness check that isn't ready is refused, naming its blockers", async () => {
  await withDraft(async (dir, ctx) => {
    const reg = fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } });
    readinessListing(ctx, dir, [], {
      ready: false,
      blockers: ["first", "second", "third", "fourth", "fifth"],
    });
    const e = await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.1", "public"),
      "The latest readiness check of obsidian-puddle-scanner, at 2026.10.26.1, isn't ready: 5 blockers",
    );
    assertStringIncludes(e.message, "first; second; third; and 2 more");
    assertEquals(e.message.includes("fourth"), false);
    // One blocker is said whole, with no count of more.
    readinessListing(ctx, dir, [], { ready: false, blockers: ["only this"] });
    const one = await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.1", "public"),
      "isn't ready: 1 blocker: only this.",
    );
    assertEquals(one.message.includes("more"), false);
    // Four is three said and one more.
    readinessListing(ctx, dir, [], {
      ready: false,
      blockers: ["first", "second", "third", "fourth"],
    });
    const four = await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.1", "public"),
      "isn't ready: 4 blockers: first; second; third; and 1 more.",
    );
    assertEquals(four.message.includes("fourth"), false);
  });
});

Deno.test("result: with publishedVersion, a readiness check with no content hash is refused", async () => {
  await withDraft(async (dir, ctx) => {
    const reg = fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } });
    // A record from before readiness kept the hash has none; null is none.
    for (const contentHash of [undefined, null]) {
      readinessListing(ctx, dir, [], { contentHash: null });
      const record = ctx.store.get("readiness-obsidian-puddle-scanner")!;
      if (contentHash === undefined) delete record.contentHash;
      await refused(
        ctx,
        () => publishAs(ctx, reg, "2026.10.26.1", "public"),
        "records no content hash",
      );
    }
  });
});

// #235, Q235-TIE (a): the ready check must be of the content buildRef names.
// The checkout readiness checked must be at buildRef, and swamp must score it
// with the content hash readiness recorded.

/** git as the tie runs it for `dir`, for a test that changes one answer. */
const tieRunner = (dir: string) =>
  tieRunnerOf({
    clearEnv: true,
    env: {
      ...NO_GLOBAL_GIT,
      GIT_CEILING_DIRECTORIES: dir.replace(/\/[^/]*$/, "") || "/",
    },
  });

/** Commit everything in `dir`, and give the new HEAD. */
async function commitAll(dir: string, message: string): Promise<string> {
  await gitIn(dir, "config", "user.email", "test@example.com");
  await gitIn(dir, "config", "user.name", "Test");
  await gitIn(dir, "config", "commit.gpgsign", "false");
  await gitIn(dir, "config", "core.hooksPath", ".git/hooks");
  await gitIn(dir, "add", "-A");
  await gitIn(dir, "commit", "-q", "--allow-empty", "-m", message);
  return (await gitIn(dir, "rev-parse", "HEAD")).trim();
}

/**
 * ctx with the git result starts itself, and a quality run that reports
 * `hash`, counted.
 */
function untied(ctx: ReturnType<typeof makeContext>, hash = FAKE_HASH) {
  const quality: string[] = [];
  const runSwamp: SwampRun = (args, cwd) => {
    if (args[0] !== "extension" || args[1] !== "quality") {
      throw new Error(`unexpected swamp call in a test: ${args.join(" ")}`);
    }
    quality.push(cwd ?? "");
    if (hash === "fails") {
      return Promise.resolve({ code: 1, stdout: "", stderr: "Error: boom" });
    }
    return fakeQuality(args)!.then((out) => ({
      ...out,
      stdout: out.stdout.replace(FAKE_HASH, hash),
    }));
  };
  return { ctx: { ...ctx, runGit: undefined, runSwamp }, quality };
}

const publishedArgs = (buildRef: string) =>
  resultArgs({
    buildRef,
    publishedVersion: "2026.10.26.1",
    publishedVisibility: "public",
  });

Deno.test("result: with publishedVersion, a buildRef that isn't the checked checkout's HEAD is refused", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const first = await commitAll(dir, "first");
    const head = await commitAll(dir, "second");
    readinessListing(ctx, dir, []);
    const t = untied(ctx);
    const e = await refused(
      ctx,
      () => model.methods.result.execute(publishedArgs(first), t.ctx),
      `buildRef is commit ${first}, not ${head}, the HEAD of the checkout readiness checked`,
    );
    assertStringIncludes(e.message, "run readiness");
    // A name for no commit, or one that looks like an option, is refused.
    for (const ref of ["no-such-branch", "--all"]) {
      await refused(
        ctx,
        () => model.methods.result.execute(publishedArgs(ref), t.ctx),
        "buildRef doesn't name a commit in the checkout readiness checked",
      );
    }
    // Nothing was scored: the commit is checked first.
    assertEquals(t.quality, []);
  });
});

Deno.test("result: with publishedVersion, a checkout whose content hash isn't the one readiness checked is refused", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const head = await commitAll(dir, "built");
    readinessListing(ctx, dir, [], { contentHash: "ef".repeat(32) });
    const t = untied(ctx);
    const e = await refused(
      ctx,
      () => model.methods.result.execute(publishedArgs(head), t.ctx),
      `swamp scores the checkout readiness checked as content ${
        FAKE_HASH.slice(0, 12)
      }, not ${"ef".repeat(6)}, the content readiness checked`,
    );
    assertStringIncludes(e.message, "run readiness");
    assertEquals(t.quality, [dir]);
    // A quality run that fails says to run result again.
    const failing = untied(ctx, "fails");
    const f = await refused(
      ctx,
      () => model.methods.result.execute(publishedArgs(head), failing.ctx),
      "swamp extension quality failed: Error: boom",
    );
    assertStringIncludes(f.message, "run result again");
  });
});

Deno.test("result: with publishedVersion, the checked HEAD by hash or by name, with its content hash, is recorded", async () => {
  for (const by of ["hash", "name"]) {
    await withDraft(async (dir, ctx) => {
      using _registry = stubRegistry(
        fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
      );
      const head = await commitAll(dir, "built");
      readinessListing(ctx, dir, []);
      const t = untied(ctx);
      await model.methods.result.execute(
        publishedArgs(by === "hash" ? head : "main"),
        t.ctx,
      );
      assertEquals(
        (ctx.store.get(RESULT) as { published: unknown }).published,
        { version: "2026.10.26.1", visibility: "public" },
        by,
      );
      // One quality run, of the checkout readiness checked.
      assertEquals(t.quality, [dir], by);
    });
  }
});

// Y344 (a): the checkout readiness checked must hold only what buildRef
// does, but for what a reviewer writes there, which round lets be too.
Deno.test("result: with publishedVersion, a checkout with changes buildRef doesn't hold is refused", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    await commitAll(dir, "reviewed");
    await Deno.writeTextFile(`${dir}/manifest.yaml`, `${manifest}# later\n`);
    const head = await commitAll(dir, "not reviewed");
    // The edit puts back the content readiness scored, on a commit it didn't.
    await Deno.writeTextFile(`${dir}/manifest.yaml`, manifest);
    readinessListing(ctx, dir, []);
    const t = untied(ctx);
    const e = await refused(
      ctx,
      () => model.methods.result.execute(publishedArgs(head), t.ctx),
      "The checkout readiness checked has changes buildRef doesn't hold: manifest.yaml",
    );
    assertStringIncludes(e.message, "commit them");
    // A file git doesn't track yet counts too.
    await gitIn(dir, "checkout", "--", "manifest.yaml");
    await Deno.writeTextFile(`${dir}/extensions/extra.ts`, "export {};\n");
    await refused(
      ctx,
      () => model.methods.result.execute(publishedArgs(head), t.ctx),
      "The checkout readiness checked has changes buildRef doesn't hold: extensions/extra.ts",
    );
    // Nothing was scored: the checkout is checked first.
    assertEquals(t.quality, []);
    // Nor is the path to the checkout what the message starts with.
    assertEquals(e.message.startsWith(dir), false);
  });
});

// Review G1: git status doesn't list an edit to a file git is told to leave
// unchecked, so those flags count as changes too.
Deno.test("result: with publishedVersion, an edit git is told not to look at is refused", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const head = await commitAll(dir, "built");
    readinessListing(ctx, dir, []);
    const t = untied(ctx);
    for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
      await gitIn(dir, "checkout", "--", "manifest.yaml");
      await Deno.writeTextFile(`${dir}/manifest.yaml`, "# edited\n", {
        append: true,
      });
      await gitIn(dir, "update-index", flag, "manifest.yaml");
      assertEquals(await gitIn(dir, "status", "--porcelain"), "", flag);
      await refused(
        ctx,
        () => model.methods.result.execute(publishedArgs(head), t.ctx),
        "The checkout readiness checked has files git is told not to check: manifest.yaml (a sparse checkout",
      );
      await gitIn(
        dir,
        "update-index",
        flag.replace("--", "--no-"),
        "manifest.yaml",
      );
    }
    assertEquals(t.quality, []);
  });
});

// Review G3: git failing to say what changed isn't a clean checkout.
Deno.test("result: with publishedVersion, a git status or ls-files that fails is refused", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const head = await commitAll(dir, "built");
    readinessListing(ctx, dir, []);
    const t = untied(ctx);
    const git = tieRunner(dir);
    for (const fails of ["status", "ls-files"]) {
      const e = await refused(
        ctx,
        () =>
          model.methods.result.execute(publishedArgs(head), {
            ...t.ctx,
            runGit: (args, cwd) =>
              args[0] === fails
                ? Promise.resolve({
                  code: 128,
                  stdout: "",
                  stderr: `fatal: index broken in ${dir}/.git/index`,
                })
                : git(args, cwd),
          }),
        "can't say what changed in the checkout readiness checked",
      );
      assertStringIncludes(e.message, "fatal: index broken", fails);
      assertStringIncludes(e.message, "run result again", fails);
      // Review H1: git's own words, without the checkout's path.
      assertEquals(e.message.includes(dir), false, e.message);
    }
    // #239: git's words are kept whole, even when they say "failed in", and
    // when git gives no reason the refusal says so.
    for (
      const [stderr, kept] of [
        [
          `error: lock failed in ${dir}/.git: busy`,
          "(error: lock failed in the checkout/.git: busy)",
        ],
        // Only git()'s prefix goes, not one git itself says (review K3).
        [
          `error: hook failed in ${dir}: denied`,
          "(error: hook failed in the checkout: denied)",
        ],
        ["", "(no reason given)"],
      ]
    ) {
      const e = await refused(
        ctx,
        () =>
          model.methods.result.execute(publishedArgs(head), {
            ...t.ctx,
            runGit: (args, cwd) =>
              args[0] === "status"
                ? Promise.resolve({ code: 128, stdout: "", stderr })
                : git(args, cwd),
          }),
        `can't say what changed in the checkout readiness checked ${kept}`,
      );
      assertEquals(e.message.includes(dir), false, e.message);
    }
    assertEquals(t.quality, []);
  });
});

Deno.test("result: with publishedVersion, what a reviewer writes may be left uncommitted", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    await Deno.mkdir(`${dir}/swamp-extension-review`, { recursive: true });
    await Deno.writeTextFile(`${dir}/swamp-extension-review/old.json`, "{}");
    const head = await commitAll(dir, "built");
    // The after-publishing entries, written before they are committed.
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/acceptance.json`,
      JSON.stringify({ criteria: [] }),
    );
    await Deno.writeTextFile(`${dir}/swamp-extension-review/r.json`, "{}");
    // A report git is told not to look at may change too.
    await gitIn(
      dir,
      "update-index",
      "--skip-worktree",
      "swamp-extension-review/old.json",
    );
    await Deno.writeTextFile(`${dir}/swamp-extension-review/old.json`, "[]");
    readinessListing(ctx, dir, []);
    const t = untied(ctx);
    await model.methods.result.execute(publishedArgs(head), t.ctx);
    assertEquals(ctx.store.has(RESULT), true);
    assertEquals(t.quality, [dir]);
  });
});

/** A copy of `dir`, git and all, at a new commit of its own. */
async function copyAt(dir: string, message: string) {
  const copy = await Deno.makeTempDir({ prefix: "puddle-copy-" });
  await Deno.remove(copy);
  const cp = await new Deno.Command("cp", { args: ["-a", dir, copy] })
    .output();
  assertEquals(cp.code, 0);
  return { copy, head: await commitAll(copy, message) };
}

Deno.test("result: with publishedVersion, the tie is read in the checkout readiness checked, not the draft's", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const drafted = await commitAll(dir, "draft");
    // Readiness checked another checkout of the build, at a commit of its own.
    const { copy, head } = await copyAt(dir, "revision");
    try {
      readinessListing(ctx, copy, []);
      const t = untied(ctx);
      await refused(
        ctx,
        () => model.methods.result.execute(publishedArgs(drafted), t.ctx),
        `buildRef is commit ${drafted}, not ${head}, the HEAD of the checkout readiness checked`,
      );
      await model.methods.result.execute(publishedArgs(head), t.ctx);
      assertEquals(ctx.store.has(RESULT), true);
      assertEquals(t.quality, [copy]);
    } finally {
      await Deno.remove(copy, { recursive: true });
    }
  });
});

Deno.test("result: with publishedVersion, git isn't read from a repo above the checked checkout", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    // The checkout has no git of its own, inside a repo that has commits.
    const above = await commitAll(dir, "above");
    const inner = `${dir}/inner`;
    await Deno.mkdir(inner);
    await Deno.copyFile(`${dir}/manifest.yaml`, `${inner}/manifest.yaml`);
    readinessListing(ctx, inner, []);
    const t = untied(ctx);
    // On the stack, the checkout recheck before anything is read (ADR 0026)
    // refuses the folder first, so neither git nor swamp reads it (Y347 a).
    // Its refusal doesn't say "Nothing was recorded", so this checks that
    // here rather than with refused().
    for (const ref of [above, "HEAD"]) {
      const before = ctx.writes.length;
      await assertRejects(
        () => model.methods.result.execute(publishedArgs(ref), t.ctx),
        Error,
        `${inner} does not look like an app repo checkout`,
      );
      assertEquals(ctx.writes.length, before);
      assertEquals(ctx.store.has(RESULT), false);
    }
    assertEquals(t.quality, []);
  });
});

// Stack review L1: a folder the checkout recheck accepts (its own
// .swamp.yaml, and a .git with only config and HEAD, which git doesn't take
// for a repo) still mustn't let the tie read the repo above it. Only the
// tie's GIT_CEILING_DIRECTORIES stops git there.
Deno.test("result: with publishedVersion, a checkout whose .git isn't a repo doesn't tie to the repo above", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const inner = `${dir}/inner`;
    await Deno.mkdir(`${inner}/.git`, { recursive: true });
    await Deno.copyFile(`${dir}/.swamp.yaml`, `${inner}/.swamp.yaml`);
    await Deno.copyFile(`${dir}/manifest.yaml`, `${inner}/manifest.yaml`);
    await Deno.copyFile(`${dir}/.git/config`, `${inner}/.git/config`);
    await Deno.writeTextFile(`${inner}/.git/HEAD`, "ref: refs/heads/main\n");
    // The repo above holds the folder's files, clean, so only the ceiling
    // keeps the tie from taking that repo's commit for the checkout's.
    const above = await commitAll(dir, "above");
    readinessListing(ctx, inner, []);
    const t = untied(ctx);
    for (const ref of [above, "HEAD"]) {
      await refused(
        ctx,
        () => model.methods.result.execute(publishedArgs(ref), t.ctx),
        "buildRef doesn't name a commit in the checkout readiness checked",
      );
    }
    assertEquals(t.quality, []);
  });
});

Deno.test("result: with publishedVersion, GIT_DIR and GIT_WORK_TREE don't point the tie at another repo", async () => {
  await withDraft(async (dir, ctx) => {
    using _registry = stubRegistry(
      fakeRegistry({ public: { [PKG]: ["2026.10.26.1"] } }),
    );
    const head = await commitAll(dir, "built");
    const { copy, head: other } = await copyAt(dir, "another repo");
    readinessListing(ctx, dir, []);
    const t = untied(ctx);
    Deno.env.set("GIT_DIR", `${copy}/.git`);
    Deno.env.set("GIT_WORK_TREE", copy);
    try {
      // The other repo's HEAD isn't this checkout's.
      await refused(
        ctx,
        () => model.methods.result.execute(publishedArgs(other), t.ctx),
        "buildRef doesn't name a commit in the checkout readiness checked",
      );
      await model.methods.result.execute(publishedArgs(head), t.ctx);
      assertEquals(t.quality, [dir]);
    } finally {
      Deno.env.delete("GIT_DIR");
      Deno.env.delete("GIT_WORK_TREE");
      await Deno.remove(copy, { recursive: true });
    }
  });
});

Deno.test("result: without publishedVersion, neither git nor swamp is asked about buildRef", async () => {
  await withDraft(async (dir, ctx) => {
    readinessListing(ctx, dir, []);
    const t = untied(ctx);
    // draft/... names no commit in this checkout: nothing is committed.
    await model.methods.result.execute(resultArgs(), t.ctx);
    assertEquals(ctx.store.has(RESULT), true);
    assertEquals(t.quality, []);
  });
});

// Step 13's result for a build that wasn't published reads no readiness.
Deno.test("result: without publishedVersion, a readiness check that isn't ready doesn't stop it", async () => {
  await withDraft(async (dir, ctx) => {
    readinessListing(ctx, dir, [], {
      ready: false,
      blockers: ["not reviewed"],
      contentHash: null,
    });
    await model.methods.result.execute(resultArgs(), ctx);
    assertEquals(ctx.store.has(RESULT), true);
  });
});

Deno.test("result: the build's version is matched whole, not as a prefix", async () => {
  await withDraft(async (dir, ctx) => {
    readinessListing(ctx, dir, []);
    // The manifest says 2026.10.26.1; 2026.10.26.10 is listed, but isn't it.
    const reg = fakeRegistry({ public: { [PKG]: ["2026.10.26.10"] } });
    await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.10", "public"),
      "publishedVersion 2026.10.26.10 is not the version this build is (2026.10.26.1, which readiness checked)",
    );
  });
});

Deno.test("result: a public version the registry lists is recorded, on any page of the list", async () => {
  await withDraft(async (dir, ctx) => {
    readinessListing(ctx, dir, []);
    const older = Array.from({ length: 4 }, (_, i) => `2026.10.2${i}.1`);
    const reg = fakeRegistry({
      public: { [PKG]: ["2026.10.26.2", ...older, "2026.10.26.1"] },
      perPage: 2,
    });
    await publishAs(ctx, reg, "2026.10.26.1", "public");
    assertEquals(
      (ctx.store.get(RESULT) as { published: unknown }).published,
      { version: "2026.10.26.1", visibility: "public" },
    );
    // Asked with no login, page by page, and not of swamp.
    assertEquals(reg.asked.length, 3);
    assertStringIncludes(reg.asked[2], `${PKG}/versions?page=3`);
  });
});

Deno.test("result: a public version the registry doesn't list is refused", async () => {
  await withDraft(async (dir, ctx) => {
    readinessListing(ctx, dir, []);
    // Newer and older versions are there, but not this one: exactly.
    const reg = fakeRegistry({
      public: { [PKG]: ["2026.10.26.2", "2026.10.25.1", "2026.10.26.10"] },
    });
    const e = await refused(
      ctx,
      () => publishAs(ctx, reg, "2026.10.26.1", "public"),
      "doesn't list version 2026.10.26.1",
    );
    assertStringIncludes(e.message, PKG);
    // A package the registry doesn't show to anyone not signed in.
    const hidden = fakeRegistry();
    await refused(
      ctx,
      () => publishAs(ctx, hidden, "2026.10.26.1", "public"),
      "doesn't show",
    );
  });
});

Deno.test("result: a public version is matched whole, not as a prefix of another", async () => {
  for (
    const [listed, version] of [
      ["2026.10.26.10", "2026.10.26.1"],
      ["2026.10.26.1", "2026.10.26.10"],
    ]
  ) {
    await withDraft(async (dir, ctx) => {
      await builtAs(dir, version);
      readinessListing(ctx, dir, [], { version: version });
      await refused(
        ctx,
        () =>
          publishAs(
            ctx,
            fakeRegistry({ public: { [PKG]: [listed] } }),
            version,
            "public",
          ),
        `doesn't list version ${version}`,
      );
    });
  }
});

Deno.test("result: a registry that answers 500 or redirects is unclear, and is never followed", async () => {
  for (const status of [500, 302]) {
    await withDraft(async (dir, ctx) => {
      readinessListing(ctx, dir, []);
      const asked: Array<RequestInit | undefined> = [];
      using _fetch = stub(io, "fetch", (_url: string, init?: RequestInit) => {
        asked.push(init);
        return Promise.resolve(
          new Response(null, {
            status,
            headers: status === 302
              ? { location: "https://example.com/login" }
              : {},
          }),
        );
      });
      const e = await refused(
        ctx,
        () =>
          model.methods.result.execute(
            resultArgs({
              publishedVersion: "2026.10.26.1",
              publishedVisibility: "public",
            }),
            ctx,
          ),
        `the registry API answered ${status}`,
      );
      assertStringIncludes(e.message, "run result again");
      // One page asked, and a redirect is an answer, not somewhere to go.
      assertEquals(asked.length, 1);
      assertEquals(asked[0]?.redirect, "manual");
    });
  }
});

Deno.test("result: a private version is compared part by part as numbers, and must be YYYY.MM.DD.N", async () => {
  // 2026.10.26.10 is newer than 2026.10.26.9, though it sorts first as text.
  await withDraft(async (dir, ctx) => {
    await builtAs(dir, "2026.10.26.10");
    readinessListing(ctx, dir, [], { version: "2026.10.26.10" });
    await refused(
      ctx,
      () =>
        publishAs(
          ctx,
          fakeRegistry({ private: { [PKG]: "2026.10.26.9" } }),
          "2026.10.26.10",
          "private",
        ),
      "the latest published version of",
    );
  });
  await withDraft(async (dir, ctx) => {
    await builtAs(dir, "2026.10.26.9");
    readinessListing(ctx, dir, [], { version: "2026.10.26.9" });
    await publishAs(
      ctx,
      fakeRegistry({ private: { [PKG]: "2026.10.26.10" } }),
      "2026.10.26.9",
      "private",
    );
    assertEquals(
      (ctx.store.get(RESULT) as { published: unknown }).published,
      { version: "2026.10.26.9", visibility: "private" },
    );
  });
  // A version swamp can't be compared with is refused before swamp is asked.
  await withDraft(async (dir, ctx) => {
    await builtAs(dir, "1.2.3");
    readinessListing(ctx, dir, [], { version: "1.2.3" });
    const reg = fakeRegistry({ private: { [PKG]: "9999.12.31.1" } });
    await refused(
      ctx,
      () => publishAs(ctx, reg, "1.2.3", "private"),
      "publishedVersion 1.2.3 isn't a YYYY.MM.DD.N version",
    );
    assertEquals(reg.asked, []);
  });
});

Deno.test("result: a private version at or below the latest swamp reports is recorded", async () => {
  for (const latest of ["2026.10.26.1", "2026.10.26.2", "2026.11.1.1"]) {
    await withDraft(async (dir, ctx) => {
      readinessListing(ctx, dir, []);
      const reg = fakeRegistry({ private: { [PKG]: latest } });
      await publishAs(ctx, reg, "2026.10.26.1", "private");
      assertEquals(
        (ctx.store.get(RESULT) as { published: unknown }).published,
        { version: "2026.10.26.1", visibility: "private" },
        latest,
      );
      assertEquals(reg.asked, [`swamp extension version ${PKG} --json`]);
    });
  }
});

Deno.test("result: a private version newer than the latest swamp reports, or with none, is refused", async () => {
  // Compared as numbers, part by part: 2026.10.9.1 is below 2026.10.26.1.
  for (
    const [latest, text] of [
      ["2026.10.25.9", "the latest published version of"],
      ["2026.10.9.1", "the latest published version of"],
      ["2026.10.26.0", "the latest published version of"],
      [null, "no published version"],
    ] as const
  ) {
    await withDraft(async (dir, ctx) => {
      readinessListing(ctx, dir, []);
      const reg = fakeRegistry({ private: { [PKG]: latest } });
      await refused(
        ctx,
        () => publishAs(ctx, reg, "2026.10.26.1", "private"),
        text,
      );
    });
  }
});

Deno.test("result: when the registry can't be asked or answers unclearly, nothing is recorded and it says to run again", async () => {
  for (const visibility of ["public", "private"] as const) {
    await withDraft(async (dir, ctx) => {
      readinessListing(ctx, dir, []);
      const reg = fakeRegistry({ down: true });
      const e = await refused(
        ctx,
        () => publishAs(ctx, reg, "2026.10.26.1", visibility),
        "run result again",
      );
      // It says what failed: the fetch, or swamp and what it said.
      assertStringIncludes(
        e.message,
        visibility === "public"
          ? "network is down"
          : "swamp extension version exited 1: Error: could not reach",
      );
    });
  }
  // A list or a version swamp gives that can't be read.
  await withDraft(async (dir, ctx) => {
    readinessListing(ctx, dir, []);
    using _fetch = stub(
      io,
      "fetch",
      () => Promise.resolve(new Response("<html>busy</html>", { status: 200 })),
    );
    await refused(
      ctx,
      () =>
        model.methods.result.execute(
          resultArgs({
            publishedVersion: "2026.10.26.1",
            publishedVisibility: "public",
          }),
          ctx,
        ),
      "run result again",
    );
    await refused(
      ctx,
      () =>
        model.methods.result.execute(
          resultArgs({
            publishedVersion: "2026.10.26.1",
            publishedVisibility: "private",
          }),
          {
            ...ctx,
            runSwamp: () =>
              Promise.resolve({
                code: 0,
                stdout: '{"currentPublished":"latest"}',
                stderr: "",
              }),
          },
        ),
      "run result again",
    );
  });
});

// puddleworks-factory#228: a build pushed straight to main names its commit.
Deno.test("result: a pushed commit is the build's delivery, under its own name", async () => {
  const COMMIT = `${REPO}/commit/0123456789abcdef0123456789abcdef01234567`;
  await withDraft(async (_dir, ctx) => {
    await model.methods.result.execute(
      resultArgs({ pullRequest: undefined, pushedCommit: COMMIT }),
      ctx,
    );
    const parsed = parseBuildResult(
      ctx.store.get("build-result-obsidian-puddle-scanner"),
    );
    assertEquals(parsed.ok, true, JSON.stringify(parsed));
    if (!parsed.ok) return;
    assertEquals(parsed.result.pushedCommit, COMMIT);
    assertEquals("pullRequest" in parsed.result, false);
    const before = ctx.writes.length;
    await assertRejects(
      () =>
        model.methods.result.execute(resultArgs({ pushedCommit: COMMIT }), ctx),
      Error,
      "pullRequest or pushedCommit",
    );
    assertEquals(ctx.writes.length, before);
  });
});

// Review F6 (#228): a published build's buildRef is its commit, and
// pushedCommit must be that commit's URL.
Deno.test("result: pushedCommit must be the commit URL of the build's commit", async () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  await withDraft(async (_dir, ctx) => {
    const before = ctx.writes.length;
    for (
      const [pushedCommit, buildRef] of [
        [`${REPO}/pull/1`, "draft/obsidian-puddle-scanner"],
        [`${REPO}/commit/${"f".repeat(40)}`, SHA],
      ]
    ) {
      await assertRejects(
        () =>
          model.methods.result.execute(
            resultArgs({ pullRequest: undefined, pushedCommit, buildRef }),
            ctx,
          ),
        Error,
        "pushedCommit",
      );
    }
    assertEquals(ctx.writes.length, before);
    await model.methods.result.execute(
      resultArgs({
        pullRequest: undefined,
        pushedCommit: `${REPO}/commit/${SHA}`,
        buildRef: SHA,
      }),
      ctx,
    );
  });
});
