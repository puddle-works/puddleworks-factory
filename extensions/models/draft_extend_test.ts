/**
 * Tests for the draft model's `extend` method: change an app that one
 * request built for another request, without drafting a skeleton and without
 * touching its code.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_extend_test.ts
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
  checkoutInHand,
  cleanHistory,
  makeFifo,
  readyInHand,
  settlesWithin,
  tied,
} from "../lib/target_testing.ts";
import { roundRecord } from "../lib/evidence_testing.ts";
import { outcomeSpecHash } from "../lib/spec_source.ts";
import { fakeRegistry, registrySwamp } from "../lib/registry_testing.ts";

/** Every package published up to a far version: these tests are about something else (#161). */
const ANY_REGISTRY = fakeRegistry({ latest: "9999.12.31.1" });

const APP_SPEC = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);
/** Request A, which the app was built for. */
const A = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/outcome-spec.v1.example.json",
      import.meta.url,
    ),
  ),
);
const NAME = JSON.parse(APP_SPEC).name as string;
const REPO = `https://github.com/example/${NAME}`;
const A_ID = A.request.id as string;
const B_ID = "e2d6574b-9005-4253-874e-33c44647f0e5";
const B_DIR = `spec/requests/${B_ID}`;

/** Request B, agreed later, which changes the same app. */
async function requestB(
  edit: (s: typeof A) => void = () => {},
): Promise<string> {
  const b = structuredClone(A);
  b.request.id = B_ID;
  b.request.title = "Send the reorder list to suppliers";
  b.request.url = `https://capture.example.com/requests/${B_ID}`;
  b.specification.version = 1;
  b.specification.desiredOutcome = "Suppliers get the reorder list.";
  b.specification.scope.in = ["A sendOrders method"];
  b.specification.acceptanceCriteria = [
    { id: "L1", text: "An order is sent to each supplier" },
  ];
  b.specification.recipe = {
    examples: [{ phrase: "send this week's orders", answer: "Who got one." }],
    pieces: [],
    whenEmpty: "Nothing to order.",
  };
  b.agreement.agreedBy.email = "priya.shah@acme-stores.co.uk";
  edit(b);
  b.agreement.specHash = await outcomeSpecHash(b);
  return JSON.stringify(b);
}

function makeContext() {
  const store = new Map<string, Record<string, unknown>>();
  return {
    runSwamp: registrySwamp(ANY_REGISTRY),
    globalArgs: { typeScope: "@puddleworks" },
    readHistory: cleanHistory,
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(_spec: string, name: string, data: Record<string, unknown>) {
      store.set(name, structuredClone(data));
      return Promise.resolve({ name });
    },
    readResource: (name: string) =>
      Promise.resolve(structuredClone(store.get(name) ?? null)),
    store,
  };
}

type Ctx = ReturnType<typeof makeContext>;

/** Every file under dir, relative to it, with its text, but for .git. */
async function snapshot(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const walk = async (at: string) => {
    for await (const e of Deno.readDir(at ? `${dir}/${at}` : dir)) {
      const rel = at ? `${at}/${e.name}` : e.name;
      if (rel === ".git") continue;
      if (e.isDirectory) await walk(rel);
      else out[rel] = await Deno.readTextFile(`${dir}/${rel}`);
    }
  };
  await walk("");
  return out;
}

/** Record that the build in hand was published, as step 12's result does. */
const publish = async (ctx: Ctx, version = "2026.11.10.1") => {
  // The checkout in hand is the build published as `version`.
  await builtAs(checkoutInHand(ctx.store, NAME), version);
  readyInHand(ctx.store, NAME, version);
  return model.methods.result.execute(
    model.methods.result.arguments.parse({
      name: NAME,
      buildRef: "c5aaad329c9ceb4edc0504a98ff5d6e5528ac8fd",
      publishedVersion: version,
      publishedVisibility: "private",
    }),
    tied(ctx),
  );
};

/**
 * An app built for request A, and published unless `published` is false.
 * `layout` is where A's files are: `flat`, in spec/ itself, as every app was
 * built before requests had folders; `folders`, in spec/requests/<A>/; or
 * `none`, built from an app spec alone.
 */
async function withApp(
  layout: "flat" | "folders" | "none",
  fn: (dir: string, ctx: Ctx) => Promise<void>,
  published = true,
) {
  const dir = await appCheckout(REPO, "factory-extend-");
  try {
    const ctx = makeContext();
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({ spec: APP_SPEC, targetDir: dir, repository: REPO }),
      ),
      ctx,
    );
    const at = layout === "folders" ? `spec/requests/${A_ID}` : "spec";
    await Deno.mkdir(`${dir}/${at}`, { recursive: true });
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, APP_SPEC);
    if (layout !== "none") {
      await Deno.writeTextFile(
        `${dir}/${at}/outcome-spec.v1.json`,
        JSON.stringify(A),
      );
      await Deno.writeTextFile(
        `${dir}/${at}/acceptance.json`,
        '{"criteria":[]}',
      );
    }
    if (published) await publish(ctx);
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const run = (ctx: Ctx, args: object) =>
  model.methods.extend.execute(
    model.methods.extend.arguments.parse({ name: NAME, ...args }),
    ctx,
  );

const requests = (ctx: Ctx) =>
  ctx.store.get(`requests-${NAME}`) as {
    first: string | null;
    building: string | null;
    left?: Array<{
      request: string | null;
      version?: number;
      rounds: number;
      why: string;
      for: string;
      leftAt: string;
    }>;
    requests: Array<{
      id: string;
      source: { url: string; version: number; specHash: string };
      examples: string[];
      targetDir: string;
    }>;
  };

Deno.test("extend: writes the request's spec and plan in its own folder, and never touches the app's code", async () => {
  await withApp("flat", async (dir, ctx) => {
    const before = await snapshot(dir);
    await run(ctx, {
      outcomeSpec: await requestB((b) => {
        b.request.currentProcess = "Tom Reyes rings each supplier on Fridays.";
        b.openQuestions = [{
          question: "Which suppliers first?",
          askedBy: "Tom Reyes",
          askedAt: "2026-10-08T09:00:00.000Z",
        }];
      }),
    });
    const after = await snapshot(dir);
    for (const [path, text] of Object.entries(before)) {
      if (path.startsWith("spec/")) continue;
      assertEquals(after[path], text, path);
    }
    assertEquals(
      Object.keys(after).filter((p) => !p.startsWith("spec/")).sort(),
      Object.keys(before).filter((p) => !p.startsWith("spec/")).sort(),
    );
    const saved = JSON.parse(after[`${B_DIR}/outcome-spec.v1.json`]);
    assertEquals(saved.request.id, B_ID);
    // The repo may be public one day: names stay, addresses don't.
    assertEquals(after[`${B_DIR}/outcome-spec.v1.json`].includes("@"), false);
    assertEquals(saved.agreement.agreedBy, { name: "Owner", email: "" });
    // #233 (ADR 0030): the request's own words stay on its page, and the
    // asker is named by role.
    assertEquals(
      [saved.request.initialDescription, saved.request.currentProcess],
      ["(on the request's page)", "(on the request's page)"],
    );
    assertEquals(saved.openQuestions, [{
      question: "Which suppliers first?",
      askedBy: "Builder",
      askedAt: "2026-10-08T09:00:00.000Z",
    }]);
    assertEquals(await outcomeSpecHash(saved), saved.agreement.specHash);
    const plan = after[`${B_DIR}/change-plan.v1.md`];
    assertStringIncludes(plan, "Send the reorder list to suppliers");
    assertStringIncludes(plan, "- L1: An order is sent to each supplier");
    assertStringIncludes(plan, `${B_DIR}/acceptance.json`);
  });
});

