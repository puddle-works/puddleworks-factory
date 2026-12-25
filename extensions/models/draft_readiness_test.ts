/**
 * Tests for the draft model's `readiness` method: after the independent
 * review, say whether the app is ready to publish and summarise it on one
 * screen.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_readiness_test.ts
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
  appCheckout,
  approved,
  cleanHistory,
  NAMES_FILE,
} from "../lib/target_testing.ts";
import {
  fakeSwamp,
  finishSkeleton,
  passingTests,
  reviewPathFor,
  roundRecord,
} from "../lib/evidence_testing.ts";

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);

const REPO = "https://github.com/example/obsidian-puddle-scanner";
const AMP_REPO = "https://ampcode.com/@puddleworks/behavior-upgrade-check";
const NAME = "obsidian-puddle-scanner";
const REVIEW = reviewPathFor(`@puddleworks/${NAME}`);

/** A context that keeps what is written, so a later method can read it. */
function makeContext() {
  const store = new Map<string, Record<string, unknown>>();
  const writes: Array<{ specName: string; name: string }> = [];
  return {
    globalArgs: { typeScope: "@puddleworks" },
    readHistory: cleanHistory,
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
    runSwamp: fakeSwamp,
    runTests: passingTests,
    store,
    writes,
  };
}

/** Render the example spec, check visibility, and write a complete review. */
async function withReviewedDraft(
  fn: (dir: string, ctx: ReturnType<typeof makeContext>) => Promise<void>,
  repository = REPO,
) {
  const dir = await appCheckout(repository, "factory-readiness-");
  try {
    const ctx = makeContext();
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({
          spec: EXAMPLE_TEXT,
          targetDir: dir,
          repository,
        }),
      ),
      ctx,
    );
    await finishSkeleton(dir);
    await model.methods.visibility.execute(
      model.methods.visibility.arguments.parse({
        name: NAME,
        quality: 100,
        repoVisibility: repository === REPO ? "private" : "unknown",
        namesFile: NAMES_FILE,
      }),
      ctx,
    );
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    const version = manifest.match(/^version: "(.+)"$/m)![1];
    ctx.store.set(
      `review-rounds-${NAME}`,
      roundRecord(NAME, `@puddleworks/${NAME}`, version),
    );
    await Deno.mkdir(`${dir}/swamp-extension-review`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/${REVIEW}`,
      JSON.stringify({
        extension: `@puddleworks/${NAME}`,
        version,
        reviewedAt: "2026-10-26T16:00:00Z",
        dimensions: REVIEW_DIMENSIONS.map((id) => ({ id, verdict: "pass" })),
      }),
    );
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const args = (overrides: Record<string, unknown> = {}) =>
  model.methods.readiness.arguments.parse({
    name: NAME,
    review: REVIEW,
    ...overrides,
  });

Deno.test("readiness: a reviewed draft from an app spec is ready", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    await model.methods.readiness.execute(
      args({ pullRequest: `${REPO}/pull/1`, commit: "0123456789abcdef" }),
      ctx,
    );
    const last = ctx.writes.at(-1)!;
    assertEquals(last.specName, "readiness");
    assertEquals(last.name, `readiness-${NAME}`);
    const data = ctx.store.get(last.name)!;
    assertEquals(data.name, NAME);
    assertEquals(data.targetDir, dir);
    assertEquals(data.ready, true, String(data.summary));
    assertEquals(data.package, `@puddleworks/${NAME}`);
    assertEquals(data.visibility, "public");
    assertEquals(data.decision, "public");
    assertEquals(data.recommendation, "public");
    assertEquals(data.reviewFile, `${dir}/${REVIEW}`);
    assertEquals(data.pullRequest, `${REPO}/pull/1`);
    assertEquals(data.commit, "0123456789abcdef");
    assertStringIncludes(String(data.summary), "Ready to publish: yes");
    assertStringIncludes(String(data.summary), `${REPO}/pull/1`);
    // Every check applies to an app Factory built.
    assertEquals("notApplicable" in data, false);
  });
});

Deno.test("readiness: a reviewed Amp draft is ready without a GitHub PR", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    await model.methods.readiness.execute(
      args({ commit: "0123456789abcdef" }),
      ctx,
    );
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, true, String(data.summary));
    assertEquals(data.pullRequest, null);
    assertEquals(data.commit, "0123456789abcdef");
  }, AMP_REPO);
});

// cbfc6d1 review F6: nothing delivers an Amp build by a GitHub PR or a push
// to main, so readiness refuses either for it and records nothing.
Deno.test("readiness: refuses a PR or pushed commit for an Amp draft", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    const count = ctx.writes.length;
    for (
      const delivery of [
        { pullRequest: `${REPO}/pull/1` },
        { pushedCommit: `${REPO}/commit/${"a".repeat(40)}` },
      ]
    ) {
      await assertRejects(
        () => model.methods.readiness.execute(args(delivery), ctx),
        Error,
        "not a GitHub repo",
      );
    }
    assertEquals(ctx.writes.length, count);
  }, AMP_REPO);
});

// cbfc6d1 review F4 (M12): an Amp draft's tests run with the permissions in
// its factory-test.json; there is no ci.yml to read them from.
Deno.test("readiness: runs an Amp draft's tests from its factory-test.json", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const bin = await Deno.makeTempDir({ prefix: "fake-deno-" });
    try {
      const log = `${bin}/args`;
      await Deno.writeTextFile(
        `${dir}/factory-test.json`,
        JSON.stringify({ testPermissions: ["--allow-read"] }) + "\n",
      );
      await Deno.writeTextFile(
        `${bin}/deno`,
        `#!/bin/sh\nprintf '%s\\n' "$@" > '${log}'\n` +
          `echo '<testsuites></testsuites>'\n`,
      );
      await Deno.chmod(`${bin}/deno`, 0o755);
      const run = {
        ...ctx,
        runTests: undefined,
        runSwamp: (cmd: string[], cwd: string) =>
          cmd[0] === "doctor"
            ? Promise.resolve({
              code: 0,
              stdout: JSON.stringify({ denoPath: `${bin}/deno` }),
              stderr: "",
            })
            : ctx.runSwamp(cmd, cwd),
      };
      await model.methods.readiness.execute(args(), run);
      assertEquals(
        (await Deno.readTextFile(log)).trim().split("\n"),
        ["test", "--allow-read", "--reporter=junit", "extensions/models/"],
      );
    } finally {
      await Deno.remove(bin, { recursive: true });
    }
  }, AMP_REPO);
});

