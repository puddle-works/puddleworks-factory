/**
 * Tests for the draft model's `assess` method: record what an outcome needs
 * built before anything is drafted.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_assess_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.12";
import { model } from "./draft.ts";

const OUTCOME = await Deno.readTextFile(
  new URL("../../docs/contracts/outcome-spec.v1.example.json", import.meta.url),
);

function makeContext(typeScope = "@puddleworks", ourCollectives?: string[]) {
  const writes: Array<{ specName: string; name: string; data: unknown }> = [];
  return {
    globalArgs: { typeScope, ourCollectives },
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(specName: string, name: string, data: unknown) {
      writes.push({ specName, name, data });
      return Promise.resolve({ name });
    },
    readResource: () => Promise.resolve(null),
    writes,
  };
}

const NONE_MATCHED = JSON.stringify([
  { phrase: "what needs reordering this week", recipe: null },
  { phrase: "what should I reorder", recipe: null },
]);

async function withCandidates(
  text: string,
  fn: (file: string, matches: string) => Promise<void>,
  matches = NONE_MATCHED,
) {
  const dir = await Deno.makeTempDir({ prefix: "factory-assess-" });
  try {
    await Deno.writeTextFile(`${dir}/candidates.json`, text);
    await Deno.writeTextFile(`${dir}/matches.json`, matches);
    await fn(`${dir}/candidates.json`, `${dir}/matches.json`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const run = (ctx: ReturnType<typeof makeContext>, args: object) =>
  model.methods.assess.execute(
    model.methods.assess.arguments.parse({
      outcomeSpec: OUTCOME,
      delivery: "packaged_script",
      ...args,
    }),
    ctx,
  );

Deno.test("assess: records the verdict under the request's title as a slug", async () => {
  const candidates = [{
    extension: "@webframp/github",
    type: "@webframp/github",
    method: "get_repo_info",
    checks: {
      wholeJob: false,
      readOnly: true,
      inputs: true,
      settings: true,
      output: false,
    },
    note: "No file path in the answer",
  }];
  await withCandidates(JSON.stringify(candidates), async (file, matches) => {
    const ctx = makeContext();
    await run(ctx, { candidates: file, matches });
    const [w] = ctx.writes;
    assertEquals(w.specName, "assessment");
    assertEquals(
      w.name,
      "assessment-weekly-stock-count-and-reorder-list",
    );
    const data = w.data as Record<string, unknown> & {
      candidates: Array<{ failed: string[]; owner: string; note: string }>;
    };
    assertEquals(data.verdict, "build-functionality");
    assertEquals(data.candidates[0].failed, ["wholeJob", "output"]);
    assertEquals(data.candidates[0].owner, "external");
    assertEquals(data.candidates[0].note, "No file path in the answer");
  });
});

// puddleworks-factory#184: registry names can be nested.
Deno.test("assess: records a candidate from a nested package, with the checks it failed", async () => {
  const candidates = [{
    extension: "@swamp/aws/ec2",
    type: "@swamp/aws/ec2/instance",
    method: "get",
    checks: {
      wholeJob: false,
      readOnly: true,
      inputs: false,
      settings: true,
      output: false,
    },
    note: "no AMI model",
  }];
  await withCandidates(JSON.stringify(candidates), async (file, matches) => {
    const ctx = makeContext();
    await run(ctx, { candidates: file, matches });
    const data = ctx.writes[0].data as {
      verdict: string;
      candidates: Array<{ extension: string; owner: string; failed: string[] }>;
    };
    assertEquals(data.verdict, "build-functionality");
    assertEquals(data.candidates[0].extension, "@swamp/aws/ec2");
    assertEquals(data.candidates[0].owner, "external");
    assertEquals(data.candidates[0].failed, ["wholeJob", "inputs", "output"]);
  });
  // One of ours can be nested too, and extended.
  await withCandidates("[]", async (file, matches) => {
    const ctx = makeContext();
    await run(ctx, {
      candidates: file,
      matches,
      extend: "@puddleworks/aws/ec2",
    });
    assertEquals(
      (ctx.writes[0].data as Record<string, unknown>).verdict,
      "extend-our-extension",
    );
  });
});

Deno.test("assess: refuses candidates that aren't a list of them", async () => {
  for (const text of ["not json", '[{"extension":"@a/b"}]', "{}"]) {
    await withCandidates(text, async (file, matches) => {
      const ctx = makeContext();
      await assertRejects(() => run(ctx, { candidates: file, matches }), Error);
      assertEquals(ctx.writes, []);
    });
  }
});

Deno.test("assess: done needs a match result for every example phrasing", async () => {
  const one = JSON.stringify([
    { phrase: "what needs reordering this week", recipe: "reorder-list" },
  ]);
  await withCandidates("[]", async (file, matches) => {
    const ctx = makeContext();
    await assertRejects(
      () => run(ctx, { candidates: file, matches }),
      Error,
      '"what should I reorder"',
    );
    await assertRejects(
      () => run(ctx, { candidates: file }),
      Error,
      "No match result",
    );
    assertEquals(ctx.writes, []);
  }, one);
});

Deno.test("assess: an existing recipe for every phrasing is done", async () => {
  const both = JSON.stringify([
    {
      phrase: "what needs reordering this week",
      recipe: "reorder-list",
      extension: "@puddleworks/stock",
    },
    {
      phrase: "what should I reorder",
      recipe: "reorder-list",
      extension: "@puddleworks/stock",
    },
  ]);
  await withCandidates("[]", async (file, matches) => {
    const ctx = makeContext();
    await run(ctx, { candidates: file, matches });
    const data = ctx.writes[0].data as { verdict: string; matches: unknown[] };
    assertEquals(data.verdict, "done");
    assertEquals(data.matches.length, 2);
  }, both);
});

Deno.test("assess: with extend naming one of our extensions, the verdict is to extend it", async () => {
  await withCandidates("[]", async (file, matches) => {
    const ctx = makeContext();
    await run(ctx, {
      candidates: file,
      matches,
      extend: "@puddleworks/stock-count",
    });
    const data = ctx.writes[0].data as Record<string, unknown>;
    assertEquals(data.verdict, "extend-our-extension");
    assertEquals(data.chosen, {
      extension: "@puddleworks/stock-count",
      type: null,
      method: null,
    });
    // Left blank, as a workflow passes it, it is as before.
    const blank = makeContext();
    await run(blank, { candidates: file, matches, extend: "" });
    assertEquals(
      (blank.writes[0].data as Record<string, unknown>).verdict,
      "build-functionality",
    );
  });
});

// puddleworks-factory#168 (Y211): a candidates file that says one of ours is
// home is extended at its closest method, with no extend input, and the record
// keeps each candidate's home judgment.
Deno.test("assess: a home candidate in the file is extended with no extend input, and recorded", async () => {
  const all = {
    wholeJob: true,
    readOnly: true,
    inputs: true,
    settings: true,
    output: true,
  };
  await withCandidates(
    JSON.stringify([
      {
        extension: "@puddleworks/stock-count",
        type: "@puddleworks/stock-count",
        method: "count",
        checks: { ...all, output: false },
        home: true,
      },
      {
        extension: "@webframp/github",
        type: "@webframp/github",
        method: "prs",
        checks: { ...all, wholeJob: false },
      },
    ]),
    async (file, matches) => {
      const ctx = makeContext();
      await run(ctx, { candidates: file, matches });
      const data = ctx.writes[0].data as {
        verdict: string;
        chosen: unknown;
        reason: string;
        candidates: Array<{ home: boolean }>;
      };
      assertEquals(data.verdict, "extend-our-extension");
      assertEquals(data.chosen, {
        extension: "@puddleworks/stock-count",
        type: "@puddleworks/stock-count",
        method: "count",
      });
      assertStringIncludes(data.reason, "output");
      assertEquals(data.candidates.map((c) => c.home), [true, false]);
      // An extend input naming another of ours is refused, and nothing is
      // recorded.
      const other = makeContext();
      await assertRejects(
        () =>
          run(other, {
            candidates: file,
            matches,
            extend: "@puddleworks/exchange",
          }),
        Error,
        "@puddleworks/stock-count",
      );
      assertEquals(other.writes, []);
    },
  );
});

Deno.test("assess: refuses to extend an extension that isn't ours, and records nothing", async () => {
  await withCandidates("[]", async (file, matches) => {
    const ctx = makeContext();
    await assertRejects(
      () => run(ctx, { candidates: file, matches, extend: "@webframp/github" }),
      Error,
      "not in one of our collectives",
    );
    assertEquals(ctx.writes, []);
  });
});

// The README has a user set the model's typeScope to their own collective,
// and the skill passes extend=$COLLECTIVE/NAME: that collective is ours too.
Deno.test("assess: the model's own collective is ours, for extend and for a candidate", async () => {
  await withCandidates("[]", async (file, matches) => {
    const ctx = makeContext("@acme");
    await run(ctx, { candidates: file, matches, extend: "@acme/stock-count" });
    const data = ctx.writes[0].data as Record<string, unknown>;
    assertEquals(data.verdict, "extend-our-extension");
    assertEquals(data.chosen, {
      extension: "@acme/stock-count",
      type: null,
      method: null,
    });
    // Puddleworks' collectives are not: they are another team's (#186).
    const theirs = makeContext("@acme");
    const refused = await assertRejects(
      () =>
        run(theirs, {
          candidates: file,
          matches,
          extend: "@puddleworks/stock-count",
        }),
      Error,
      "not in one of our collectives",
    );
    assertStringIncludes(refused.message, "(@acme)");
    assertEquals(theirs.writes, []);
    // ourCollectives adds more, and the message names each one counted.
    const more = makeContext("@acme", ["@puddleworks", "@mesgme"]);
    await run(more, {
      candidates: file,
      matches,
      extend: "@puddleworks/stock-count",
    });
    assertEquals(
      (more.writes[0].data as Record<string, unknown>).verdict,
      "extend-our-extension",
    );
    const other = makeContext("@acme", ["@puddleworks", "@mesgme"]);
    const named = await assertRejects(
      () =>
        run(other, { candidates: file, matches, extend: "@webframp/github" }),
      Error,
      "not in one of our collectives",
    );
    assertStringIncludes(named.message, "(@puddleworks, @mesgme, @acme)");
    assertEquals(other.writes, []);
  });
  // A candidate that fits, in the model's collective, is our own extension.
  const fits = JSON.stringify([{
    extension: "@acme/stock",
    type: "@acme/stock",
    method: "low",
    checks: {
      wholeJob: true,
      readOnly: true,
      inputs: true,
      settings: true,
      output: true,
    },
  }]);
  await withCandidates(fits, async (file, matches) => {
    const ctx = makeContext("@acme");
    await run(ctx, { candidates: file, matches });
    assertEquals(
      (ctx.writes[0].data as Record<string, unknown>).verdict,
      "recipe-in-our-extension",
    );
    // To a model of another collective it is someone else's.
    const theirs = makeContext();
    await run(theirs, { candidates: file, matches });
    assertEquals(
      (theirs.writes[0].data as Record<string, unknown>).verdict,
      "recipe-in-pack",
    );
  });
});

// puddleworks-factory#186: an @acme instance judges a fitting @puddleworks
// extension external, so the verdict is a recipe in that pack, not a pull
// request to a Puddleworks repo.
Deno.test("assess: on an @acme instance, a fitting @puddleworks extension is external", async () => {
  const fits = JSON.stringify([{
    extension: "@puddleworks/stock",
    type: "@puddleworks/stock",
    method: "low",
    checks: {
      wholeJob: true,
      readOnly: true,
      inputs: true,
      settings: true,
      output: true,
    },
  }]);
  await withCandidates(fits, async (file, matches) => {
    const ctx = makeContext("@acme");
    await run(ctx, { candidates: file, matches });
    const data = ctx.writes[0].data as {
      verdict: string;
      candidates: Array<{ owner: string }>;
    };
    assertEquals(data.verdict, "recipe-in-pack");
    assertEquals(data.candidates[0].owner, "external");
  });
});

Deno.test("assess: ourCollectives defaults to none besides typeScope", () => {
  const args = model.globalArguments.parse({ typeScope: "@acme" });
  assertEquals(args.ourCollectives, []);
  assertEquals(
    model.globalArguments.safeParse({ ourCollectives: ["acme"] }).success,
    false,
  );
});

// Y1588 a: the extensions that have a factory of their own, and where each
// lives. It starts empty, so every update is built here, as before.
Deno.test("ownFactories defaults to none, and each names one extension and where its factory lives", () => {
  const parse = (ownFactories: unknown) =>
    model.globalArguments.safeParse({ typeScope: "@acme", ownFactories });
  assertEquals(
    model.globalArguments.parse({ typeScope: "@acme" }).ownFactories,
    [],
  );
  for (
    const at of [
      "https://github.com/acme/stock",
      "https://ampcode.com/@acme/stock",
    ]
  ) {
    assertEquals(parse([{ extension: "@acme/stock", at }]).success, true, at);
  }
  for (
    const bad of [
      [{ extension: "stock", at: "https://github.com/acme/stock" }],
      [{ extension: "@acme/stock" }],
      [{ extension: "@acme/stock", at: "http://github.com/acme/stock" }],
      [{ extension: "@acme/stock", at: "/srv/stock" }],
      [
        { extension: "@acme/stock", at: "https://github.com/acme/stock" },
        { extension: "@acme/stock", at: "https://github.com/acme/other" },
      ],
    ]
  ) assertEquals(parse(bad).success, false, JSON.stringify(bad));
});

// An instance made before ourCollectives gets none of the builder's
// collectives: only its own typeScope is ours (USERKEY).
Deno.test("assess: the upgrade gives an existing instance no other collectives", () => {
  const n = (v: string) => v.split(".").map(Number);
  const after = (a: string, b: string) => {
    const [x, y] = [n(a), n(b)];
    const i = x.findIndex((p, j) => p !== y[j]);
    return i >= 0 && x[i] > y[i];
  };
  const upgrade = (old: Record<string, unknown>) =>
    model.upgrades.filter((u) => after(u.toVersion, "2026.12.04.2"))
      .reduce((args, u) => u.upgradeAttributes(args), old);
  assertEquals(upgrade({ typeScope: "@acme" }), {
    typeScope: "@acme",
    ourCollectives: [],
  });
  // No typeScope is made up for an instance that never set one.
  assertEquals(upgrade({}), { ourCollectives: [] });
  assertEquals(
    upgrade({ typeScope: "@acme", ourCollectives: ["@acme-labs"] }),
    { typeScope: "@acme", ourCollectives: ["@acme-labs"] },
  );
});

// swamp runs every upgrade newer than an instance's typeVersion, in order.
function upgradeFrom(
  typeVersion: string,
  old: Record<string, unknown>,
): Record<string, unknown> {
  const n = (v: string) => v.split(".").map(Number);
  const after = (a: string, b: string) => {
    const [x, y] = [n(a), n(b)];
    const i = x.findIndex((p, j) => p !== y[j]);
    return i >= 0 && x[i] > y[i];
  };
  return model.upgrades.filter((u) => after(u.toVersion, typeVersion))
    .reduce((args, u) => u.upgradeAttributes(args), old);
}

const BUILDERS = ["@puddleworks", "@mesgme"];

// Before 2026.12.24.1, the 2026.12.09.1 upgrade gave an instance without
// ourCollectives the builder's two collectives. 2026.12.24.1 stopped giving
// them but left them on instances that already had them (L2, ADR 0009).
Deno.test("assess: upgrading drops the builder's two collectives an old upgrade gave", () => {
  for (const from of ["2026.12.09.1", "2026.12.22.1", "2026.12.24.1"]) {
    assertEquals(
      upgradeFrom(from, { typeScope: "@acme", ourCollectives: [...BUILDERS] }),
      { typeScope: "@acme" },
      from,
    );
  }
  // swamp fills in the setting's default, so the instance counts only its
  // own typeScope as ours.
  assertEquals(
    model.globalArguments.parse(
      upgradeFrom("2026.12.24.1", {
        typeScope: "@acme",
        ourCollectives: [...BUILDERS],
      }),
    ).ourCollectives,
    [],
  );
});

// Only that exact list came from the old upgrade; any other is the owner's.
Deno.test("assess: upgrading keeps any other ourCollectives list", () => {
  for (
    const ours of [
      ["@mesgme", "@puddleworks"],
      ["@puddleworks"],
      ["@mesgme"],
      [...BUILDERS, "@acme-labs"],
      ["@puddleworks", "@acme-labs"],
      ["@acme-labs", "@mesgme"],
      ["@acme-labs"],
      [],
    ]
  ) {
    const old = { typeScope: "@acme", ourCollectives: ours };
    assertEquals(upgradeFrom("2026.12.24.1", old), old, ours.join(","));
  }
});

// A stale instance as swamp stores it, saved by 2026.12.24.1 after the old
// upgrade gave it the builder's collectives.
Deno.test("assess: a stale instance file upgrades to the manifest's version without the builder's collectives", async () => {
  const saved = parse(`type: '@puddleworks/puddleworks-factory/draft'
typeVersion: 2026.12.24.1
id: 0b6a6c1e-4c1a-4e53-9d0e-7f1f2a3b4c5d
name: factory
version: 1
tags: {}
globalArguments:
  typeScope: '@acme'
  ourCollectives:
    - '@puddleworks'
    - '@mesgme'
methods: {}
`) as {
    type: string;
    typeVersion: string;
    globalArguments: Record<string, unknown>;
  };
  assertEquals(saved.type, model.type);
  const { version } = parse(
    await Deno.readTextFile(new URL("../../manifest.yaml", import.meta.url)),
  ) as { version: string };
  assertEquals(model.upgrades.at(-1)?.toVersion, version);
  const args = model.globalArguments.parse(
    upgradeFrom(String(saved.typeVersion), saved.globalArguments),
  );
  assertEquals(args.typeScope, "@acme");
  assertEquals(args.ourCollectives, []);
  // The same file with a list its owner chose keeps it.
  const own = { ...saved.globalArguments, ourCollectives: ["@acme-labs"] };
  assertEquals(
    model.globalArguments.parse(upgradeFrom(String(saved.typeVersion), own))
      .ourCollectives,
    ["@acme-labs"],
  );
});

// typeScope names every app's collective; a missing one never becomes the
// builder's @puddleworks (USERKEY).
Deno.test("assess: typeScope is required, with no default", () => {
  for (const args of [{}, { ourCollectives: [] }]) {
    const r = model.globalArguments.safeParse(args);
    assertEquals(r.success, false);
    const text = JSON.stringify(r.error?.issues);
    assertStringIncludes(text, "typeScope");
    assertStringIncludes(text, "there is no default");
    assertEquals(text.includes("@puddleworks"), false);
  }
});

Deno.test("assess: an instance without typeScope writes nothing and says what to set", async () => {
  await withCandidates("[]", async (candidates, matches) => {
    const ctx = makeContext();
    (ctx.globalArgs as { typeScope?: string }).typeScope = undefined;
    await assertRejects(
      () => run(ctx, { candidates, matches }),
      Error,
      "This model has no typeScope",
    );
    assertEquals(ctx.writes, []);
  });
});