// #232, Y336 and Y338: an app with no builder profile gets a starter from
// extend, serving its requests, and the plan says to complete it first.
Deno.test("extend: an app with no profile gets a starter, and the plan says to complete it first", async () => {
  await withApp("folders", async (dir, ctx) => {
    await Deno.remove(`${dir}/spec/factory.json`);
    // An app drafted before render wrote profiles: its record lists none, so
    // the listing below is extend's own (review F4, M9).
    const drafted = ctx.store.get(NAME)!;
    drafted.files = (drafted.files as string[]).filter((f) =>
      f !== "spec/factory.json"
    );
    await run(ctx, { outcomeSpec: await requestB() });
    const after = await snapshot(dir);
    const profile = JSON.parse(after["spec/factory.json"]);
    assertEquals(profile.kind, "FactoryProfile");
    assertEquals(profile.methods[0].serves, [A_ID, B_ID]);
    assertEquals(
      profile.methods[0].model,
      `extensions/models/${NAME.replaceAll("-", "_")}.ts`,
    );
    // Readiness requires it from now on, as for an app render wrote one for.
    assertEquals(
      (ctx.store.get(NAME)!.files as string[]).includes("spec/factory.json"),
      true,
    );
    const plan = after[`${B_DIR}/change-plan.v1.md`];
    assertStringIncludes(plan, "## The builder profile");
    assertStringIncludes(
      plan,
      "extend wrote a starter spec/factory.json: complete it before planning",
    );
    assertStringIncludes(
      plan,
      `- newMethods.model (unfinished): ${profile.newMethods.model}`,
    );
    assertStringIncludes(
      plan,
      `- INV1 (unfinished): ${profile.invariants[0].text}`,
    );
  });
});

Deno.test("extend: a profile already there is kept, and the plan quotes where code goes, what to reuse and its invariants", async () => {
  await withApp("folders", async (dir, ctx) => {
    const path = `${dir}/spec/factory.json`;
    const mine = JSON.parse(await Deno.readTextFile(path));
    mine.reuse = [{ path: "extensions/models/", what: "The vault walk" }];
    mine.invariants = [{ id: "NO-WRITE", text: "Never edit the vault" }];
    const text = JSON.stringify(mine, null, 2) + "\n";
    await Deno.writeTextFile(path, text);
    await run(ctx, { outcomeSpec: await requestB() });
    const after = await snapshot(dir);
    assertEquals(after["spec/factory.json"], text);
    const plan = after[`${B_DIR}/change-plan.v1.md`];
    assertStringIncludes(plan, "## The builder profile");
    assertStringIncludes(plan, "From spec/factory.json:");
    assertStringIncludes(
      plan,
      `- New methods' model: ${mine.newMethods.model}`,
    );
    assertStringIncludes(plan, "- Reuse extensions/models/: The vault walk");
    assertStringIncludes(plan, "- NO-WRITE: Never edit the vault");
    assertStringIncludes(plan, `Add request ${B_ID} to the serves`);
    assertEquals(plan.includes("(unfinished)"), false);
  });
});

// Review F4 (M8, M19): a profile that is there but isn't a readable profile,
// a symlink or not JSON, is never replaced, and the plan says to fix it.
Deno.test("extend: a profile that is a symlink, or not JSON, is left alone, and the plan says to fix it", async () => {
  for (const kind of ["symlink", "not JSON"]) {
    await withApp("folders", async (dir, ctx) => {
      const path = `${dir}/spec/factory.json`;
      const good = await Deno.readTextFile(path);
      await Deno.remove(path);
      if (kind === "symlink") {
        await Deno.writeTextFile(`${dir}/elsewhere.json`, good);
        await Deno.symlink(`${dir}/elsewhere.json`, path);
      } else await Deno.writeTextFile(path, "{ not json");
      await run(ctx, { outcomeSpec: await requestB() });
      assertEquals((await Deno.lstat(path)).isSymlink, kind === "symlink");
      if (kind !== "symlink") {
        assertEquals(await Deno.readTextFile(path), "{ not json");
      }
      const plan = await Deno.readTextFile(
        `${dir}/${B_DIR}/change-plan.v1.md`,
      );
      assertStringIncludes(
        plan.replace(/\s+/g, " "),
        "spec/factory.json doesn't parse as a builder profile, so this plan quotes nothing from it",
      );
    });
  }
});

// The change plan is written into the app's repo, which may be public one day,
// so an email in the request's own text is hidden there as in the spec copy.
Deno.test("extend: an email in the request's text is hidden in the change plan and the copy", async () => {
  await withApp("flat", async (dir, ctx) => {
    await run(ctx, {
      outcomeSpec: await requestB((b) => {
        b.specification.acceptanceCriteria = [
          { id: "L1", text: "A copy goes to orders@acme-stores.co.uk" },
        ];
        b.specification.recipe!.examples = [
          { phrase: "email ops@acme.co.uk the orders", answer: "Sent." },
        ];
      }),
    });
    const after = await snapshot(dir);
    for (
      const path of [
        `${B_DIR}/change-plan.v1.md`,
        `${B_DIR}/outcome-spec.v1.json`,
      ]
    ) {
      assertEquals(after[path].includes("acme-stores.co.uk"), false, path);
      assertEquals(after[path].includes("acme.co.uk"), false, path);
      assertStringIncludes(after[path], "(email hidden)", path);
    }
  });
});

Deno.test("extend: moves an old-layout app's first request into its folder, as plain renames", async () => {
  await withApp("flat", async (dir, ctx) => {
    const before = await snapshot(dir);
    await run(ctx, { outcomeSpec: await requestB() });
    const after = await snapshot(dir);
    const moved = `spec/requests/${A_ID}`;
    for (const file of ["outcome-spec.v1.json", "acceptance.json"]) {
      assertEquals(after[`spec/${file}`], undefined, file);
      assertEquals(after[`${moved}/${file}`], before[`spec/${file}`], file);
    }
    assertEquals(
      Object.keys(after).filter((p) => p.startsWith("spec/")).sort(),
      [
        "spec/app-spec.json",
        "spec/factory.json",
        `${moved}/acceptance.json`,
        `${moved}/outcome-spec.v1.json`,
        `${B_DIR}/change-plan.v1.md`,
        `${B_DIR}/outcome-spec.v1.json`,
      ].sort(),
    );
  });
});

Deno.test("extend: an app whose first request already has its folder is left where it is", async () => {
  await withApp("folders", async (dir, ctx) => {
    const before = await snapshot(dir);
    await run(ctx, { outcomeSpec: await requestB() });
    const after = await snapshot(dir);
    const mine = `spec/requests/${A_ID}`;
    assertEquals(
      after[`${mine}/outcome-spec.v1.json`],
      before[`${mine}/outcome-spec.v1.json`],
    );
    assertEquals(requests(ctx).first, A_ID);
  });
});

Deno.test("extend: the app spec lists the request, and keeps the first request's source and everything else", async () => {
  await withApp("flat", async (dir, ctx) => {
    const b = JSON.parse(await requestB());
    await run(ctx, { outcomeSpec: JSON.stringify(b) });
    const app = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    assertEquals(app.requests, [{
      id: B_ID,
      url: b.request.url,
      version: 1,
      specHash: b.agreement.specHash,
    }]);
    const { requests: _r, ...rest } = app;
    assertEquals(rest, JSON.parse(APP_SPEC));
  });
});

