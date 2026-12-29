/**
 * Tests for the draft model's `prefill` method: write a starter app spec from
 * an agreed outcome spec, for the builder to finish.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_prefill_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { model } from "./draft.ts";
import { outcomeSpecHash } from "../lib/spec_source.ts";

const OUTCOME_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/outcome-spec.v1.example.json", import.meta.url),
);
const APP_SPEC_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);

function makeContext() {
  const writes: Array<
    { specName: string; name: string; data: Record<string, unknown> }
  > = [];
  return {
    globalArgs: { typeScope: "@puddleworks" },
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(
      specName: string,
      name: string,
      data: Record<string, unknown>,
    ) {
      writes.push({ specName, name, data });
      return Promise.resolve({ name });
    },
    writes,
  };
}

async function inTempDir(fn: (dir: string) => Promise<void>) {
  const dir = await Deno.makeTempDir({ prefix: "factory-prefill-" });
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const args = (out: string, overrides: Record<string, unknown> = {}) =>
  model.methods.prefill.arguments.parse({
    outcomeSpec: OUTCOME_TEXT,
    out,
    ...overrides,
  });

Deno.test("prefill: writes a starter app spec to out", async () => {
  await inTempDir(async (dir) => {
    const out = `${dir}/new/app-spec.json`;
    await model.methods.prefill.execute(args(out), makeContext());
    const starter = JSON.parse(await Deno.readTextFile(out));
    assertEquals(starter.apiVersion, "puddleworks.dev/app-spec/v1");
    assertEquals(starter.name, "weekly-stock-count-and-reorder-list");
    assertEquals(starter.source.version, 1);
    assertEquals(starter.delivery.method, "");
  });
});

Deno.test("prefill: a title that slugs to latest writes no file and no record", async () => {
  await inTempDir(async (dir) => {
    const outcome = JSON.parse(OUTCOME_TEXT);
    outcome.request.title = "Latest";
    const out = `${dir}/new/app-spec.json`;
    const ctx = makeContext();
    await assertRejects(
      () =>
        model.methods.prefill.execute(
          args(out, { outcomeSpec: JSON.stringify(outcome) }),
          ctx,
        ),
      Error,
      "swamp keeps for itself",
    );
    assertEquals(ctx.writes, []);
    assertEquals([...Deno.readDirSync(dir)], []);
  });
});

Deno.test("prefill: an out with no directory writes only that file", async () => {
  await inTempDir(async (dir) => {
    const cwd = Deno.cwd();
    Deno.chdir(dir);
    try {
      await model.methods.prefill.execute(args("app-spec.json"), makeContext());
    } finally {
      Deno.chdir(cwd);
    }
    const names = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names, ["app-spec.json"]);
  });
});

Deno.test("prefill: records what is left to decide in a prefill resource", async () => {
  await inTempDir(async (dir) => {
    const ctx = makeContext();
    const out = `${dir}/app-spec.json`;
    await model.methods.prefill.execute(args(out), ctx);
    assertEquals(ctx.writes.length, 1);
    const [w] = ctx.writes;
    assertEquals(w.specName, "prefill");
    assertEquals(w.name, "prefill-weekly-stock-count-and-reorder-list");
    assertEquals(w.data.out, out);
    assertEquals(w.data.specSource, "inline");
    assertEquals((w.data.toDecide as string[]).length, 6);
    assertEquals(w.data.warnings, []);
    assertEquals(
      model.resources.prefill.schema.safeParse(w.data).success,
      true,
    );
  });
});

// BUILD-TARGET a: the record says which factory builds an agreed update, and
// that the extension needs one of its own; specHash covers the change.
Deno.test("prefill: records an update's route, and that its extension needs a factory", async () => {
  await inTempDir(async (dir) => {
    const outcome = JSON.parse(OUTCOME_TEXT);
    outcome.specification.change = {
      kind: "update",
      extension: "@puddleworks/stock-count",
    };
    outcome.agreement.specHash = await outcomeSpecHash(outcome);
    const ctx = makeContext();
    const out = `${dir}/app-spec.json`;
    await model.methods.prefill.execute(
      args(out, { outcomeSpec: JSON.stringify(outcome) }),
      ctx,
    );
    const [w] = ctx.writes;
    assertEquals(w.data.route, {
      change: "update",
      extension: "@puddleworks/stock-count",
      factory: null,
      needsOwnFactory: true,
    });
    assertStringIncludes(
      (w.data.warnings as string[]).join(" "),
      "has no factory of its own yet",
    );
    assertEquals(
      model.resources.prefill.schema.safeParse(w.data).success,
      true,
    );
    // A record written before the field still parses.
    const { route: _route, ...old } = w.data;
    assertEquals(model.resources.prefill.schema.safeParse(old).success, true);
    // A change added after the agreement isn't the specification agreed.
    outcome.specification.change = { kind: "new" };
    await assertRejects(
      () =>
        model.methods.prefill.execute(
          args(`${dir}/b.json`, { outcomeSpec: JSON.stringify(outcome) }),
          makeContext(),
        ),
      Error,
      "is not the specification agreed",
    );
  });
});

// Y1588 a: the model's ownFactories setting says where an update goes.
Deno.test("prefill: an update to a listed extension records where its factory lives", async () => {
  await inTempDir(async (dir) => {
    const outcome = JSON.parse(OUTCOME_TEXT);
    outcome.specification.change = {
      kind: "update",
      extension: "@puddleworks/stock-count",
    };
    outcome.agreement.specHash = await outcomeSpecHash(outcome);
    const at = "https://github.com/puddle-works/stock-count";
    const ctx = makeContext();
    await model.methods.prefill.execute(
      args(`${dir}/app-spec.json`, { outcomeSpec: JSON.stringify(outcome) }),
      {
        ...ctx,
        globalArgs: {
          ...ctx.globalArgs,
          ownFactories: [{ extension: "@puddleworks/stock-count", at }],
        },
      },
    );
    const route = ctx.writes[0].data.route as Record<string, unknown>;
    assertEquals(route.factory, at);
    assertEquals(route.needsOwnFactory, false);
  });
});

Deno.test("prefill: refuses to replace a starter the builder may have edited", async () => {
  await inTempDir(async (dir) => {
    const out = `${dir}/app-spec.json`;
    await Deno.writeTextFile(out, "edited");
    const ctx = makeContext();
    await assertRejects(
      () => model.methods.prefill.execute(args(out), ctx),
      Error,
      "overwrite=true",
    );
    assertEquals(await Deno.readTextFile(out), "edited");
    assertEquals(ctx.writes.length, 0);
  });
});

Deno.test("prefill: overwrite=true replaces the starter", async () => {
  await inTempDir(async (dir) => {
    const out = `${dir}/app-spec.json`;
    await Deno.writeTextFile(out, "edited");
    await model.methods.prefill.execute(
      args(out, { overwrite: true }),
      makeContext(),
    );
    assertStringIncludes(await Deno.readTextFile(out), "AppSpec");
  });
});

Deno.test("prefill: an app spec is refused and nothing is written", async () => {
  await inTempDir(async (dir) => {
    const out = `${dir}/app-spec.json`;
    const ctx = makeContext();
    await assertRejects(
      () =>
        model.methods.prefill.execute(
          args(out, { outcomeSpec: APP_SPEC_TEXT }),
          ctx,
        ),
      Error,
      "outcome-spec/v1",
    );
    await assertRejects(() => Deno.stat(out));
    assertEquals(ctx.writes.length, 0);
  });
});

Deno.test("prefill: a request link that is not http or https writes nothing", async () => {
  await inTempDir(async (dir) => {
    const outcome = JSON.parse(OUTCOME_TEXT);
    outcome.request.url = "javascript:alert(1)";
    const out = `${dir}/app-spec.json`;
    const ctx = makeContext();
    await assertRejects(
      () =>
        model.methods.prefill.execute(
          args(out, { outcomeSpec: JSON.stringify(outcome) }),
          ctx,
        ),
      Error,
      "request.url",
    );
    assertEquals(ctx.writes, []);
    assertEquals(await Deno.stat(out).then(() => true, () => false), false);
  });
});

Deno.test("prefill: an outcome spec with no spec hash writes nothing", async () => {
  await inTempDir(async (dir) => {
    const outcome = JSON.parse(OUTCOME_TEXT);
    outcome.agreement.specHash = "";
    const out = `${dir}/app-spec.json`;
    const ctx = makeContext();
    await assertRejects(
      () =>
        model.methods.prefill.execute(
          args(out, { outcomeSpec: JSON.stringify(outcome) }),
          ctx,
        ),
      Error,
      "agreement.specHash",
    );
    assertEquals(ctx.writes, []);
    assertEquals(await Deno.stat(out).then(() => true, () => false), false);
  });
});
