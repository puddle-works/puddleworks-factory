/**
 * Tests for the draft model's `publication` method (ADR 0008): after the push,
 * a package is made public only for the commit a named person said yes to and
 * the visibility check passed on, then checked from outside.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_publication_test.ts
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
  appCheckout,
  approved,
  builtAs,
  cleanHistory,
  readyInHand,
  tied,
} from "../lib/target_testing.ts";
import { fakeRegistry, registrySwamp } from "../lib/registry_testing.ts";

/** The version result is told was published, as swamp reports it (#161). */
const PUBLISHED = fakeRegistry({ latest: "2026.12.04.1" });

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);
const REPO = "https://github.com/example/obsidian-puddle-scanner";
const NAME = "obsidian-puddle-scanner";
const PKG = `@puddleworks/${NAME}`;

const COMMIT = "c".repeat(40);
/** What the visibility check records when a public decision may go ahead. */
const PASSED = {
  decision: "public",
  canBePublic: true,
  problems: [] as string[],
  commit: COMMIT,
};

/** swamp's registry, as `extension visibility` reads and sets it. */
function context(registry: { visibility: "public" | "private" }) {
  const store = new Map<string, Record<string, unknown>>();
  const calls: string[][] = [];
  const dirs: string[] = [];
  return {
    globalArgs: { typeScope: "@puddleworks" },
    readHistory: cleanHistory,
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(_s: string, name: string, data: Record<string, unknown>) {
      store.set(name, data);
      return Promise.resolve({ name });
    },
    readResource: (name: string) => Promise.resolve(store.get(name) ?? null),
    runSwamp: (args: string[], cwd: string) => {
      calls.push(args);
      dirs.push(cwd);
      const before = registry.visibility;
      if (args.includes("--set")) {
        registry.visibility = args[args.indexOf("--set") + 1] as "public";
      }
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({
          before,
          after: registry.visibility,
          changed: before !== registry.visibility,
        }),
        stderr: "",
      });
    },
    store,
    calls,
    dirs,
  };
}

async function withDraft(
  registry: { visibility: "public" | "private" },
  /** What the registry API answers someone who isn't signed in. */
  status: () => number,
  fn: (
    ctx: ReturnType<typeof context>,
    fetched: string[],
    dir: string,
  ) => Promise<void>,
  /** A registry that does something else than answer. */
  registryApi?: (url: string, init?: RequestInit) => Promise<Response>,
) {
  const dir = await appCheckout(REPO, "factory-publication-");
  const fetched: string[] = [];
  using _fetch = stub(io, "fetch", (url, init) => {
    const { signal: _signal, ...rest } = init ?? {};
    fetched.push(`${url} ${JSON.stringify(rest)}`);
    // result's check reads the public list of versions (#161).
    if (String(url).includes("/versions?page=")) {
      return Promise.resolve(Response.json({
        versions: [{ version: "2026.12.04.1" }],
        meta: { total: 1, page: 1, perPage: 20 },
      }));
    }
    return registryApi?.(url, init) ??
      Promise.resolve(new Response("{}", { status: status() }));
  });
  try {
    const ctx = context(registry);
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({
          spec: EXAMPLE_TEXT,
          targetDir: dir,
          repository: REPO,
        }),
      ),
      ctx,
    );
    ctx.store.set(`visibility-${NAME}`, { ...PASSED });
    // The build published is the one the registry lists.
    await builtAs(dir, "2026.12.04.1");
    await fn(ctx, fetched, dir);
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}

const run = (ctx: ReturnType<typeof context>, args: object) =>
  model.methods.publication.execute(
    model.methods.publication.arguments.parse({
      name: NAME,
      commit: COMMIT,
      ...args,
    }),
    ctx,
  );

Deno.test("publication: a public decision makes it public, then checks from outside", async () => {
  const registry: { visibility: "public" | "private" } = {
    visibility: "private",
  };
  await withDraft(
    registry,
    () => registry.visibility === "public" ? 200 : 404,
    async (ctx, fetched) => {
      await run(ctx, { decision: "public", approvedBy: "Priya Shah" });
      assertEquals(ctx.calls, [
        ["extension", "visibility", PKG, "--set", "public", "--yes", "--json"],
      ]);
      assertEquals(fetched, [
        `https://swamp-club.com/api/v1/extensions/${PKG} {"redirect":"manual"}`,
      ]);
      const data = ctx.store.get(`publication-${NAME}`)!;
      assertEquals(data.extension, PKG);
      assertEquals(data.decision, "public");
      assertEquals(data.approvedBy, "Priya Shah");
      assertEquals(data.commit, COMMIT);
      assertEquals(data.before, "private");
      assertEquals(data.after, "public");
      assertEquals(data.registryStatus, 200);
      assertEquals(data.problems, []);
    },
  );
});