Deno.test("extend: records the request as the one being built, and leaves the first request's records as they were", async () => {
  await withApp("flat", async (dir, ctx) => {
    const draft = structuredClone(ctx.store.get(NAME));
    const b = JSON.parse(await requestB());
    await run(ctx, { outcomeSpec: JSON.stringify(b) });
    assertEquals(ctx.store.get(NAME), draft);
    assertEquals([...ctx.store.keys()].sort(), [
      `build-result-${NAME}`,
      NAME,
      `readiness-${NAME}`,
      `requests-${NAME}`,
    ]);
    const recorded = requests(ctx);
    assertEquals(recorded.first, A_ID);
    assertEquals(recorded.building, B_ID);
    assertEquals(recorded.requests.length, 1);
    assertEquals(recorded.requests[0].id, B_ID);
    assertEquals(recorded.requests[0].source, {
      url: b.request.url,
      version: 1,
      specHash: b.agreement.specHash,
    });
    assertEquals(recorded.requests[0].examples, ["send this week's orders"]);
    assertEquals(recorded.requests[0].targetDir, dir);
  });
});

// ADR 0036: an update to this app, which has no factory of its own, is
// built here; the plan says so and the record says it needs one.
Deno.test("extend: an update says the app has no factory of its own, in the plan and the record", async () => {
  await withApp("flat", async (dir, ctx) => {
    const pkg = `@puddleworks/${NAME}`;
    await run(ctx, {
      outcomeSpec: await requestB((b) => {
        b.specification.change = { kind: "update", extension: pkg };
      }),
    });
    const plan = await Deno.readTextFile(`${dir}/${B_DIR}/change-plan.v1.md`);
    assertStringIncludes(plan, "## Which factory builds it");
    assertStringIncludes(plan, `${pkg} has no factory of its own yet`);
    const entry = requests(ctx).requests[0] as Record<string, unknown>;
    assertEquals(entry.route, {
      change: "update",
      extension: pkg,
      factory: null,
      needsOwnFactory: true,
    });
  });
});

// Y1588 a: an update to an extension that has its own factory is handed
// there: extend names the place and builds nothing.
Deno.test("extend: an update to an extension with its own factory names it and writes nothing", async () => {
  await withApp("flat", async (dir, ctx) => {
    const pkg = `@puddleworks/${NAME}`;
    const at = `https://ampcode.com/@puddleworks/${NAME}`;
    const before = await snapshot(dir);
    const spec = await requestB((b) => {
      b.specification.change = { kind: "update", extension: pkg };
    });
    const listed = {
      ...ctx,
      globalArgs: {
        ...ctx.globalArgs,
        ownFactories: [{ extension: pkg, at }],
      },
    };
    await assertRejects(
      () => run(listed as Ctx, { outcomeSpec: spec }),
      Error,
      `${pkg} has its own factory, at ${at}`,
    );
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    // Not listed, the same update is built here, as before.
    await run(ctx, { outcomeSpec: spec });
    assertEquals(ctx.store.has(`requests-${NAME}`), true);
  });
});

Deno.test("extend: an app built from an app spec alone has no first request to move", async () => {
  await withApp("none", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).first, null);
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(
      Object.keys(await snapshot(dir)).filter((p) => p.startsWith("spec/"))
        .sort(),
      [
        "spec/app-spec.json",
        "spec/factory.json",
        `${B_DIR}/change-plan.v1.md`,
        `${B_DIR}/outcome-spec.v1.json`,
      ],
    );
  });
});

Deno.test("extend: refuses the request the app was built for, which is a revision, and writes nothing", async () => {
  for (const layout of ["flat", "folders"] as const) {
    await withApp(layout, async (dir, ctx) => {
      const before = await snapshot(dir);
      const v2 = structuredClone(A);
      v2.specification.version = 2;
      v2.agreement.specHash = await outcomeSpecHash(v2);
      await assertRejects(
        () => run(ctx, { outcomeSpec: JSON.stringify(v2) }),
        Error,
        "puddleworks-factory-revise",
      );
      assertEquals(await snapshot(dir), before);
      assertEquals(ctx.store.has(`requests-${NAME}`), false);
    });
  }
});

Deno.test("extend: the same request again is refused, and a newer version of it is a revision", async () => {
  await withApp("flat", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    const before = await snapshot(dir);
    await assertRejects(
      () => requestB().then((b) => run(ctx, { outcomeSpec: b })),
      Error,
      "already being changed for request",
    );
    await assertRejects(
      () =>
        requestB((b) => {
          b.specification.version = 2;
        }).then((b) => run(ctx, { outcomeSpec: b })),
      Error,
      "puddleworks-factory-revise",
    );
    assertEquals(await snapshot(dir), before);
  });
});

Deno.test("extend: a run stopped before its record can be run again to finish", async () => {
  await withApp("flat", async (dir, ctx) => {
    const write = ctx.writeResource;
    ctx.writeResource = () => Promise.reject(new Error("store went away"));
    await assertRejects(
      () => requestB().then((b) => run(ctx, { outcomeSpec: b })),
      Error,
      "store went away",
    );
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    const written = await snapshot(dir);
    ctx.writeResource = write;
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(requests(ctx).first, A_ID);
    assertEquals(await snapshot(dir), written);
  });
});

Deno.test("extend: names spec/app-spec.json when it is missing, isn't JSON or isn't a spec, and writes nothing", async () => {
  const cases: Array<[string | null, string]> = [
    [null, "spec/app-spec.json: it does not exist"],
    ["{ not json", "spec/app-spec.json is not valid JSON"],
    ["null", "spec/app-spec.json is not a JSON object"],
    [JSON.stringify({ name: NAME }), "is not a valid app spec"],
  ];
  for (const [text, says] of cases) {
    await withApp("flat", async (dir, ctx) => {
      if (text === null) await Deno.remove(`${dir}/spec/app-spec.json`);
      else await Deno.writeTextFile(`${dir}/spec/app-spec.json`, text);
      const before = await snapshot(dir);
      await assertRejects(
        () => requestB().then((b) => run(ctx, { outcomeSpec: b })),
        Error,
        says,
      );
      assertEquals(await snapshot(dir), before);
      assertEquals(ctx.store.has(`requests-${NAME}`), false);
    });
  }
});

Deno.test("extend: refuses a spec/ that is a symlink, and writes nothing through it", async () => {
  await withApp("flat", async (dir, ctx) => {
    const outside = await Deno.realPath(
      await Deno.makeTempDir({ prefix: "outside-" }),
    );
    try {
      for (const e of Deno.readDirSync(`${dir}/spec`)) {
        await Deno.copyFile(`${dir}/spec/${e.name}`, `${outside}/${e.name}`);
      }
      await Deno.remove(`${dir}/spec`, { recursive: true });
      await Deno.symlink(outside, `${dir}/spec`);
      const before = [...Deno.readDirSync(outside)].map((e) => e.name).sort();
      await assertRejects(
        () => requestB().then((b) => run(ctx, { outcomeSpec: b })),
        Error,
        "spec in the checkout is a symlink",
      );
      assertEquals(
        [...Deno.readDirSync(outside)].map((e) => e.name).sort(),
        before,
      );
      assertEquals(ctx.store.has(`requests-${NAME}`), false);
    } finally {
      await Deno.remove(outside, { recursive: true });
    }
  });
});

Deno.test("extend: refuses an app with no draft on this model", async () => {
  const ctx = makeContext();
  await assertRejects(
    () => requestB().then((b) => run(ctx, { outcomeSpec: b })),
    Error,
    `No draft of "${NAME}" has been rendered`,
  );
});