Deno.test("readiness: an absolute review path is read as given", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    await model.methods.readiness.execute(
      args({ review: `${dir}/${REVIEW}` }),
      ctx,
    );
    assertEquals(ctx.store.get(`readiness-${NAME}`)!.ready, true);
  });
});

// #232: a builder profile in the checkout is checked, and a broken one blocks.
Deno.test("readiness: a spec/factory.json naming a file that isn't there blocks, naming it", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const profile = JSON.parse(
      await Deno.readTextFile(
        new URL(
          "../../docs/contracts/factory-profile.v1.example.json",
          import.meta.url,
        ),
      ),
    );
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/factory.json`,
      JSON.stringify(profile),
    );
    await model.methods.readiness.execute(args(), ctx);
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, false);
    const said = (data.blockers as string[]).join("\n");
    assertStringIncludes(
      said,
      "spec/factory.json: fixtures.0.path names extensions/models/fixtures/vault/, which is not in the checkout",
    );
  });
});

// Y337: render wrote a profile, so readiness blocks when it is gone; an app
// whose draft wrote none passes, and the summary says it has none.
Deno.test("readiness: a missing spec/factory.json blocks only an app whose draft wrote one", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    await Deno.remove(`${dir}/spec/factory.json`);
    await model.methods.readiness.execute(args(), ctx);
    const gone = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(gone.ready, false);
    assertStringIncludes(
      (gone.blockers as string[]).join("\n"),
      "spec/factory.json is missing, but this app's draft wrote one",
    );
    // A draft from before render wrote profiles lists none.
    const draft = ctx.store.get(NAME)!;
    draft.files = (draft.files as string[]).filter((f) =>
      f !== "spec/factory.json"
    );
    await model.methods.readiness.execute(args(), ctx);
    const old = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(old.ready, true, String(old.summary));
    assertStringIncludes(
      String(old.summary),
      "Builder profile: none, since this app's draft didn't write one",
    );
  });
});

// #234: an app the profile method hasn't been run on still passes. Once it
// has, its starter is listed, so readiness checks it and needs it.
Deno.test("readiness: an app profile wasn't run on passes, and profile's starter is then required", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const rendered = await Deno.readTextFile(`${dir}/spec/factory.json`);
    await Deno.remove(`${dir}/spec/factory.json`);
    const draft = ctx.store.get(NAME)!;
    draft.files = (draft.files as string[]).filter((f) =>
      f !== "spec/factory.json"
    );
    // The skill copies the agreed app spec there before render (step 4).
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, EXAMPLE_TEXT);
    await model.methods.readiness.execute(args(), ctx);
    assertEquals(ctx.store.get(`readiness-${NAME}`)!.ready, true);

    await model.methods.profile.execute(
      model.methods.profile.arguments.parse({ name: NAME }),
      ctx,
    );
    // The same starter render wrote, for an app with no outcome spec.
    assertEquals(await Deno.readTextFile(`${dir}/spec/factory.json`), rendered);
    await model.methods.readiness.execute(args(), ctx);
    const after = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(after.ready, true, String(after.summary));
    assertEquals(
      String(after.summary).includes("Builder profile: none"),
      false,
    );
    await Deno.remove(`${dir}/spec/factory.json`);
    await model.methods.readiness.execute(args(), ctx);
    const gone = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(gone.ready, false);
    assertStringIncludes(
      (gone.blockers as string[]).join("\n"),
      "spec/factory.json is missing, but this app's draft wrote one",
    );
  });
});

Deno.test("readiness: a review report that is not there blocks", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    await model.methods.readiness.execute(
      args({ review: "swamp-extension-review/missing.json" }),
      ctx,
    );
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, false);
    assertEquals(data.review, null);
  });
});

Deno.test("readiness: criteria in spec/ must be mapped to tests that exist", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify({
        request: { id: "r-1" },
        specification: {
          version: 1,
          acceptanceCriteria: [{ id: "AC1", text: "Lists open tasks" }],
        },
      }),
    );
    // The builder completes the starter profile with the request it serves.
    const profile = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/factory.json`),
    );
    profile.methods[0].serves = ["r-1"];
    await Deno.writeTextFile(
      `${dir}/spec/factory.json`,
      JSON.stringify(profile),
    );
    await model.methods.readiness.execute(args(), ctx);
    assertEquals(ctx.store.get(`readiness-${NAME}`)!.ready, false);

    const tests = await Array.fromAsync(
      Deno.readDir(`${dir}/extensions/models`),
    );
    const testFile = tests.find((e) => e.name.endsWith("_test.ts"))!.name;
    const text = await Deno.readTextFile(
      `${dir}/extensions/models/${testFile}`,
    );
    const first = text.match(/Deno\.test\(\s*"([^"]+)"/)![1];
    await Deno.writeTextFile(
      `${dir}/spec/acceptance.json`,
      JSON.stringify({ criteria: [{ id: "AC1", tests: [first] }] }),
    );
    await model.methods.readiness.execute(args(), ctx);
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, true, String(data.summary));
  });
});