Deno.test("publication: making it public needs the name of the person who said yes", () => {
  for (const approvedBy of [undefined, "", "  "]) {
    const parsed = model.methods.publication.arguments.safeParse({
      name: NAME,
      decision: "public",
      commit: COMMIT,
      approvedBy,
    });
    assertEquals(parsed.success, false, String(approvedBy));
    assertStringIncludes(parsed.error!.message, "approvedBy");
  }
});

Deno.test("publication: a private decision changes nothing, and checks it is not public", async () => {
  const registry: { visibility: "public" | "private" } = {
    visibility: "private",
  };
  await withDraft(registry, () => 404, async (ctx) => {
    await run(ctx, { decision: "private" });
    assertEquals(ctx.calls, [["extension", "visibility", PKG, "--json"]]);
    const data = ctx.store.get(`publication-${NAME}`)!;
    assertEquals(data.after, "private");
    assertEquals(data.registryStatus, 404);
    assertEquals(data.problems, []);
  });
});

Deno.test("publication: a package public without a public decision is flagged", async () => {
  const registry: { visibility: "public" | "private" } = {
    visibility: "public",
  };
  await withDraft(registry, () => 200, async (ctx) => {
    const err = await assertRejects(
      () => run(ctx, { decision: "private" }),
      Error,
    );
    assertStringIncludes(err.message, "public without a public decision");
    // Recorded all the same, so the flag isn't lost.
    const data = ctx.store.get(`publication-${NAME}`)!;
    assertEquals((data.problems as string[]).length, 2);
  });
});

Deno.test("publication: public in swamp but not reachable from outside fails", async () => {
  const registry: { visibility: "public" | "private" } = {
    visibility: "private",
  };
  await withDraft(registry, () => 404, async (ctx) => {
    const err = await assertRejects(
      () => run(ctx, { decision: "public", approvedBy: "Priya Shah" }),
      Error,
    );
    assertStringIncludes(err.message, "answered 404, not 200");
  });
});

const PRIVATE = { visibility: "private" as "public" | "private" };
const record = (ctx: ReturnType<typeof context>) =>
  ctx.store.get(`publication-${NAME}`) as {
    before: string | null;
    after: string | null;
    registryStatus: number | null;
    problems: string[];
  };

// swamp only asks the registry, so any folder will do to run it in. The
// build's checkout is often gone by now: its pull request is merged.
Deno.test("publication: runs swamp in the build's checkout, or in targetDir", async () => {
  await withDraft({ ...PRIVATE }, () => 404, async (ctx, _fetched, dir) => {
    await run(ctx, { decision: "private" });
    assertEquals(ctx.dirs, [dir]);
    const other = await Deno.makeTempDir({ prefix: "factory-publication-" });
    try {
      await run(ctx, { decision: "private", targetDir: `${other}/` });
      assertEquals(ctx.dirs, [dir, other]);
    } finally {
      await Deno.remove(other, { recursive: true });
    }
  });
});

Deno.test("publication: a checkout that is gone is refused, saying to pass targetDir", async () => {
  await withDraft({ ...PRIVATE }, () => 404, async (ctx, fetched, dir) => {
    await Deno.remove(dir, { recursive: true });
    const gone = await assertRejects(
      () => run(ctx, { decision: "public", approvedBy: "Priya Shah" }),
      Error,
      "targetDir",
    );
    assertStringIncludes(gone.message, dir);
    assertStringIncludes(gone.message, "is not there");
    assertStringIncludes(gone.message, "Nothing was changed");
    // The same for a targetDir that is no folder.
    const wrong = await assertRejects(
      () => run(ctx, { decision: "private", targetDir: `${dir}/nowhere` }),
      Error,
      `targetDir ${dir}/nowhere is not a folder`,
    );
    assertStringIncludes(wrong.message, "Nothing was changed");
    assertEquals(ctx.calls, []);
    assertEquals(fetched, []);
    assertEquals(ctx.store.has(`publication-${NAME}`), false);
    // With one that is there, it goes through.
    const other = await Deno.makeTempDir({ prefix: "factory-publication-" });
    try {
      await run(ctx, { decision: "private", targetDir: other });
      assertEquals(ctx.dirs, [other]);
      assertEquals(record(ctx).problems, []);
    } finally {
      await Deno.remove(other, { recursive: true });
    }
  });
});