// A move that stopped part way: v1 is in the first request's folder and v2 is
// still in spec/, where nothing reads it.
Deno.test("extend: finishes an old-layout move that stopped part way, so the first request is read at its newest version", async () => {
  await withApp("folders", async (dir, ctx) => {
    const mine = `spec/requests/${A_ID}`;
    const a2 = structuredClone(A);
    a2.specification.version = 2;
    a2.agreement.specHash = await outcomeSpecHash(a2);
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v2.json`,
      JSON.stringify(a2),
    );
    await Deno.writeTextFile(`${dir}/spec/change-plan.v2.md`, "the v2 plan");
    await run(ctx, { outcomeSpec: await requestB() });
    const after = await snapshot(dir);
    assertEquals(
      Object.keys(after).filter((p) => p.startsWith("spec/")).sort(),
      [
        "spec/app-spec.json",
        "spec/factory.json",
        `${mine}/acceptance.json`,
        `${mine}/change-plan.v2.md`,
        `${mine}/outcome-spec.v1.json`,
        `${mine}/outcome-spec.v2.json`,
        `${B_DIR}/change-plan.v1.md`,
        `${B_DIR}/outcome-spec.v1.json`,
      ].sort(),
    );
    assertEquals(requests(ctx).first, A_ID);
  });
});

Deno.test("extend: a file left in spec/ that is another request's is refused, and nothing is written", async () => {
  await withApp("folders", async (dir, ctx) => {
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      await requestB(),
    );
    const before = await snapshot(dir);
    await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      `spec/outcome-spec.v1.json is for request ${B_ID}`,
    );
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
  });
});

// One request is built at a time: round, readiness and result take the app's
// name and file what they find under the request being built. A build under
// review that extend turned away from would be filed under the new request.
Deno.test("extend: refuses while the build in hand has review rounds and is not published", async () => {
  await withApp("folders", async (dir, ctx) => {
    const rounds = roundRecord(NAME, `@puddleworks/${NAME}`, "2026.11.10.1");
    ctx.store.set(`review-rounds-${NAME}`, rounds);
    const before = await snapshot(dir);
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      "has 1 review round and is not published yet",
    );
    assertStringIncludes(refused.message, `request ${A_ID}`);
    assertStringIncludes(refused.message, "publishedVersion");
    assertStringIncludes(refused.message, "leave=true");
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    // Published, the build is over, and the next request may start.
    ctx.store.set(`review-rounds-${NAME}`, {
      ...rounds,
      published: "2026.11.10.1",
    });
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).building, B_ID);

    // The same holds for a later request's build.
    const c = await requestB((s) => {
      s.request.id = "c-1";
      s.request.url = "https://capture.example.com/requests/c";
    });
    ctx.store.set(`review-rounds-${NAME}.${B_ID}`, {
      ...roundRecord(NAME, `@puddleworks/${NAME}`, "2026.12.04.1"),
      request: B_ID,
    });
    const again = await assertRejects(
      () => run(ctx, { outcomeSpec: c }),
      Error,
      "has 1 review round and is not published yet",
    );
    assertStringIncludes(again.message, `request ${B_ID}`);
    assertEquals(requests(ctx).building, B_ID);
    // result records the publish on the rounds and on the request's entry.
    await publish(ctx, "2026.12.04.1");
    assertEquals(
      ctx.store.get(`review-rounds-${NAME}.${B_ID}`)!.published,
      "2026.12.04.1",
    );
    await run(ctx, { outcomeSpec: c });
    assertEquals(requests(ctx).building, "c-1");
    assertEquals(requests(ctx).left, undefined);
  });
});

// The records say when the build in hand is open, with or without a review
// round: nothing published is recorded for it, or it was drafted or revised
// since. extend would take it over, so it refuses, and says the two ways out.
Deno.test("extend: refuses an app whose build is not recorded as published, review round or none", async () => {
  await withApp("folders", async (dir, ctx) => {
    const before = await snapshot(dir);
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      "no published build result is recorded for it",
    );
    assertStringIncludes(refused.message, `build for request ${A_ID}`);
    // The two ways out: record the publish, or leave the build.
    assertStringIncludes(refused.message, "publishedVersion");
    assertStringIncludes(refused.message, "leave=true");
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    // A first result, written when the draft was pushed, publishes nothing.
    await model.methods.result.execute(
      model.methods.result.arguments.parse({ name: NAME, buildRef: "draft/x" }),
      ctx,
    );
    await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      "no published build result is recorded for it",
    );
    await publish(ctx);
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(requests(ctx).left, undefined);
  }, false);
});

Deno.test("extend: refuses when the app was revised after its last published result", async () => {
  await withApp("folders", async (dir, ctx) => {
    const v2 = structuredClone(A);
    v2.specification.version = 2;
    v2.specification.acceptanceCriteria.push({ id: "AC9", text: "New" });
    v2.agreement.specHash = await outcomeSpecHash(v2);
    // A revision is recorded after the publish, to the millisecond or later.
    await new Promise((done) => setTimeout(done, 5));
    await model.methods.revise.execute(
      model.methods.revise.arguments.parse({
        name: NAME,
        outcomeSpec: JSON.stringify(v2),
      }),
      ctx,
    );
    const before = await snapshot(dir);
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      "was drafted or revised",
    );
    assertStringIncludes(refused.message, "after its last published build");
    assertStringIncludes(refused.message, "leave=true");
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    // Version 2 published, the next request may start.
    await publish(ctx, "2026.12.01.1");
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).building, B_ID);
  });
});

Deno.test("extend: refuses while a later request in hand has not been published", async () => {
  await withApp("folders", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    const c = await requestB((s) => {
      s.request.id = "c-1";
      s.request.url = "https://capture.example.com/requests/c";
    });
    const before = await snapshot(dir);
    const refused = await assertRejects(
      () => run(ctx, { outcomeSpec: c }),
      Error,
      "has not been published at version 1 of its spec",
    );
    assertStringIncludes(refused.message, `build for request ${B_ID}`);
    assertStringIncludes(refused.message, "leave=true");
    assertEquals(await snapshot(dir), before);
    assertEquals(requests(ctx).building, B_ID);
    // Starting the request in hand again, in a new checkout, leaves nothing.
    await Deno.remove(`${dir}/${B_DIR}`, { recursive: true });
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(requests(ctx).left, undefined);
  });
});

// A build that will not be published is left with the builder's explicit
// yes, never by implication, and the record keeps what was left.
Deno.test("extend: leave=true leaves the open build in hand, and records what was left", async () => {
  await withApp("folders", async (dir, ctx) => {
    ctx.store.set(
      `review-rounds-${NAME}`,
      roundRecord(NAME, `@puddleworks/${NAME}`, "2026.11.10.1"),
    );
    await run(ctx, { outcomeSpec: await requestB(), leave: true });
    assertEquals(requests(ctx).building, B_ID);
    const left = requests(ctx).left!;
    assertEquals(left.length, 1);
    assertEquals(
      [left[0].request, left[0].version, left[0].rounds, left[0].for],
      [null, 1, 1, B_ID],
    );
    assertStringIncludes(left[0].why, "no published build result");
    assertEquals(Number.isNaN(Date.parse(left[0].leftAt)), false);

    // And a later request's build, which stays listed and unpublished. The
    // next request can't be built in the checkout that holds it, so extend
    // says so before it leaves anything or writes anything.
    const c = await requestB((s) => {
      s.request.id = "c-1";
      s.request.url = "https://capture.example.com/requests/c";
    });
    const before = await snapshot(dir);
    const here = await assertRejects(
      () => run(ctx, { outcomeSpec: c, leave: true }),
      Error,
      `holds request ${B_ID}`,
    );
    assertStringIncludes(here.message, "can't be built in this checkout");
    assertStringIncludes(here.message, "a branch from main");
    // puddleworks-factory#180: when that request's work is on main because
    // it was published, the way out is to record its publish.
    assertStringIncludes(here.message, "already on main");
    assertStringIncludes(
      here.message,
      "@puddleworks/puddleworks-factory-result with publishedVersion",
    );
    assertEquals(await snapshot(dir), before);
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(requests(ctx).left!.length, 1);
    // On a branch without it, the request can start.
    await Deno.remove(`${dir}/${B_DIR}`, { recursive: true });
    await run(ctx, { outcomeSpec: c, leave: true });
    assertEquals(requests(ctx).building, "c-1");
    assertEquals(
      requests(ctx).left!.map((l) => [l.request, l.rounds, l.for]),
      [[null, 1, B_ID], [B_ID, 0, "c-1"]],
    );
    assertStringIncludes(requests(ctx).left![1].why, "has not been published");
    assertEquals(
      requests(ctx).requests.map((r) => [
        r.id,
        (r as { published?: string }).published,
      ]),
      [[B_ID, undefined], ["c-1", undefined]],
    );
  }, false);
});

Deno.test("extend: leave=true with nothing open leaves nothing", async () => {
  await withApp("folders", async (_dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB(), leave: true });
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(requests(ctx).left, undefined);
  });
});

// The reviewer's dead end: an app built from an app spec alone, a later
// request under review whose branch is gone, and a third request waiting.
// revise can't turn back, since there is no first request to turn to.
Deno.test("extend: a build with no way back is left, with no first request and its branch gone", async () => {
  await withApp("none", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    ctx.store.set(`review-rounds-${NAME}.${B_ID}`, {
      ...roundRecord(NAME, `@puddleworks/${NAME}`, "2026.12.04.1"),
      request: B_ID,
    });
    await Deno.remove(`${dir}/${B_DIR}`, { recursive: true });
    const c = await requestB((s) => {
      s.request.id = "c-1";
      s.request.url = "https://capture.example.com/requests/c";
    });
    await assertRejects(
      () => run(ctx, { outcomeSpec: c }),
      Error,
      "has 1 review round and is not published yet",
    );
    await run(ctx, { outcomeSpec: c, leave: true });
    assertEquals(requests(ctx).first, null);
    assertEquals(requests(ctx).building, "c-1");
    assertEquals(
      requests(ctx).left!.map((l) => [l.request, l.version, l.rounds]),
      [[B_ID, 1, 1]],
    );
  });
});

Deno.test("extend: a second later request is listed after the first, which stays recorded", async () => {
  await withApp("flat", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    await publish(ctx, "2026.12.04.1");
    const c = await requestB((s) => {
      s.request.id = "req c/1";
      s.request.url = "https://capture.example.com/requests/c";
    });
    await run(ctx, { outcomeSpec: c });
    const recorded = requests(ctx);
    assertEquals(recorded.building, "req c/1");
    assertEquals(recorded.requests.map((r) => r.id), [B_ID, "req c/1"]);
    const app = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    assertEquals(
      app.requests.map((r: { id: string }) => r.id),
      [B_ID, "req c/1"],
    );
    // An id that isn't a plain name still gets one folder of its own.
    assertEquals(
      JSON.parse(
        await Deno.readTextFile(
          `${dir}/spec/requests/req~20c~2f1/outcome-spec.v1.json`,
        ),
      ).request.id,
      "req c/1",
    );
  });
});

// The folder is named from the id as given, and the records hold it as the
// redactor leaves it. An id the redactor changes would give a folder no
// record names, and two such ids one record.
Deno.test("extend: refuses a request id the Factory's records would not keep as it is, and writes nothing", async () => {
  await withApp("folders", async (dir, ctx) => {
    const before = await snapshot(dir);
    const store = [...ctx.store.keys()].sort();
    for (
      const [id, shown, hidden] of [
        [
          "https://tracker.example.com/r/7#v2",
          "https://tracker.example.com/r/7",
          "#v2",
        ],
        ["token=ab12cd34ef", "token=(hidden)", "ab12cd34ef"],
      ]
    ) {
      const refused = await assertRejects(
        async () =>
          run(ctx, {
            outcomeSpec: await requestB((s) => {
              s.request.id = id;
            }),
          }),
        Error,
        "request.id",
      );
      assertStringIncludes(refused.message, shown);
      assertEquals(refused.message.includes(hidden), false, refused.message);
      assertStringIncludes(refused.message, "exported again under an id");
      assertEquals(await snapshot(dir), before);
      assertEquals([...ctx.store.keys()].sort(), store);
    }
  });
});

Deno.test("extend: refuses an app whose first request's id the records would not keep", async () => {
  await withApp("flat", async (dir, ctx) => {
    const a = structuredClone(A);
    a.request.id = "https://tracker.example.com/r/7#v2";
    a.agreement.specHash = await outcomeSpecHash(a);
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify(a),
    );
    const before = await snapshot(dir);
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      "request.id",
    );
    assertStringIncludes(refused.message, "spec/outcome-spec.v1.json");
    // The id of a request already built can't be changed, so the advice is
    // what can still be done.
    assertStringIncludes(refused.message, "can still be revised");
    assertStringIncludes(refused.message, "as an app of its own");
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
  });
});

// The skill has the builder make the first request's folder by hand. One
// named by the plain id, where the id needs writing another way, is not the
// folder extend and revise write to.
Deno.test("extend: refuses a first request in a folder not named as its id is written, and says what to rename", async () => {
  await withApp("none", async (dir, ctx) => {
    const a = structuredClone(A);
    a.request.id = "REQ-7";
    a.agreement.specHash = await outcomeSpecHash(a);
    await Deno.mkdir(`${dir}/spec/requests/REQ-7`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/requests/REQ-7/outcome-spec.v1.json`,
      JSON.stringify(a),
    );
    const before = await snapshot(dir);
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      "git mv spec/requests/REQ-7 spec/requests/~52~45~51-7",
    );
    assertStringIncludes(refused.message, "request REQ-7");
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    // Renamed, it is the first request's folder.
    await Deno.rename(
      `${dir}/spec/requests/REQ-7`,
      `${dir}/spec/requests/~52~45~51-7`,
    );
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).first, "REQ-7");
  });
});