Deno.test("readiness: with no visibility check it is not ready", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    ctx.store.delete(`visibility-${NAME}`);
    await model.methods.readiness.execute(args(), ctx);
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, false);
    assertEquals(data.recommendation, null);
  });
});

Deno.test("readiness: with no draft for the name it says what to run", async () => {
  const ctx = makeContext();
  const err = await assertRejects(
    () => model.methods.readiness.execute(args(), ctx),
    Error,
  );
  assertStringIncludes(err.message, NAME);
  assertStringIncludes(err.message, "@puddleworks/puddleworks-factory-build");
  assertEquals(ctx.writes.length, 0);
});

Deno.test("readiness: a pull request with a login or query writes nothing", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    const before = ctx.writes.length;
    const err = await assertRejects(
      () =>
        model.methods.readiness.execute(
          args({ pullRequest: `${REPO}/pull/1?token=SEKRET_PR2` }),
          ctx,
        ),
      Error,
      "pullRequest",
    );
    assertEquals(err.message.includes("SEKRET_PR2"), false, err.message);
    assertEquals(ctx.writes.length, before);
  });
});

// The visibility record is from before the change: readiness checks the
// files as they are now, with the quality and repo visibility it recorded.
Deno.test("readiness: a secret added after the visibility check blocks public", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      manifest.replace(/^visibility: private$/m, "visibility: public"),
    );
    await Deno.writeTextFile(
      `${dir}/extensions/models/leak.ts`,
      `export const token = "${["ghp_", "k".repeat(36)].join("")}";\n`,
    );
    await model.methods.readiness.execute(args(), ctx);
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, false, String(data.summary));
    assertEquals(data.recommendation, "private");
    assertStringIncludes(String(data.blockers), "required checks failed");
  });
});