Deno.test("publication: swamp exiting non-zero is a problem, recorded, and the registry is still asked", async () => {
  await withDraft({ ...PRIVATE }, () => 404, async (ctx, fetched) => {
    ctx.runSwamp = (args) => {
      ctx.calls.push(args);
      return Promise.resolve({ code: 1, stdout: "", stderr: "not signed in" });
    };
    const err = await assertRejects(
      () => run(ctx, { decision: "private" }),
      Error,
      "needs a look",
    );
    assertStringIncludes(err.message, "not signed in");
    assertEquals(fetched.length, 1);
    assertEquals(record(ctx).before, null);
    assertEquals(record(ctx).after, null);
    assertEquals(record(ctx).registryStatus, 404);
    assertEquals(record(ctx).problems.length, 1);
  });
});

Deno.test("publication: an answer from swamp that isn't JSON is a problem, recorded", async () => {
  await withDraft({ ...PRIVATE }, () => 404, async (ctx) => {
    ctx.runSwamp = () =>
      Promise.resolve({ code: 0, stdout: "Visibility: private", stderr: "" });
    const err = await assertRejects(
      () => run(ctx, { decision: "private" }),
      Error,
      "did not answer JSON",
    );
    assertStringIncludes(err.message, `visibility ${PKG} --json`);
    assertEquals(record(ctx).after, null);
    assertEquals(record(ctx).problems.length, 1);
  });
});

Deno.test("publication: a package swamp says is still private after --set public fails", async () => {
  await withDraft({ ...PRIVATE }, () => 404, async (ctx) => {
    ctx.runSwamp = (args) => {
      ctx.calls.push(args);
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({
          before: "private",
          after: "private",
          changed: false,
        }),
        stderr: "",
      });
    };
    const err = await assertRejects(
      () => run(ctx, { decision: "public", approvedBy: "Priya Shah" }),
      Error,
      `swamp says ${PKG} is still private after --set public.`,
    );
    assertStringIncludes(err.message, "answered 404, not 200");
    assertEquals(record(ctx).after, "private");
    assertEquals(record(ctx).problems.length, 2);
  });
});

// The registry is asked after --set public and before the record is
// written, so a request that fails or never answers must not lose the
// record, and must say what may already have happened.
Deno.test("publication: a registry request that fails is a problem that says it may already be public", async () => {
  const registry = { ...PRIVATE };
  await withDraft(registry, () => 404, async (ctx) => {
    const err = await assertRejects(
      () => run(ctx, { decision: "public", approvedBy: "Priya Shah" }),
      Error,
      "could not be asked",
    );
    assertStringIncludes(err.message, "connection reset");
    assertStringIncludes(err.message, "may already be public");
    assertStringIncludes(err.message, "again is safe");
    assertEquals(registry.visibility, "public");
    assertEquals(record(ctx).after, "public");
    assertEquals(record(ctx).registryStatus, null);
    assertEquals(record(ctx).problems.length, 1);

    // For a private decision nothing was set, and it says so.
    const checked = await assertRejects(
      () => run(ctx, { decision: "private" }),
      Error,
      "could not be asked",
    );
    assertEquals(checked.message.includes("may already be public"), false);
    assertStringIncludes(checked.message, "again is safe");
  }, () => Promise.reject(new TypeError("connection reset")));
});

Deno.test("publication: the registry request has a time limit, and a stall is a problem, recorded", async () => {
  const registry = { ...PRIVATE };
  await withDraft(registry, () => 404, async (ctx) => {
    const limits: number[] = [];
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    using _limit = stub(AbortSignal, "timeout", (ms: number) => {
      limits.push(ms);
      return timeout(20);
    });
    const err = await assertRejects(
      () => run(ctx, { decision: "public", approvedBy: "Priya Shah" }),
      Error,
      "did not answer",
    );
    assertEquals(limits, [30_000]);
    assertStringIncludes(err.message, "within 30 seconds");
    assertStringIncludes(err.message, "may already be public");
    assertStringIncludes(err.message, "again is safe");
    assertEquals(record(ctx).after, "public");
    assertEquals(record(ctx).registryStatus, null);
    assertEquals(record(ctx).problems.length, 1);
    // A registry that never answers: only the limit ends the request.
  }, (_url, init) =>
    new Promise<Response>((_, reject) => {
      const signal = init?.signal;
      if (!signal) return;
      signal.addEventListener("abort", () => reject(signal.reason));
    }));
});

Deno.test("publication: swamp giving no answer is a problem, recorded, not a lost record", async () => {
  await withDraft({ ...PRIVATE }, () => 200, async (ctx) => {
    ctx.runSwamp = () =>
      Promise.reject(new Error("swamp gave no answer in 120 s"));
    const err = await assertRejects(
      () => run(ctx, { decision: "public", approvedBy: "Priya Shah" }),
      Error,
      "swamp gave no answer in 120 s",
    );
    assertStringIncludes(err.message, "may already be public");
    assertStringIncludes(err.message, "again is safe");
    assertEquals(record(ctx).after, null);
    assertEquals(record(ctx).registryStatus, 200);
    assertEquals(record(ctx).problems.length, 1);
  });
});