// A request published at this version, started again in a checkout that
// does not hold its folder, is still published.
Deno.test("extend: a published request started again where its folder is missing stays published", async () => {
  await withApp("folders", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    await publish(ctx, "2026.12.04.1");
    const published = () =>
      (requests(ctx).requests[0] as { published?: string }).published;
    assertEquals(published(), "2026.12.04.1");
    await Deno.remove(`${dir}/${B_DIR}`, { recursive: true });
    await run(ctx, { outcomeSpec: await requestB() });
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(published(), "2026.12.04.1");
    assertEquals(requests(ctx).requests.length, 1);
  });
});

// A request's version on record changes only by a revision. extend with the
// version an older checkout holds would set the record back to it.
Deno.test("extend: refuses a request the records hold at another version, and points to revise", async () => {
  await withApp("folders", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    await publish(ctx, "2026.12.04.1");
    const b2 = await requestB((s) => {
      s.specification.version = 2;
      s.specification.acceptanceCriteria.push({ id: "AC9", text: "New" });
    });
    await model.methods.revise.execute(
      model.methods.revise.arguments.parse({ name: NAME, outcomeSpec: b2 }),
      ctx,
    );
    const record = structuredClone(requests(ctx));
    assertEquals(record.requests[0].source.version, 2);
    // A checkout that holds version 1 only, as the published branch does.
    await Deno.remove(`${dir}/${B_DIR}/outcome-spec.v2.json`);
    await Deno.remove(`${dir}/${B_DIR}/change-plan.v2.md`);
    for (const held of [true, false]) {
      if (!held) await Deno.remove(`${dir}/${B_DIR}`, { recursive: true });
      const before = await snapshot(dir);
      const refused = await assertRejects(
        async () => run(ctx, { outcomeSpec: await requestB() }),
        Error,
        `already has version 2 of request ${B_ID}'s spec, on record`,
      );
      assertStringIncludes(refused.message, "this is version 1");
      assertStringIncludes(refused.message, "puddleworks-factory-revise");
      assertEquals(await snapshot(dir), before);
      assertEquals(requests(ctx), record);
    }
  });
});