Deno.test("readiness: a visibility check of another checkout, or by an older Factory, is run again", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const name = `visibility-${NAME}`;
    const { quality: _q, ...older } = ctx.store.get(name)!;
    for (
      const record of [older, {
        ...ctx.store.get(name)!,
        targetDir: "/elsewhere",
      }]
    ) {
      ctx.store.set(name, record);
      await model.methods.readiness.execute(args({ targetDir: dir }), ctx);
      const data = ctx.store.get(`readiness-${NAME}`)!;
      assertEquals(data.ready, false, String(data.summary));
      assertStringIncludes(
        String(data.blockers),
        "run @puddleworks/puddleworks-factory-visibility again",
      );
    }
  });
});

Deno.test("readiness: public quality short only by the registry's points is checked again with them", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    await model.methods.visibility.execute(
      model.methods.visibility.arguments.parse({
        name: NAME,
        quality: 87,
        provisionalQuality: 100,
        repoVisibility: "public",
        namesFile: NAMES_FILE,
      }),
      ctx,
    );
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      manifest.replace(/^visibility: private$/m, "visibility: public"),
    );
    await model.methods.readiness.execute(args(), ctx);
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, true, String(data.summary));
    assertEquals(data.visibility, "public");
  });
});

Deno.test("readiness: what it did not read is logged as a warning", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    await Deno.symlink("README.md", `${dir}/linked.md`);
    const warned: string[] = [];
    await model.methods.readiness.execute(args(), {
      ...ctx,
      logger: {
        debug: () => {},
        info: () => {},
        warning: (msg: string, props?: Record<string, unknown>) =>
          warned.push(`${msg} ${JSON.stringify(props ?? {})}`),
      },
    });
    assertEquals(warned.length, 1, JSON.stringify(warned));
    assertStringIncludes(warned[0], "linked.md (symlink)");
  });
});