// The build result's published.visibility is who can see the package once
// the build is done, which the publication record holds as `after`. A
// result run by hand can't say otherwise.
const result = (ctx: ReturnType<typeof context>, visibility: string) => {
  readyInHand(ctx.store, NAME, "2026.12.04.1");
  return model.methods.result.execute(
    model.methods.result.arguments.parse({
      name: NAME,
      buildRef: "c5aaad329c9ceb4edc0504a98ff5d6e5528ac8fd",
      publishedVersion: "2026.12.04.1",
      publishedVisibility: visibility,
    }),
    tied({ ...ctx, runSwamp: registrySwamp(PUBLISHED, ctx.runSwamp) }),
  );
};
const published = (ctx: ReturnType<typeof context>) =>
  (ctx.store.get(`build-result-${NAME}`) as {
    published?: { visibility: string };
  } | undefined)?.published?.visibility;

Deno.test("result: refuses a publishedVisibility the publication record doesn't hold", async () => {
  const registry = { ...PRIVATE };
  await withDraft(
    registry,
    () => registry.visibility === "public" ? 200 : 404,
    async (ctx) => {
      // No publication record yet: as before, what is given is recorded.
      await result(ctx, "private");
      assertEquals(published(ctx), "private");

      await run(ctx, { decision: "public", approvedBy: "Priya Shah" });
      const refused = await assertRejects(
        () => result(ctx, "private"),
        Error,
        "publishedVisibility is private",
      );
      assertStringIncludes(refused.message, `publication-${NAME}`);
      assertStringIncludes(refused.message, `${PKG} is public`);
      assertStringIncludes(refused.message, "publishedVisibility=public");
      assertStringIncludes(refused.message, "publication again");
      assertEquals(published(ctx), "private");
      await result(ctx, "public");
      assertEquals(published(ctx), "public");
    },
  );
});

Deno.test("result: a private record refuses public, and a record with no answer from swamp decides nothing", async () => {
  await withDraft({ ...PRIVATE }, () => 404, async (ctx) => {
    await run(ctx, { decision: "private" });
    const refused = await assertRejects(
      () => result(ctx, "public"),
      Error,
      "publishedVisibility is public",
    );
    assertStringIncludes(refused.message, `${PKG} is private`);
    assertStringIncludes(refused.message, "publishedVisibility=private");
    await result(ctx, "private");
    assertEquals(published(ctx), "private");

    // swamp gave no answer: the record's after is null.
    ctx.runSwamp = () =>
      Promise.resolve({ code: 1, stdout: "", stderr: "not signed in" });
    await assertRejects(() => run(ctx, { decision: "private" }));
    assertEquals(record(ctx).after, null);
    await result(ctx, "public");
    assertEquals(published(ctx), "public");
  });
});

// Skill text is not the only guard: nothing is asked of swamp or the registry
// until the visibility check has passed on the commit the yes was to.
Deno.test("publication: refuses a public decision the visibility check has not passed on that commit", async () => {
  for (
    const [record, why] of [
      [null, "has not run"],
      // Written by a Factory from before the history and names checks.
      [{ canBePublic: true }, "not for a public decision"],
      [{ ...PASSED, decision: "private" }, "not for a public decision"],
      [{ ...PASSED, canBePublic: false }, "did not pass"],
      [{ ...PASSED, problems: ["no reason"] }, "did not pass"],
      [{ ...PASSED, commit: "d".repeat(40) }, "was of dddd"],
      [{ ...PASSED, commit: null }, "was of no commit"],
    ] as Array<[Record<string, unknown> | null, string]>
  ) {
    await withDraft({ ...PRIVATE }, () => 200, async (ctx, fetched) => {
      if (record) ctx.store.set(`visibility-${NAME}`, record);
      else ctx.store.delete(`visibility-${NAME}`);
      const err = await assertRejects(
        () => run(ctx, { decision: "public", approvedBy: "Priya Shah" }),
        Error,
      );
      assertStringIncludes(err.message, why);
      assertEquals(ctx.calls, []);
      assertEquals(fetched, []);
      assertEquals(ctx.store.has(`publication-${NAME}`), false);
    });
  }
});

Deno.test("publication: a public decision needs the full ID of the commit", () => {
  for (const commit of [undefined, "", "abc1234", "main"]) {
    const parsed = model.methods.publication.arguments.safeParse({
      name: NAME,
      decision: "public",
      approvedBy: "Priya Shah",
      commit,
    });
    assertEquals(parsed.success, false, String(commit));
    assertStringIncludes(parsed.error!.message, "commit");
  }
});