// The app definition (ADR 0004) is the app's, one file at the root of its
// repo. A later request's build result names the one in the checkout that
// request was built in, wherever the first draft was written.
Deno.test("extend: a later request's build result names the app definition in its own checkout", async () => {
  await withApp("folders", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    // The first draft's worktree is long gone.
    ctx.store.set(NAME, { ...ctx.store.get(NAME)!, targetDir: `${dir}-gone` });
    const out = `${dir}/out/${NAME}.build-result.json`;
    await Deno.mkdir(`${dir}/out`);
    await model.methods.result.execute(
      model.methods.result.arguments.parse({
        name: NAME,
        buildRef: "c5aaad329c9ceb4edc0504a98ff5d6e5528ac8fd",
        out,
      }),
      ctx,
    );
    const file = `${NAME}.app-definition.json`;
    assertEquals(
      ctx.store.get(`build-result-${NAME}.${B_ID}`)!.appDefinition,
      file,
    );
    assertEquals(
      await Deno.readTextFile(`${dir}/out/${file}`),
      await Deno.readTextFile(`${dir}/${file}`),
    );
  });
});

// Carrying out a publication decision is part of one build, so a later
// request's is a record of its own, and swamp runs in that request's checkout.
Deno.test("extend: a later request's publication is its own record, run from its own checkout", async () => {
  await withApp("folders", async (dir, ctx) => {
    const calls: Array<[string[], string | undefined]> = [];
    const swamp = {
      ...ctx,
      runSwamp: (args: string[], cwd?: string) => {
        calls.push([args, cwd]);
        return Promise.resolve({
          code: 0,
          stdout: JSON.stringify({ before: "private", after: "private" }),
          stderr: "",
        });
      },
    };
    using _fetch = stub(
      io,
      "fetch",
      () => Promise.resolve(new Response("{}", { status: 404 })),
    );
    const publication = () =>
      model.methods.publication.execute(
        model.methods.publication.arguments.parse({
          name: NAME,
          decision: "private",
        }),
        swamp,
      );
    await publication();
    const first = structuredClone(ctx.store.get(`publication-${NAME}`)!);
    assertEquals("request" in first, false);
    assertEquals(calls.at(-1)![1], dir);

    await run(ctx, { outcomeSpec: await requestB() });
    ctx.store.set(NAME, { ...ctx.store.get(NAME)!, targetDir: `${dir}-gone` });
    await publication();
    const later = ctx.store.get(`publication-${NAME}.${B_ID}`)!;
    assertEquals(later.request, B_ID);
    assertEquals(later.decision, "private");
    assertEquals(later.problems, []);
    assertEquals(calls.at(-1)![1], dir);
    // The first request's publication is as it was.
    assertEquals(ctx.store.get(`publication-${NAME}`), first);
    // The later request's build result is checked against its own record,
    // not the first request's.
    await builtAs(checkoutInHand(ctx.store, NAME), "2026.12.04.2");
    readyInHand(ctx.store, NAME, "2026.12.04.2");
    const result = (publishedVisibility: string) =>
      model.methods.result.execute(
        model.methods.result.arguments.parse({
          name: NAME,
          buildRef: "c5aaad329c9ceb4edc0504a98ff5d6e5528ac8fd",
          publishedVersion: "2026.12.04.2",
          publishedVisibility,
        }),
        tied(ctx),
      );
    ctx.store.set(`publication-${NAME}`, { ...first, after: "public" });
    const refused = await assertRejects(
      () => result("public"),
      Error,
      "publishedVisibility is public",
    );
    assertStringIncludes(refused.message, `publication-${NAME}.${B_ID}`);
    await result("private");
  });
});

// A folder's name is 120 characters at most, and a character other than a
// lower-case letter, digit, hyphen or underscore counts three for each byte.
// The refusal names the id that is too long and where it was found.
Deno.test("extend: a request id too long for a folder is refused by name, the built request's too", async () => {
  await withApp("flat", async (dir, ctx) => {
    const long = "ORDERS/2026/" + "A".repeat(50);
    const before = await snapshot(dir);
    // The new request's own id.
    const mine = await assertRejects(
      async () =>
        run(ctx, {
          outcomeSpec: await requestB((s) => {
            s.request.id = long;
          }),
        }),
      Error,
      "The outcome spec's request.id",
    );
    assertStringIncludes(mine.message, "178 characters as a name, 120 at most");
    assertStringIncludes(mine.message, "exported again under an id");
    assertEquals(await snapshot(dir), before);

    // The id of the request the app was built for, in the checkout.
    const a = structuredClone(A);
    a.request.id = long;
    a.agreement.specHash = await outcomeSpecHash(a);
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify(a),
    );
    const held = await snapshot(dir);
    const built = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB() }),
      Error,
      "spec/outcome-spec.v1.json's request.id",
    );
    assertStringIncludes(built.message, `${NAME} was built for`);
    assertStringIncludes(
      built.message,
      "178 characters as a name, 120 at most",
    );
    assertStringIncludes(built.message, "can still be revised");
    assertStringIncludes(built.message, "as an app of its own");
    assertEquals(
      built.message.includes("The outcome spec's request.id"),
      false,
    );
    assertEquals(await snapshot(dir), held);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
  });
});

// Two specifications agreed under one id and version can't both be the
// request. The record holds one; extend doesn't replace it with the other,
// with or without the request's folder in the checkout.
Deno.test("extend: refuses another spec at the version the records hold, where the folder is missing too", async () => {
  await withApp("folders", async (dir, ctx) => {
    await run(ctx, { outcomeSpec: await requestB() });
    await publish(ctx, "2026.12.04.1");
    const record = structuredClone(requests(ctx));
    const other = await requestB((s) => {
      s.specification.acceptanceCriteria.push({ id: "AC9", text: "Other" });
    });
    await Deno.remove(`${dir}/${B_DIR}`, { recursive: true });
    const before = await snapshot(dir);
    const refused = await assertRejects(
      () => run(ctx, { outcomeSpec: other }),
      Error,
      `already has version 1 of request ${B_ID}'s spec, on record`,
    );
    assertStringIncludes(refused.message, "another spec at that version");
    assertEquals(await snapshot(dir), before);
    assertEquals(requests(ctx), record);
    assertEquals(
      (requests(ctx).requests[0] as { published?: string }).published,
      "2026.12.04.1",
    );
  });
});