// #147 and review rev-pf-95b35d9 T3: readiness logs the permission flags it
// ran the app's tests with, or that it gave them none.
Deno.test("readiness: logs the flags it ran the app's tests with", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    const logged = async (flags: string[], config: string[] = []) => {
      const info: string[] = [];
      await model.methods.readiness.execute(args(), {
        ...ctx,
        runTests: async (d: string) => ({
          ...(await ctx.runTests(d)),
          flags,
          config,
        }),
        logger: {
          ...ctx.logger,
          info: (msg: string, props?: Record<string, unknown>) =>
            info.push(`${msg} ${JSON.stringify(props ?? {})}`),
        },
      });
      return info.filter((l) => l.startsWith("Ran the app's tests with"));
    };
    assertEquals(await logged(["-R", "--allow-run=git"]), [
      'Ran the app\'s tests with {flags} {"flags":"-R --allow-run=git"}',
    ]);
    assertEquals(await logged([]), [
      'Ran the app\'s tests with {flags} {"flags":"no permissions"}',
    ]);
    // The config options passed on with them (#147).
    assertEquals(await logged([], ["--config", "ci.json"]), [
      'Ran the app\'s tests with {flags} {"flags":"no permissions, and --config ci.json"}',
    ]);
  });
});

Deno.test("readiness: a change after the review, or a failing test, blocks", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    // The content now hashes differently from the one the report is named for.
    const changed = {
      ...ctx,
      runSwamp: async (a: string[], d: string) => {
        const out = await ctx.runSwamp(a, d);
        return { ...out, stdout: out.stdout.replace(/ab12/g, "cd34") };
      },
    };
    await model.methods.readiness.execute(args(), changed);
    const stale = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(stale.ready, false);
    assertEquals(stale.contentHash, "cd34".repeat(16));
    assertStringIncludes(
      (stale.blockers as string[]).join("\n"),
      "is not for the content as it is now",
    );

    const failing = {
      ...ctx,
      runTests: async (d: string) => {
        const run = await ctx.runTests(d);
        return {
          tests: run.tests!.map((t, i) => ({ ...t, passed: i !== 0 })),
        };
      },
    };
    await model.methods.readiness.execute(args(), failing);
    const red = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(red.ready, false);
    assertStringIncludes(
      (red.blockers as string[]).join("\n"),
      "1 test failed",
    );
  });
});

// ADR-004 item 1: the app definition a desk reads must match the type it sets
// up, so readiness checks it against the type's global arguments.
Deno.test("readiness: an app definition that disagrees with the type blocks", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const calls: string[][] = [];
    const swamp = async (a: string[], d: string) => {
      if (a.slice(0, 3).join(" ") === "behavior type describe") {
        calls.push(a);
        // The type the builder ended up with: vaultPath is now a secret, and
        // it gained a required notesDir the definition doesn't list.
        return {
          code: 0,
          stdout: JSON.stringify({
            globalArguments: {
              properties: { vaultPath: { sensitive: true }, notesDir: {} },
              required: ["vaultPath", "notesDir"],
            },
          }),
          stderr: "",
        };
      }
      return await ctx.runSwamp(a, d);
    };
    await model.methods.readiness.execute(args(), { ...ctx, runSwamp: swamp });
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(calls.map((c) => c[3]), [`@puddleworks/${NAME}`]);
    assertEquals(data.ready, false);
    const blockers = (data.blockers as string[]).join("\n");
    assertStringIncludes(
      blockers,
      `${NAME}.app-definition.json: vaultPath is sensitive in the type but not in the app definition`,
    );
    assertStringIncludes(
      blockers,
      `${NAME}.app-definition.json: notesDir is a required global argument of the type, but the app definition does not list it`,
    );
  });
});

Deno.test("readiness: a missing or unshipped app definition blocks", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const file = `${dir}/${NAME}.app-definition.json`;
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      manifest.replace(`  - ${NAME}.app-definition.json\n`, ""),
    );
    await model.methods.readiness.execute(args(), ctx);
    assertStringIncludes(
      (ctx.store.get(`readiness-${NAME}`)!.blockers as string[]).join("\n"),
      `The manifest's additionalFiles doesn't list ${NAME}.app-definition.json`,
    );
    await Deno.remove(file);
    await model.methods.readiness.execute(args(), ctx);
    assertStringIncludes(
      (ctx.store.get(`readiness-${NAME}`)!.blockers as string[]).join("\n"),
      `There is no ${NAME}.app-definition.json`,
    );
  });
});

Deno.test("readiness: a public decision is ready only at the commit the visibility check was of", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    const moved = async () => ({
      ...await cleanHistory(),
      head: "b".repeat(40),
    });
    await model.methods.readiness.execute(args(), {
      ...ctx,
      readHistory: moved,
    });
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, false);
    assertStringIncludes(
      (data.blockers as string[]).join("\n"),
      "run it again",
    );
  });
});

Deno.test("readiness: history that turned bad since the visibility check blocks", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    await model.methods.readiness.execute(args(), {
      ...ctx,
      readHistory: async () => ({
        ...await cleanHistory(),
        files: [{
          commit: "abc1234",
          path: "old.md",
          text: "/home/alice/x/\n",
        }],
      }),
    });
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, false);
    assertStringIncludes((data.blockers as string[]).join("\n"), "(history)");
  });
});

// A visibility record from before ADR 0008 checked no history or names.
Deno.test("readiness: a visibility check that holds no decision is run again", async () => {
  await withReviewedDraft(async (_dir, ctx) => {
    const { decision: _d, ...old } = ctx.store.get(`visibility-${NAME}`)!;
    ctx.store.set(`visibility-${NAME}`, old);
    await model.methods.readiness.execute(args(), ctx);
    const data = ctx.store.get(`readiness-${NAME}`)!;
    assertEquals(data.ready, false);
    assertStringIncludes(
      (data.blockers as string[]).join("\n"),
      "by an older Factory",
    );
  });
});

// A build begun when every first push was private keeps its manifest and its
// review: the check is run again with the reason, and it can go on.
Deno.test("readiness: a build under way with a private manifest goes on, with the reason", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const file = `${dir}/manifest.yaml`;
    await Deno.writeTextFile(
      file,
      (await Deno.readTextFile(file)).replace(
        "visibility: public",
        "visibility: private",
      ),
    );
    const check = async (more: Record<string, unknown>) => {
      await model.methods.visibility.execute(
        model.methods.visibility.arguments.parse({
          name: NAME,
          quality: 100,
          repoVisibility: "private",
          namesFile: NAMES_FILE,
          ...more,
        }),
        ctx,
      );
      await model.methods.readiness.execute(args(), ctx);
      return ctx.store.get(`readiness-${NAME}`)!;
    };
    assertEquals((await check({})).ready, false);
    const data = await check({
      privateReason: "Begun when every first push was private",
      privateUntil: "The push, minutes before it is made public",
      publicWhen: "The same yes",
    });
    assertEquals(data.ready, true, String(data.summary));
    assertStringIncludes(
      String(data.summary),
      "private when pushed, then public on the same yes",
    );
  });
});

// puddleworks-factory#228: a build delivered by pushing to main has a commit,
// not a pull request.
Deno.test("readiness: a pushed commit is recorded and shown as a commit, not a PR", async () => {
  const COMMIT = `${REPO}/commit/0123456789abcdef0123456789abcdef01234567`;
  await withReviewedDraft(async (_dir, ctx) => {
    await model.methods.readiness.execute(args({ pushedCommit: COMMIT }), ctx);
    const data = ctx.store.get(ctx.writes.at(-1)!.name)!;
    assertEquals(data.pushedCommit, COMMIT);
    assertEquals(data.pullRequest, null);
    assertStringIncludes(String(data.summary), `Pushed commit: ${COMMIT}`);
    assertEquals(String(data.summary).includes("PR:"), false);
    const before = ctx.writes.length;
    await assertRejects(
      () =>
        model.methods.readiness.execute(
          args({ pushedCommit: COMMIT, pullRequest: `${REPO}/pull/1` }),
          ctx,
        ),
      Error,
      "pullRequest or pushedCommit",
    );
    await assertRejects(
      () =>
        model.methods.readiness.execute(
          args({ pushedCommit: `${COMMIT}?token=SEKRET` }),
          ctx,
        ),
      Error,
      "pushedCommit",
    );
    assertEquals(ctx.writes.length, before);
  });
});