// puddleworks-factory#180: a requests record that doesn't parse is not "no
// later request": that would file the next request's records as the first's.
Deno.test("extend: a requests record that can't be read is refused, not taken as none", async () => {
  await withApp("flat", async (dir, ctx) => {
    ctx.store.set(`requests-${NAME}`, { building: 7 });
    const before = await snapshot(dir);
    const b = await requestB();
    await assertRejects(
      () => run(ctx, { outcomeSpec: b }),
      Error,
      `requests-${NAME} can't be read`,
    );
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.get(`requests-${NAME}`), { building: 7 });
  });
});

// puddleworks-factory#168 (Y212): something the request needs that is on the
// app's out-of-scope list is agreed with the user first, so extend stops.
Deno.test("extend: refuses a request that needs what the app rules out, names it, and writes nothing", async () => {
  await withApp("flat", async (dir, ctx) => {
    const before = await snapshot(dir);
    const kept = structuredClone([...ctx.store]);
    await assertRejects(
      async () => {
        await run(ctx, {
          outcomeSpec: await requestB(),
          needsOutOfScope: ["Placing orders", "Emailing suppliers"],
        });
      },
      Error,
      '"Placing orders", "Emailing suppliers"',
    );
    assertEquals(await snapshot(dir), before);
    assertEquals([...ctx.store], kept);
    // An empty list is no stop.
    await run(ctx, { outcomeSpec: await requestB(), needsOutOfScope: [] });
    assertEquals(requests(ctx).building, B_ID);
  });
});

/** Record step 2's assessment of request B under `as`. */
async function assessB(
  ctx: Ctx,
  as: string,
  extension = `@puddleworks/${NAME}`,
  failed: string[] = ["inputs", "output"],
  ourCollectives: string[] = [],
) {
  const dir = await Deno.makeTempDir({ prefix: "factory-extend-assess-" });
  try {
    const checks = Object.fromEntries(
      ["wholeJob", "readOnly", "inputs", "settings", "output"].map((
        c,
      ) => [c, !failed.includes(c)]),
    );
    await Deno.writeTextFile(
      `${dir}/candidates.json`,
      JSON.stringify([{
        extension,
        type: extension,
        method: "list",
        checks,
        home: true,
      }]),
    );
    await Deno.writeTextFile(
      `${dir}/matches.json`,
      JSON.stringify([{ phrase: "send this week's orders", recipe: null }]),
    );
    await model.methods.assess.execute(
      model.methods.assess.arguments.parse({
        outcomeSpec: await requestB(),
        candidates: `${dir}/candidates.json`,
        matches: `${dir}/matches.json`,
        delivery: "packaged_script",
        name: as,
      }),
      { ...ctx, globalArgs: { ...ctx.globalArgs, ourCollectives } },
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

// puddleworks-factory#168: the change plan says where the change goes, from
// step 2's assessment when the builder names it.
Deno.test("extend: with step 2's assessment, the plan names the closest method and the checks to fix", async () => {
  await withApp("flat", async (dir, ctx) => {
    await assessB(ctx, "send-orders");
    await run(ctx, {
      outcomeSpec: await requestB(),
      assessment: "send-orders",
    });
    const plan = await Deno.readTextFile(`${dir}/${B_DIR}/change-plan.v1.md`);
    assertStringIncludes(plan, "## Where the change goes");
    assertStringIncludes(plan, `Closest method: @puddleworks/${NAME} list`);
    assertStringIncludes(plan, "- inputs: ");
    assertStringIncludes(plan, "- output: ");
    assertEquals(plan.includes("- wholeJob: "), false, plan);
    assertStringIncludes(plan, "A new input on list");
    assertStringIncludes(plan, "A broader output from list");
    assertStringIncludes(plan, "## Compatibility");
    assertStringIncludes(plan, "## Invariants");
  });
});

Deno.test("extend: an assessment that isn't there, or isn't to extend this app, is refused, and nothing is written", async () => {
  await withApp("flat", async (dir, ctx) => {
    const before = await snapshot(dir);
    await assertRejects(
      async () => {
        await run(ctx, {
          outcomeSpec: await requestB(),
          assessment: "missing",
        });
      },
      Error,
      "assessment-missing",
    );
    await assessB(ctx, "other", "@puddleworks/other-app");
    await assertRejects(
      async () => {
        await run(ctx, { outcomeSpec: await requestB(), assessment: "other" });
      },
      Error,
      "@puddleworks/other-app",
    );
    // Review rev-pf-bc8cbc2 X1: the same name in another of our collectives
    // is another extension.
    await assessB(ctx, "twin", `@mesgme/${NAME}`, ["output"], ["@mesgme"]);
    assertEquals(
      (ctx.store.get("assessment-twin") as { verdict: string }).verdict,
      "extend-our-extension",
    );
    await assertRejects(
      async () => {
        await run(ctx, { outcomeSpec: await requestB(), assessment: "twin" });
      },
      Error,
      `@mesgme/${NAME}`,
    );
    // T4: an exact fit in this app is a recipe to write, not a change.
    await assessB(ctx, "fits", `@puddleworks/${NAME}`, []);
    assertEquals(
      (ctx.store.get("assessment-fits") as { verdict: string }).verdict,
      "recipe-in-our-extension",
    );
    await assertRejects(
      async () => {
        await run(ctx, { outcomeSpec: await requestB(), assessment: "fits" });
      },
      Error,
      "recipe-in-our-extension",
    );
    assertEquals(await snapshot(dir), before);
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
  });
});

Deno.test("extend: with no assessment named, the plan says to name the closest method by hand", async () => {
  await withApp("flat", async (dir, ctx) => {
    // Blank, as the workflow passes it, is none.
    await run(ctx, { outcomeSpec: await requestB(), assessment: "" });
    const plan = await Deno.readTextFile(`${dir}/${B_DIR}/change-plan.v1.md`);
    assertStringIncludes(plan, "No assessment was named");
    assertEquals(plan.includes("Closest method:"), false);
  });
});

// puddleworks-factory#231: an app of ours this model never drafted, such as
// one built before Factory or from another swamp repo, is adopted on the
// user's yes, from the checkout's manifest and app spec.
Deno.test("extend: an app with no draft record here is adopted only on adopt=true, and its record says where each field came from", async () => {
  await withApp("folders", async (dir) => {
    const ctx = makeContext(); // another swamp repo: nothing recorded
    const before = await snapshot(dir);
    const b = await requestB();
    const refused = await assertRejects(
      () => run(ctx, { outcomeSpec: b, targetDir: dir }),
      Error,
      "adopt=true",
    );
    assertStringIncludes(refused.message, "No draft of");
    await assertRejects(
      () => run(ctx, { outcomeSpec: b, adopt: true }),
      Error,
      "targetDir",
    );
    assertEquals(ctx.store.size, 0);
    assertEquals(await snapshot(dir), before);

    await run(ctx, { outcomeSpec: b, adopt: true, targetDir: dir });
    const draft = ctx.store.get(NAME)! as Record<string, unknown> & {
      adopted: { adoptedAt: string; version: string; from: object };
    };
    const manifest = before["manifest.yaml"];
    const version = manifest.match(/^version: "(.+)"$/m)![1];
    assertEquals(draft.name, NAME);
    assertEquals(draft.targetDir, dir);
    assertEquals(draft.repository, REPO);
    assertEquals(draft.modelType, `@puddleworks/${NAME}`);
    assertEquals(
      draft.entryPointRef,
      `@puddleworks/${JSON.parse(APP_SPEC).delivery.entryPointRef}`,
    );
    assertEquals(draft.files, []);
    assertEquals("renderedAt" in draft, false);
    assertEquals(draft.adopted.version, version);
    assertEquals(draft.adopted.from, {
      name: "manifest.yaml",
      targetDir: "targetDir",
      version: "manifest.yaml",
      repository: "manifest.yaml",
      visibility: "manifest.yaml",
      modelType: "typeScope and name",
      entryPointRef: "spec/app-spec.json",
    });
    assertEquals(requests(ctx).first, A_ID);
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(
      Object.keys(await snapshot(dir)).filter((p) => p.startsWith(B_DIR))
        .sort(),
      [`${B_DIR}/change-plan.v1.md`, `${B_DIR}/outcome-spec.v1.json`],
    );
  }, false);
});

// Y1588 review F1: a listed update is handed off before adoption, which
// would write a starter app spec into a checkout without one.
Deno.test("extend: adopting for an update another factory builds writes no starter", async () => {
  await withApp("folders", async (dir) => {
    const ctx = makeContext(); // another swamp repo: nothing recorded
    await Deno.remove(`${dir}/spec/app-spec.json`);
    const before = await snapshot(dir);
    const pkg = `@puddleworks/${NAME}`;
    const at = `https://ampcode.com/@puddleworks/${NAME}`;
    const b = await requestB((s) => {
      s.specification.change = { kind: "update", extension: pkg };
    });
    await assertRejects(
      () =>
        run({
          ...ctx,
          globalArgs: {
            ...ctx.globalArgs,
            ownFactories: [{ extension: pkg, at }],
          },
        } as Ctx, { outcomeSpec: b, adopt: true, targetDir: dir }),
      Error,
      `${pkg} has its own factory, at ${at}`,
    );
    assertEquals(ctx.store.size, 0);
    assertEquals(await snapshot(dir), before);
  }, false);
});

Deno.test("extend: adoption refuses a checkout whose manifest or app spec is another app's, and writes nothing", async () => {
  await withApp("folders", async (dir) => {
    const ctx = makeContext();
    const b = await requestB();
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      manifest.replace(/^name: .*$/m, 'name: "@puddleworks/another-app"'),
    );
    const before = await snapshot(dir);
    const e = await assertRejects(
      () => run(ctx, { outcomeSpec: b, adopt: true, targetDir: dir }),
      Error,
      "@puddleworks/another-app",
    );
    assertStringIncludes(e.message, "manifest.yaml");
    assertEquals(ctx.store.size, 0);
    assertEquals(await snapshot(dir), before);
  });
});

// #236 review F1: adoption reads the manifest before it checks the
// checkout, so it refuses a folder there in the same plain words.
Deno.test("extend: adoption refuses a folder at manifest.yaml plainly, and writes nothing", async () => {
  await withApp("folders", async (dir) => {
    const ctx = makeContext();
    const b = await requestB();
    await Deno.remove(`${dir}/manifest.yaml`);
    await Deno.mkdir(`${dir}/manifest.yaml`);
    await Deno.writeTextFile(`${dir}/manifest.yaml/kept.txt`, "kept\n");
    const before = await snapshot(dir);
    const e = await assertRejects(
      () => run(ctx, { outcomeSpec: b, adopt: true, targetDir: dir }),
      Error,
    );
    assertEquals(
      e.message,
      "manifest.yaml is a folder in the checkout, where the app's manifest " +
        "goes. Move it out of the way, then run this again. Nothing was " +
        "written.",
    );
    assertEquals(e.message.includes(dir), false);
    assertEquals(ctx.store.size, 0);
    assertEquals(await snapshot(dir), before);
  });
});

// #238: a named pipe there is refused before adoption reads it, so extend
// doesn't wait for ever.
Deno.test("extend: adoption refuses a named pipe at manifest.yaml plainly, without waiting on it", async () => {
  await withApp("folders", async (dir) => {
    const ctx = makeContext();
    const b = await requestB();
    await Deno.remove(`${dir}/manifest.yaml`);
    await makeFifo(`${dir}/manifest.yaml`);
    const e = await settlesWithin(
      assertRejects(
        () => run(ctx, { outcomeSpec: b, adopt: true, targetDir: dir }),
        Error,
      ),
      `${dir}/manifest.yaml`,
    );
    assertStringIncludes(
      e.message,
      "manifest.yaml in the checkout isn't a regular file",
    );
    assertEquals(e.message.includes(dir), false);
    assertEquals(ctx.store.size, 0);
  });
});

Deno.test("extend: adopting an app with no app spec writes a starter and stops until it is agreed", async () => {
  await withApp("none", async (dir) => {
    const ctx = makeContext();
    await Deno.remove(`${dir}/spec/app-spec.json`);
    const b = await requestB();
    const adopt = () =>
      run(ctx, { outcomeSpec: b, adopt: true, targetDir: dir });
    const e = await assertRejects(adopt, Error, "starter");
    assertStringIncludes(e.message, "spec/app-spec.json");
    assertStringIncludes(e.message, "Nothing was recorded");
    const starter = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    assertEquals(starter.name, NAME);
    assertEquals(typeof starter.starter, "string");
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    const description = manifest.match(/^description: "(.+)"$/m)![1];
    assertEquals(starter.specification.purpose, description);
    // Not agreed yet: nothing recorded, nothing of the request written.
    assertEquals(ctx.store.size, 0);
    assertEquals(
      Object.keys(await snapshot(dir)).filter((p) => p.startsWith(B_DIR)),
      [],
    );
    // Run again as it is: still the starter, still refused.
    await assertRejects(adopt, Error, "starter");
    assertEquals(ctx.store.size, 0);
    // Completed but the starter line kept: still refused.
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify({ ...JSON.parse(APP_SPEC), starter: starter.starter }),
    );
    await assertRejects(adopt, Error, "starter");
    // Agreed: completed, and the starter line removed.
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, APP_SPEC);
    await adopt();
    assertEquals(requests(ctx).building, B_ID);
    assertEquals(
      (ctx.store.get(NAME) as { adopted?: unknown }).adopted !== undefined,
      true,
    );
  }, false);
});