// puddleworks-factory#225: the build result takes its source from the draft
// record, so a checkout moved to another version by hand must block here,
// before the publish, not at Capture after it.
Deno.test("readiness: a draft record at another spec version than spec/app-spec.json blocks, naming revise", async () => {
  await withReviewedDraft(async (dir, ctx) => {
    const url = "https://capture.example/requests/r1";
    const v = (version: number) => ({
      url,
      version,
      specHash: String(version).repeat(64),
    });
    ctx.store.set(NAME, { ...ctx.store.get(NAME)!, source: v(1) });
    const appSpec = (source: unknown) =>
      Deno.writeTextFile(
        `${dir}/spec/app-spec.json`,
        JSON.stringify({ ...JSON.parse(EXAMPLE_TEXT), source }),
      );
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    const check = async () => {
      await model.methods.readiness.execute(args(), ctx);
      return ctx.store.get(ctx.writes.at(-1)!.name)!;
    };
    // The same version and hash on both sides is ready.
    await appSpec(v(1));
    const same = await check();
    assertEquals(same.ready, true, String(same.summary));
    // Another version, or the same version with another hash, is not.
    for (const moved of [v(2), { ...v(1), specHash: "f".repeat(64) }]) {
      await appSpec(moved);
      const data = await check();
      assertEquals(data.ready, false, JSON.stringify(moved));
      const said = (data.blockers as string[]).join("\n");
      assertStringIncludes(said, "spec/app-spec.json");
      assertStringIncludes(said, `version ${moved.version}`);
      assertStringIncludes(said, "@puddleworks/puddleworks-factory-revise");
    }
  });
});

// Review F2 (#225): readiness reads the criteria of the highest outcome spec
// in the request's folder, so the record must agree with that too, and a
// source missing on either side is a mismatch, not a reason to skip the check.
Deno.test("readiness: the record must match the highest outcome spec, and a missing source on either side blocks", async () => {
  const OUTCOME = JSON.parse(
    await Deno.readTextFile(
      new URL(
        "../../docs/contracts/outcome-spec.v1.example.json",
        import.meta.url,
      ),
    ),
  );
  const v2 = structuredClone(OUTCOME);
  v2.specification.version = 2;
  v2.agreement.specHash = "2".repeat(64);
  const src = (o: typeof OUTCOME) => ({
    url: o.request.url,
    version: o.specification.version,
    specHash: o.agreement.specHash,
  });
  const folder = `spec/requests/${OUTCOME.request.id}`;
  const blockers = async (
    ctx: Parameters<Parameters<typeof withReviewedDraft>[0]>[1],
  ) => {
    await model.methods.readiness.execute(args(), ctx);
    const data = ctx.store.get(ctx.writes.at(-1)!.name)!;
    return (data.blockers as string[]).filter((b) =>
      b.includes("draft record") ||
      b.includes("@puddleworks/puddleworks-factory-revise")
    );
  };
  const setUp = async (
    dir: string,
    ctx: Parameters<Parameters<typeof withReviewedDraft>[0]>[1],
    record: unknown,
    appSource: unknown,
    outcomes: Array<typeof OUTCOME>,
  ) => {
    const draft = { ...ctx.store.get(NAME)! };
    if (record === undefined) delete draft.source;
    else draft.source = record;
    ctx.store.set(NAME, draft);
    const app = { ...JSON.parse(EXAMPLE_TEXT) };
    if (appSource === undefined) delete app.source;
    else app.source = appSource;
    await Deno.mkdir(`${dir}/${folder}`, { recursive: true });
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, JSON.stringify(app));
    for (const o of outcomes) {
      await Deno.writeTextFile(
        `${dir}/${folder}/outcome-spec.v${o.specification.version}.json`,
        JSON.stringify(o),
      );
    }
  };
  // In step at v1 everywhere: nothing about the version blocks.
  await withReviewedDraft(async (dir, ctx) => {
    await setUp(dir, ctx, src(OUTCOME), src(OUTCOME), [OUTCOME]);
    assertEquals(await blockers(ctx), []);
  });
  // A: only outcome-spec.v2.json written by hand; record and app spec at v1.
  await withReviewedDraft(async (dir, ctx) => {
    await setUp(dir, ctx, src(OUTCOME), src(OUTCOME), [OUTCOME, v2]);
    const said = (await blockers(ctx)).join("\n");
    assertStringIncludes(said, `${folder}/outcome-spec.v2.json`);
    assertStringIncludes(said, "version 2");
  });
  // B: source deleted from spec/app-spec.json.
  await withReviewedDraft(async (dir, ctx) => {
    await setUp(dir, ctx, src(OUTCOME), undefined, [OUTCOME]);
    assertStringIncludes(
      (await blockers(ctx)).join("\n"),
      "spec/app-spec.json has no source",
    );
  });
  // D (delta review D1): a hand-written outcome-spec.v2.json that isn't a
  // valid outcome spec, with no agreement, is still the one readiness reads.
  await withReviewedDraft(async (dir, ctx) => {
    const bare = structuredClone(v2);
    delete bare.agreement;
    await setUp(dir, ctx, src(OUTCOME), src(OUTCOME), [OUTCOME, bare]);
    const said = (await blockers(ctx)).join("\n");
    assertStringIncludes(said, `${folder}/outcome-spec.v2.json`);
    assertStringIncludes(said, "version 2");
  });
  // Delta review D2: the same version with another specHash.
  await withReviewedDraft(async (dir, ctx) => {
    const other = structuredClone(OUTCOME);
    other.agreement.specHash = "9".repeat(64);
    await setUp(dir, ctx, src(OUTCOME), src(OUTCOME), [other]);
    const said = (await blockers(ctx)).join("\n");
    assertStringIncludes(said, `${folder}/outcome-spec.v1.json`);
    assertStringIncludes(said, "with another specHash");
  });
  // C: a record with no source, the app spec at v2.
  await withReviewedDraft(async (dir, ctx) => {
    await setUp(dir, ctx, undefined, src(v2), [OUTCOME, v2]);
    assertStringIncludes(
      (await blockers(ctx)).join("\n"),
      "draft record has no source",
    );
  });
});

// Review F6 (#228): pushedCommit names one pushed commit, the reviewed one.
Deno.test("readiness: pushedCommit must be a commit URL of the reviewed commit", async () => {
  const SHA = "0123456789abcdef0123456789abcdef01234567";
  await withReviewedDraft(async (_dir, ctx) => {
    const before = ctx.writes.length;
    for (
      const [bad, commit] of [
        [`${REPO}/pull/1`, undefined],
        [`${REPO}/commit/0123456`, undefined],
        [`${REPO}/commit/${SHA}/files`, undefined],
        [`${REPO}/tree/main`, undefined],
        [`${REPO}/commit/${"f".repeat(40)}`, SHA],
        [`${REPO}/commit/${"f".repeat(40)}`, SHA.slice(0, 7)],
      ] as const
    ) {
      await assertRejects(
        () =>
          model.methods.readiness.execute(
            args({ pushedCommit: bad, ...(commit ? { commit } : {}) }),
            ctx,
          ),
        Error,
        "pushedCommit",
        `${bad} ${commit}`,
      );
    }
    assertEquals(ctx.writes.length, before);
    // The reviewed commit in full, or a short form of it, is accepted.
    for (const commit of [SHA, SHA.slice(0, 12)]) {
      await model.methods.readiness.execute(
        args({ pushedCommit: `${REPO}/commit/${SHA}`, commit }),
        ctx,
      );
    }
  });
});