// Review F1 (#231): swamp keeps the name latest, so a record can't be saved
// under it. Adoption must refuse it before it writes anything, starter
// included, or the checkout keeps files no record explains.
Deno.test("extend: adopting an app named latest is refused before anything is written", async () => {
  for (const withSpec of [true, false]) {
    await withApp("folders", async (dir) => {
      const ctx = makeContext();
      // A store that refuses latest, as swamp does.
      const write = ctx.writeResource.bind(ctx);
      ctx.writeResource = (
        spec: string,
        name: string,
        data: Record<string, unknown>,
      ) =>
        name.toLowerCase() === "latest"
          ? Promise.reject(new Error(`"${name}" is a reserved data name`))
          : write(spec, name, data);
      const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
      await Deno.writeTextFile(
        `${dir}/manifest.yaml`,
        manifest.replace(/^name: .*$/m, 'name: "@puddleworks/latest"'),
      );
      if (withSpec) {
        await Deno.writeTextFile(
          `${dir}/spec/app-spec.json`,
          JSON.stringify({ ...JSON.parse(APP_SPEC), name: "latest" }),
        );
      } else {
        await Deno.remove(`${dir}/spec/app-spec.json`);
      }
      const b = await requestB();
      const before = await snapshot(dir);
      const e = await assertRejects(
        () =>
          model.methods.extend.execute(
            model.methods.extend.arguments.parse({
              name: "latest",
              outcomeSpec: b,
              adopt: true,
              targetDir: dir,
            }),
            ctx,
          ),
        Error,
      );
      assertStringIncludes(e.message, "swamp keeps for itself");
      assertEquals(await snapshot(dir), before, `withSpec=${withSpec}`);
      assertEquals(ctx.store.size, 0);
    }, false);
  }
});
