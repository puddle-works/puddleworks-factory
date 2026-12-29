/**
 * Tests for the draft model's `revise` method: take an app already built to
 * a newly agreed version of its spec, without touching its code.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_revise_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { model } from "./draft.ts";
import {
  appCheckout,
  approved,
  builtAs,
  readyInHand,
  tied,
} from "../lib/target_testing.ts";
import { outcomeSpecHash } from "../lib/spec_source.ts";
import { fakeRegistry, registrySwamp } from "../lib/registry_testing.ts";

/** Every package published up to a far version: these tests are about something else (#161). */
const ANY_REGISTRY = fakeRegistry({ latest: "9999.12.31.1" });

const APP_SPEC = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);
const OUTCOME = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/outcome-spec.v1.example.json",
      import.meta.url,
    ),
  ),
);
const NAME = JSON.parse(APP_SPEC).name as string;
const REPO = `https://github.com/example/${NAME}`;

function makeContext() {
  const store = new Map<string, Record<string, unknown>>();
  return {
    runSwamp: registrySwamp(ANY_REGISTRY),
    globalArgs: { typeScope: "@puddleworks" },
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(_spec: string, name: string, data: Record<string, unknown>) {
      store.set(name, data);
      return Promise.resolve({ name });
    },
    readResource: (name: string) => Promise.resolve(store.get(name) ?? null),
    store,
  };
}

/** The folder of the request the app was built for, where revise keeps its files. */
const A_DIR = `spec/requests/${OUTCOME.request.id}`;

/** A built app: a draft, both specs at v1 in spec/, and code of its own. */
async function withApp(
  fn: (dir: string, ctx: ReturnType<typeof makeContext>) => Promise<void>,
) {
  const dir = await appCheckout(REPO, "factory-revise-");
  try {
    const ctx = makeContext();
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({
          spec: APP_SPEC,
          targetDir: dir,
          repository: REPO,
        }),
      ),
      ctx,
    );
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify(OUTCOME),
    );
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, APP_SPEC);
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/** v2 of the outcome spec, as agreed. edit changes anything but its specification. */
const V2 = structuredClone(OUTCOME);
V2.specification.version = 2;
V2.specification.changeSummary = "Orders go to suppliers now.";
V2.specification.scope.in.push("Sending orders to suppliers");
V2.specification.scope.out = ["Prices and invoices"];
// Fields Factory's copy of the contract doesn't know, which specHash covers.
V2.specification.effects = { kind: "read", changes: [] };
Object.assign(V2.specification, {
  kind: "app",
  risk: "low",
  complexity: "small",
  security: ["Sends supplier emails only"],
  approvers: ["Priya Shah"],
  environment: "Head office",
  operationalExpectations: ["Orders sent by 5pm"],
});
V2.agreement.specHash = await outcomeSpecHash(V2);

function v2(edit: (s: Record<string, unknown>) => void = () => {}) {
  const next = structuredClone(V2);
  edit(next);
  return JSON.stringify(next);
}

const run = (ctx: ReturnType<typeof makeContext>, args: object) =>
  model.methods.revise.execute(
    model.methods.revise.arguments.parse({ name: NAME, ...args }),
    ctx,
  );

Deno.test("revise: writes v2 and its plan, and never touches the app's code", async () => {
  await withApp(async (dir, ctx) => {
    const code = `${dir}/extensions/models/${NAME.replaceAll("-", "_")}.ts`;
    const before = await Deno.readTextFile(code);
    const manifest = await Deno.readTextFile(`${dir}/manifest.yaml`);
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(await Deno.readTextFile(code), before);
    assertEquals(await Deno.readTextFile(`${dir}/manifest.yaml`), manifest);
    const saved = JSON.parse(
      await Deno.readTextFile(`${dir}/${A_DIR}/outcome-spec.v2.json`),
    );
    assertEquals(
      saved.specification.changeSummary,
      "Orders go to suppliers now.",
    );
    const plan = await Deno.readTextFile(`${dir}/${A_DIR}/change-plan.v2.md`);
    assertStringIncludes(
      plan,
      "- scope.in, added: Sending orders to suppliers",
    );
    assertStringIncludes(plan, "Bump the manifest's version");
    // Fields Factory's contract doesn't name still reach the plan.
    assertStringIncludes(
      plan,
      '- security, added: ["Sends supplier emails only"]',
    );
  });
});

// Capture lets an approver be written as an email (round 3 of 2026.11.30.1).
// The copy then can't match specHash, which revise reads from the field.
Deno.test("revise: hides every email and full name in the copy's free text", async () => {
  await withApp(async (dir, ctx) => {
    const outcome = await (async () => {
      const next = structuredClone(V2);
      next.specification.approvers = [
        "Priya Shah",
        "tom.reyes@acme-stores.co.uk",
        "ann@x.io, bob@y.io",
      ];
      Object.assign(next.specification, {
        environment: "Head office; ask ops@acme.co.uk",
        operationalExpectations: ["Failures go to oncall@acme.co.uk"],
      });
      next.agreement.specHash = await outcomeSpecHash(next);
      return JSON.stringify(next);
    })();
    await run(ctx, { outcomeSpec: outcome });
    const text = await Deno.readTextFile(
      `${dir}/${A_DIR}/outcome-spec.v2.json`,
    );
    assertEquals(text.includes("@"), false, text);
    const saved = JSON.parse(text);
    assertEquals(saved.specification.approvers, [
      "Owner",
      "(email hidden)",
      "(email hidden), (email hidden)",
    ]);
    assertEquals(
      saved.specification.environment,
      "Head office; ask (email hidden)",
    );
    assertEquals(
      saved.agreement.specHash,
      JSON.parse(outcome).agreement.specHash,
    );
  });
});

// The v1 copy in spec/ has its emails hidden, and v2 comes as exported. An
// item both share must not show as changed, or its real address would reach
// the change plan, and a version pin is not an email.
Deno.test("revise: the change plan compares the copies as kept, so no email reaches it", async () => {
  await withApp(async (dir, ctx) => {
    const shared = [
      "Failures are emailed to ops@acme-stores.co.uk",
      "Uses npm:zod@3.22.4, react@18.x, node@v18.x and @swamp/git@2026.1.1",
    ];
    const v1 = structuredClone(OUTCOME);
    v1.specification.constraints.push(...shared);
    v1.request.initialDescription = "Ask jo@acme-stores.co.uk first.";
    const { withoutPeople } = await import(
      "../contracts/outcome_spec_v1.ts"
    );
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify(withoutPeople(v1)),
    );
    await run(ctx, {
      outcomeSpec: v2((s) => {
        const spec = s as typeof V2;
        spec.specification.constraints.push(...shared);
        spec.request.initialDescription = "Ask jo@acme-stores.co.uk first.";
        spec.agreement.specHash = "";
      }).replace(
        '"specHash":""',
        `"specHash":"${await outcomeSpecHash({
          ...V2,
          specification: {
            ...V2.specification,
            constraints: [...V2.specification.constraints, ...shared],
          },
        })}"`,
      ),
    });
    const plan = await Deno.readTextFile(`${dir}/${A_DIR}/change-plan.v2.md`);
    assertEquals(plan.includes("acme-stores.co.uk"), false, plan);
    assertEquals(plan.includes("constraints"), false, plan);
    const saved = await Deno.readTextFile(
      `${dir}/${A_DIR}/outcome-spec.v2.json`,
    );
    assertStringIncludes(
      saved,
      "npm:zod@3.22.4, react@18.x, node@v18.x and @swamp/git@2026.1.1",
    );
    assertEquals(saved.includes("acme-stores.co.uk"), false, saved);
    // #233 (ADR 0030): the request's own words stay on its page.
    assertEquals(
      JSON.parse(saved).request.initialDescription,
      "(on the request's page)",
    );
  });
});

// A change to an address alone hides to the same text, and the summary the
// plan prints is the export's own.
Deno.test("revise: an address-only change is flagged, and the summary's email hidden", async () => {
  await withApp(async (dir, ctx) => {
    const v1 = structuredClone(V2);
    v1.specification.version = 1;
    v1.specification.constraints.push("Failures go to ops@acme-stores.co.uk");
    const { withoutPeople } = await import(
      "../contracts/outcome_spec_v1.ts"
    );
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify(withoutPeople(v1)),
    );
    const next = structuredClone(V2);
    next.specification.constraints.push("Failures go to it@acme-stores.co.uk");
    next.specification.changeSummary = "Ask it@acme-stores.co.uk instead.";
    next.agreement.specHash = await outcomeSpecHash(next);
    await run(ctx, { outcomeSpec: JSON.stringify(next) });
    const plan = await Deno.readTextFile(`${dir}/${A_DIR}/change-plan.v2.md`);
    assertEquals(plan.includes("acme-stores.co.uk"), false, plan);
    assertStringIncludes(plan, "Ask (email hidden) instead.");
    assertStringIncludes(plan, "this plan can't show");
  });
});

// The app repo goes public with its whole history (ADR 0008). specHash is kept
// as agreed, though a copy that named an approver no longer hashes to it.
Deno.test("revise: keeps v2 in the repo without anyone's email or name, and the hash as agreed", async () => {
  await withApp(async (dir, ctx) => {
    const outcome = v2((n) => {
      const next = n as typeof OUTCOME;
      next.agreement.agreedBy.email = "priya.shah@acme-stores.co.uk";
      next.participants[1].email = "tom.reyes@acme-stores.co.uk";
      next.request.url = "https://priya:Hunter2pw@capture.acme.io/requests/1";
    });
    await run(ctx, { outcomeSpec: outcome });
    const text = await Deno.readTextFile(
      `${dir}/${A_DIR}/outcome-spec.v2.json`,
    );
    assertEquals(text.includes("@"), false, text);
    const saved = JSON.parse(text);
    assertEquals(saved.agreement.agreedBy, { name: "Owner", email: "" });
    assertEquals(
      saved.participants.map((p: { name: string }) => p.name),
      ["Owner", "Builder"],
    );
    assertEquals(saved.agreement.specHash, V2.agreement.specHash);
    assertEquals(/Priya|Tom Reyes/.test(text), false, text);
    assertEquals(saved.specification, {
      ...V2.specification,
      approvers: ["Owner"],
    });
    assertEquals(saved.request.url, "https://capture.acme.io/requests/1");
    assertEquals(
      saved.specification.changeSummary,
      JSON.parse(outcome).specification.changeSummary,
    );
    // The copy is read back as v2: the same version again is refused.
    await assertRejects(
      () => run(ctx, { outcomeSpec: outcome }),
      Error,
      "already meets version 2",
    );
  });
});

Deno.test("revise: the app spec and the draft record now meet v2", async () => {
  await withApp(async (dir, ctx) => {
    const purpose = JSON.parse(APP_SPEC).specification.purpose;
    await run(ctx, { outcomeSpec: v2() });
    const app = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    assertEquals(app.source.version, 2);
    assertEquals(app.source.specHash, V2.agreement.specHash);
    assertEquals(app.specification.outOfScope, ["Prices and invoices"]);
    assertEquals(app.specification.purpose, purpose);
    const draft = ctx.store.get(NAME)! as { source: { version: number } };
    assertEquals(draft.source.version, 2);
  });
});

Deno.test("revise: refuses another request, and a version that isn't newer", async () => {
  await withApp(async (dir, ctx) => {
    await assertRejects(
      () =>
        run(ctx, {
          outcomeSpec: v2((s) => {
            (s.request as { id: string }).id = "other-request";
          }),
        }),
      Error,
      "is for request other-request",
    );
    await assertRejects(
      () => run(ctx, { outcomeSpec: JSON.stringify(OUTCOME) }),
      Error,
      "already meets version 1",
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "outcome-spec.v1.json"],
    );
  });
});

Deno.test("revise: refuses a spec/ that is a symlink, and writes nothing through it", async () => {
  await withApp(async (dir, ctx) => {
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
        () => run(ctx, { outcomeSpec: v2() }),
        Error,
        "spec in the checkout is a symlink",
      );
      assertEquals(
        [...Deno.readDirSync(outside)].map((e) => e.name).sort(),
        before,
      );
      const draft = ctx.store.get(NAME) as { source?: { version: number } };
      assertEquals(draft.source?.version === 2, false);
    } finally {
      await Deno.remove(outside, { recursive: true });
    }
  });
});

Deno.test("revise: a run stopped before its record can be run again to finish", async () => {
  await withApp(async (dir, ctx) => {
    // Recorded at v1, as a draft built from the request would be.
    const built = ctx.store.get(NAME)!;
    ctx.store.set(NAME, {
      ...built,
      source: {
        url: OUTCOME.request.url,
        version: 1,
        specHash: OUTCOME.agreement.specHash,
      },
    });
    const write = ctx.writeResource;
    ctx.writeResource = () => Promise.reject(new Error("store went away"));
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "store went away",
    );
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      1,
    );
    ctx.writeResource = write;
    await run(ctx, { outcomeSpec: v2() });
    const draft = ctx.store.get(NAME) as { source: { version: number } };
    assertEquals(draft.source.version, 2);
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/${A_DIR}/change-plan.v2.md`),
      "- scope.in, added: Sending orders to suppliers",
    );
    // Once recorded, the same version is refused again.
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "already meets version 2",
    );
  });
});

Deno.test("revise: names spec/app-spec.json when it isn't JSON, and writes nothing", async () => {
  await withApp(async (dir, ctx) => {
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, "{ not json");
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "spec/app-spec.json is not valid JSON",
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "outcome-spec.v1.json"],
    );
  });
});

Deno.test("revise: a draft rendered without a source can finish a stopped run too", async () => {
  await withApp(async (dir, ctx) => {
    assertEquals(
      (ctx.store.get(NAME) as { source?: unknown }).source,
      undefined,
    );
    const write = ctx.writeResource;
    ctx.writeResource = () => Promise.reject(new Error("store went away"));
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "store went away",
    );
    ctx.writeResource = write;
    await run(ctx, { outcomeSpec: v2() });
    const draft = ctx.store.get(NAME) as { source: { version: number } };
    assertEquals(draft.source.version, 2);
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "already meets version 2",
    );
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/${A_DIR}/change-plan.v2.md`),
      "- scope.in, added: Sending orders to suppliers",
    );
  });
});

Deno.test("revise: finishing a stopped run brings app-spec.json up to the version again", async () => {
  await withApp(async (dir, ctx) => {
    const appSpec = `${dir}/spec/app-spec.json`;
    const before = await Deno.readTextFile(appSpec);
    const write = ctx.writeResource;
    ctx.writeResource = () => Promise.reject(new Error("store went away"));
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "store went away",
    );
    const revised = await Deno.readTextFile(appSpec);
    // As git restore or git stash would leave it: the tracked app spec back
    // at v1, the untracked v2 files still there.
    await Deno.writeTextFile(appSpec, before);
    ctx.writeResource = write;
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      2,
    );
    assertEquals(await Deno.readTextFile(appSpec), revised);
    assertEquals(JSON.parse(revised).source.version, 2);
  });
});

// #144: the stopped run's change plan is gone, so the rerun can't tell it
// apart from a version already met. It says what is missing instead.
Deno.test("revise: a stopped run whose change plan was deleted says so, not that the version is met", async () => {
  await withApp(async (dir, ctx) => {
    const built = ctx.store.get(NAME)!;
    ctx.store.set(NAME, {
      ...built,
      source: {
        url: OUTCOME.request.url,
        version: 1,
        specHash: OUTCOME.agreement.specHash,
      },
    });
    const write = ctx.writeResource;
    ctx.writeResource = () => Promise.reject(new Error("store went away"));
    await assertRejects(() => run(ctx, { outcomeSpec: v2() }), Error, "store");
    ctx.writeResource = write;
    await Deno.remove(`${dir}/${A_DIR}/change-plan.v2.md`);
    const e = await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      `${A_DIR}/change-plan.v2.md`,
    );
    assertEquals(e.message.includes("already meets"), false, e.message);
    assertStringIncludes(e.message, "recorded at version 1");
    assertStringIncludes(e.message, `${A_DIR}/outcome-spec.v2.json`);
  });
});

// puddleworks-factory#225: a checkout moved to v2 by hand looks like #144's
// stopped run on disk, so it gets the same refusal, which says so and whose
// way out ends recorded at v2 with its change plan.
Deno.test("revise: a checkout moved to the new version by hand is refused, and the way out it gives records it", async () => {
  await withApp(async (dir, ctx) => {
    ctx.store.set(NAME, {
      ...ctx.store.get(NAME)!,
      source: {
        url: OUTCOME.request.url,
        version: 1,
        specHash: OUTCOME.agreement.specHash,
      },
    });
    // By hand: the v2 outcome spec in the request's folder, and the app spec's
    // source at v2.
    await Deno.mkdir(`${dir}/${A_DIR}`, { recursive: true });
    await Deno.writeTextFile(`${dir}/${A_DIR}/outcome-spec.v2.json`, v2());
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify({
        ...JSON.parse(APP_SPEC),
        source: {
          url: OUTCOME.request.url,
          version: 2,
          specHash: V2.agreement.specHash,
        },
      }),
    );
    const e = await assertRejects(() => run(ctx, { outcomeSpec: v2() }), Error);
    assertStringIncludes(e.message, "or was written by hand");
    const named = e.message.match(/Delete (\S+) and run revise again/)?.[1];
    assertEquals(named, `${A_DIR}/outcome-spec.v2.json`);
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      1,
    );
    // Following it: delete the file it names and run revise again.
    await Deno.remove(`${dir}/${named}`);
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      2,
    );
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/${A_DIR}/change-plan.v2.md`),
      "- scope.in, added: Sending orders to suppliers",
    );
    assertEquals(
      JSON.parse(await Deno.readTextFile(`${dir}/spec/app-spec.json`)).source
        .version,
      2,
    );
  });
});

// #144: finishing writes the app spec, so it goes through the same path
// check as a first run.
Deno.test("revise: finishing a stopped run refuses a spec/ symlinked outside the checkout", async () => {
  await withApp(async (dir, ctx) => {
    const write = ctx.writeResource;
    ctx.writeResource = () => Promise.reject(new Error("store went away"));
    await assertRejects(() => run(ctx, { outcomeSpec: v2() }), Error, "store");
    ctx.writeResource = write;
    const outside = await Deno.makeTempDir({ prefix: "factory-outside-" });
    try {
      await Deno.rename(`${dir}/spec`, `${outside}/spec`);
      await Deno.symlink(`${outside}/spec`, `${dir}/spec`);
      await assertRejects(
        () => run(ctx, { outcomeSpec: v2() }),
        Error,
        "symlink",
      );
      assertEquals(
        (ctx.store.get(NAME) as { source?: { version: number } }).source
          ?.version ?? 1,
        1,
      );
    } finally {
      await Deno.remove(outside, { recursive: true });
    }
  });
});

Deno.test("revise: an outcome spec at its version with no change plan is still refused", async () => {
  await withApp(async (_dir, ctx) => {
    // spec/ holds v1 from the build, not from a revise, and nothing records it.
    await assertRejects(
      () => run(ctx, { outcomeSpec: JSON.stringify(OUTCOME) }),
      Error,
      "already meets version 1",
    );
    assertEquals(
      (ctx.store.get(NAME) as { source?: unknown }).source,
      undefined,
    );
  });
});

Deno.test("revise: names spec/app-spec.json when it isn't an object, and writes nothing", async () => {
  await withApp(async (dir, ctx) => {
    await Deno.writeTextFile(`${dir}/spec/app-spec.json`, "null");
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "spec/app-spec.json is not a JSON object",
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "outcome-spec.v1.json"],
    );
  });
});

Deno.test("revise: refuses an app spec that isn't valid once revised, and writes nothing", async () => {
  await withApp(async (dir, ctx) => {
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify({ name: NAME }),
    );
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "is not a valid app spec, so nothing was written",
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "outcome-spec.v1.json"],
    );
    assertEquals(
      (ctx.store.get(NAME) as { source?: unknown }).source,
      undefined,
    );
  });
});

// Each request's files are in a folder of its own (spec/requests/<id>/). An
// app built before that keeps them in spec/, and revise moves them.
Deno.test("revise: moves an old-layout app's files into the request's folder, as plain renames", async () => {
  await withApp(async (dir, ctx) => {
    await Deno.writeTextFile(`${dir}/spec/acceptance.json`, '{"criteria":[]}');
    await Deno.writeTextFile(`${dir}/spec/notes.md`, "kept where it is");
    const v1 = await Deno.readTextFile(`${dir}/spec/outcome-spec.v1.json`);
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "notes.md", "requests"],
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name).sort(),
      [
        "acceptance.json",
        "change-plan.v2.md",
        "outcome-spec.v1.json",
        "outcome-spec.v2.json",
      ],
    );
    assertEquals(
      await Deno.readTextFile(`${dir}/${A_DIR}/outcome-spec.v1.json`),
      v1,
    );
    // No later request has changed the app, so nothing says which is built.
    assertEquals([...ctx.store.keys()], [NAME]);
  });
});

Deno.test("revise: an app whose request already has its folder is revised there", async () => {
  await withApp(async (dir, ctx) => {
    await Deno.mkdir(`${dir}/${A_DIR}`, { recursive: true });
    await Deno.rename(
      `${dir}/spec/outcome-spec.v1.json`,
      `${dir}/${A_DIR}/outcome-spec.v1.json`,
    );
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name).sort(),
      ["change-plan.v2.md", "outcome-spec.v1.json", "outcome-spec.v2.json"],
    );
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      2,
    );
  });
});

Deno.test("revise: another request is refused, and told to use extend", async () => {
  await withApp(async (_dir, ctx) => {
    await assertRejects(
      () =>
        run(ctx, {
          outcomeSpec: v2((s) => {
            (s.request as { id: string }).id = "other-request";
          }),
        }),
      Error,
      "puddleworks-factory-extend",
    );
  });
});

// A move that stopped part way: v1 is in the request's folder, and a later
// version, the map or a plan is still in spec/, where nothing reads it.
Deno.test("revise: finishes an old-layout move that stopped part way, and revises from the newest version", async () => {
  await withApp(async (dir, ctx) => {
    await Deno.mkdir(`${dir}/${A_DIR}`, { recursive: true });
    await Deno.rename(
      `${dir}/spec/outcome-spec.v1.json`,
      `${dir}/${A_DIR}/outcome-spec.v1.json`,
    );
    await Deno.writeTextFile(`${dir}/spec/outcome-spec.v2.json`, v2());
    await Deno.writeTextFile(`${dir}/spec/change-plan.v2.md`, "the v2 plan");
    await Deno.writeTextFile(`${dir}/spec/acceptance.json`, '{"criteria":[]}');
    const v3 = JSON.parse(v2());
    v3.specification.version = 3;
    v3.specification.scope.out = ["Prices, invoices and returns"];
    v3.agreement.specHash = await outcomeSpecHash(v3);
    await run(ctx, { outcomeSpec: JSON.stringify(v3) });
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "requests"],
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name).sort(),
      [
        "acceptance.json",
        "change-plan.v2.md",
        "change-plan.v3.md",
        "outcome-spec.v1.json",
        "outcome-spec.v2.json",
        "outcome-spec.v3.json",
      ],
    );
    // The plan is from version 2, the newest one the app had, not from 1.
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/${A_DIR}/change-plan.v3.md`),
      "spec version 2 to 3",
    );
  });
});

Deno.test("revise: a file left in spec/ that is another request's is refused, and nothing moves", async () => {
  await withApp(async (dir, ctx) => {
    await Deno.mkdir(`${dir}/${A_DIR}`, { recursive: true });
    await Deno.rename(
      `${dir}/spec/outcome-spec.v1.json`,
      `${dir}/${A_DIR}/outcome-spec.v1.json`,
    );
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      await requestB(1),
    );
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      `spec/outcome-spec.v1.json is for request ${B_ID}`,
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name),
      ["outcome-spec.v1.json"],
    );
  });
});

/** Another request, B, that extend recorded as changing the app. */
const B_ID = "e2d6574b-9005-4253-874e-33c44647f0e5";
async function requestB(version: number): Promise<string> {
  const b = structuredClone(OUTCOME);
  b.request.id = B_ID;
  b.request.url = `https://capture.example.com/requests/${B_ID}`;
  b.specification.version = version;
  b.specification.scope.out = [`Out at version ${version}`];
  b.specification.recipe = {
    examples: [{ phrase: `send orders v${version}`, answer: "Who got one." }],
    pieces: [],
    whenEmpty: "",
  };
  b.agreement.specHash = await outcomeSpecHash(b);
  return JSON.stringify(b);
}
/** Record that the build in hand was published, as step 12's result does. */
const publish = async (ctx: ReturnType<typeof makeContext>) => {
  // The checkout in hand is the build published as 2026.11.10.1.
  const draft = ctx.store.get(NAME) as { targetDir: string };
  await builtAs(draft.targetDir, "2026.11.10.1");
  readyInHand(ctx.store, NAME, "2026.11.10.1");
  return model.methods.result.execute(
    model.methods.result.arguments.parse({
      name: NAME,
      buildRef: "c5aaad329c9ceb4edc0504a98ff5d6e5528ac8fd",
      publishedVersion: "2026.11.10.1",
      publishedVisibility: "private",
    }),
    tied(ctx),
  );
};

/** extend, once the build in hand is recorded as published. */
const extend = async (
  ctx: ReturnType<typeof makeContext>,
  outcomeSpec: string,
) => {
  await publish(ctx);
  return model.methods.extend.execute(
    model.methods.extend.arguments.parse({ name: NAME, outcomeSpec }),
    ctx,
  );
};
const requestsRecord = (ctx: ReturnType<typeof makeContext>) =>
  ctx.store.get(`requests-${NAME}`) as {
    building: string | null;
    left?: Array<{
      request: string | null;
      version?: number;
      for: string;
      why: string;
    }>;
    requests: Array<{
      id: string;
      source: { version: number };
      examples: string[];
    }>;
  };

// Y1588 a: a new version of an update to an extension with its own factory
// is handed there too: revise names the place and changes nothing.
Deno.test("revise: an update to an extension with its own factory names it and changes nothing", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    const pkg = `@puddleworks/${NAME}`;
    const at = `https://github.com/puddle-works/${NAME}`;
    const v2 = JSON.parse(await requestB(2));
    v2.specification.change = { kind: "update", extension: pkg };
    v2.agreement.specHash = await outcomeSpecHash(v2);
    const records = structuredClone([...ctx.store.entries()]);
    const files = [...Deno.readDirSync(`${dir}/spec/requests/${B_ID}`)]
      .map((e) => e.name).sort();
    await assertRejects(
      () =>
        run({
          ...ctx,
          globalArgs: {
            ...ctx.globalArgs,
            ownFactories: [{ extension: pkg, at }],
          },
        } as ReturnType<typeof makeContext>, {
          outcomeSpec: JSON.stringify(v2),
        }),
      Error,
      `${pkg} has its own factory, at ${at}`,
    );
    assertEquals([...ctx.store.entries()], records);
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec/requests/${B_ID}`)].map((e) => e.name)
        .sort(),
      files,
    );
  });
});

Deno.test("revise: a later request's new version goes to its own folder, entry and record, not the draft's", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    const draft = structuredClone(ctx.store.get(NAME));
    const appBefore = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    // ADR 0036: version 2 says it updates the app, and revise records it.
    const v2 = JSON.parse(await requestB(2));
    v2.specification.change = {
      kind: "update",
      extension: `@puddleworks/${NAME}`,
    };
    v2.agreement.specHash = await outcomeSpecHash(v2);
    await run(ctx, { outcomeSpec: JSON.stringify(v2) });
    const b = `${dir}/spec/requests/${B_ID}`;
    assertEquals(
      [...Deno.readDirSync(b)].map((e) => e.name).sort(),
      [
        "change-plan.v1.md",
        "change-plan.v2.md",
        "outcome-spec.v1.json",
        "outcome-spec.v2.json",
      ],
    );
    const plan = await Deno.readTextFile(`${b}/change-plan.v2.md`);
    assertStringIncludes(plan, "spec version 1 to 2");
    // The plan says what revise did: the app's own scope and phrases stand.
    assertStringIncludes(plan, "- scope.out, added: Out at version 2");
    assertEquals(plan.includes("now follows it"), false, plan);
    assertStringIncludes(plan, "outOfScope is the whole app's");
    const app = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    assertEquals(app.requests.length, 1);
    assertEquals(app.requests[0].version, 2);
    // The app's own source, scope and phrases are the first request's.
    assertEquals({ ...app, requests: null }, { ...appBefore, requests: null });
    assertEquals(ctx.store.get(NAME), draft);
    const recorded = requestsRecord(ctx);
    assertEquals(recorded.building, B_ID);
    assertEquals(recorded.requests[0].source.version, 2);
    assertEquals(recorded.requests[0].examples, ["send orders v2"]);
    assertEquals((recorded.requests[0] as Record<string, unknown>).route, {
      change: "update",
      extension: `@puddleworks/${NAME}`,
      factory: null,
      needsOwnFactory: true,
    });
    await assertRejects(
      () => requestB(2).then((b2) => run(ctx, { outcomeSpec: b2 })),
      Error,
      "already meets version 2",
    );
  });
});

Deno.test("revise: the first request revised after a later one is the request being built again", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    assertEquals(requestsRecord(ctx).building, B_ID);
    await publish(ctx);
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(requestsRecord(ctx).building, null);
    assertEquals(requestsRecord(ctx).requests.map((r) => r.id), [B_ID]);
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      2,
    );
    const app = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    assertEquals(app.source.version, 2);
    assertEquals(app.requests.map((r: { id: string }) => r.id), [B_ID]);
    assertEquals(requestsRecord(ctx).left, undefined);
  });
});

// Turning to another request leaves the build in hand, as extend does. The
// records say whether that build is open, and revise refuses then too.
Deno.test("revise: turning to another request refuses while the build in hand is open, and leave=true leaves it", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    await publish(ctx);
    // Request A is revised to version 2 and not published: it is open.
    // A revision is recorded after the publish, to the millisecond or later.
    await new Promise((done) => setTimeout(done, 5));
    await run(ctx, { outcomeSpec: v2() });
    const files = async () =>
      [...Deno.readDirSync(`${dir}/spec/requests/${B_ID}`)].map((e) => e.name)
        .sort();
    const before = await files();
    // Back to B, at the version it has, or to a newer one: either turns.
    for (const version of [1, 2]) {
      const refused = await assertRejects(
        async () => run(ctx, { outcomeSpec: await requestB(version) }),
        Error,
        "is not finished",
      );
      assertStringIncludes(refused.message, "was drafted or revised");
      assertStringIncludes(refused.message, `request ${B_ID} the one being`);
      assertStringIncludes(refused.message, "publishedVersion");
      assertStringIncludes(refused.message, "leave=true");
      assertEquals(requestsRecord(ctx).building, null);
      assertEquals(await files(), before);
    }
    await run(ctx, { outcomeSpec: await requestB(1), leave: true });
    assertEquals(requestsRecord(ctx).building, B_ID);
    const left = requestsRecord(ctx).left!;
    assertEquals(left.map((l) => [l.request, l.version, l.for]), [
      [null, 2, B_ID],
    ]);
    assertStringIncludes(left[0].why, "was drafted or revised");

    // B is published, so turning to A again leaves nothing; what was left
    // before stays on record.
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(requestsRecord(ctx).building, null);
    assertEquals(requestsRecord(ctx).left!.length, 1);
    // Revising the request in hand is no turn, open or not.
    const v3 = JSON.parse(v2());
    v3.specification.version = 3;
    v3.agreement.specHash = await outcomeSpecHash(v3);
    await run(ctx, { outcomeSpec: JSON.stringify(v3) });
    assertEquals(requestsRecord(ctx).left!.length, 1);
  });
});

Deno.test("revise: refuses a request id the Factory's records would not keep as it is", async () => {
  await withApp(async (dir, ctx) => {
    const next = JSON.parse(v2());
    next.request.id = "token=ab12cd34ef";
    next.agreement.specHash = await outcomeSpecHash(next);
    const refused = await assertRejects(
      () => run(ctx, { outcomeSpec: JSON.stringify(next) }),
      Error,
      "request.id",
    );
    assertStringIncludes(refused.message, "token=(hidden)");
    assertEquals(refused.message.includes("ab12cd34ef"), false);
    // What the builder can do about it.
    assertStringIncludes(refused.message, "exported again under an id");
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "outcome-spec.v1.json"],
    );
  });
});

Deno.test("revise: refuses a first request in a folder not named as its id is written, and says what to rename", async () => {
  await withApp(async (dir, ctx) => {
    const a = structuredClone(OUTCOME);
    a.request.id = "REQ-7";
    a.agreement.specHash = await outcomeSpecHash(a);
    await Deno.remove(`${dir}/spec/outcome-spec.v1.json`);
    await Deno.mkdir(`${dir}/spec/requests/REQ-7`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/requests/REQ-7/outcome-spec.v1.json`,
      JSON.stringify(a),
    );
    const next = structuredClone(a);
    next.specification.version = 2;
    next.agreement.specHash = await outcomeSpecHash(next);
    await assertRejects(
      () => run(ctx, { outcomeSpec: JSON.stringify(next) }),
      Error,
      "git mv spec/requests/REQ-7 spec/requests/~52~45~51-7",
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec/requests`)].map((e) => e.name),
      ["REQ-7"],
    );
    await Deno.rename(
      `${dir}/spec/requests/REQ-7`,
      `${dir}/spec/requests/~52~45~51-7`,
    );
    await run(ctx, { outcomeSpec: JSON.stringify(next) });
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec/requests/~52~45~51-7`)].map((e) =>
        e.name
      ).sort(),
      ["change-plan.v2.md", "outcome-spec.v1.json", "outcome-spec.v2.json"],
    );
  });
});

// Turning to a request writes nothing of its own, but a move from the old
// layout that stopped part way is still finished, as on any other run.
Deno.test("revise: a run that only turns to a request still finishes a part-way move", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    assertEquals(requestsRecord(ctx).building, B_ID);
    await publish(ctx);
    // No change plan among them: one for this version would make the run
    // one that finishes a stopped revision, not one that only turns.
    await Deno.writeTextFile(`${dir}/spec/acceptance.json`, "left behind");
    const draft = structuredClone(ctx.store.get(NAME));
    // Request A at the version it has: only the pointer turns.
    await run(ctx, { outcomeSpec: JSON.stringify(OUTCOME) });
    assertEquals(requestsRecord(ctx).building, null);
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      ["app-spec.json", "factory.json", "requests"],
    );
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name).sort(),
      ["acceptance.json", "outcome-spec.v1.json"],
    );
    assertEquals(
      await Deno.readTextFile(`${dir}/${A_DIR}/acceptance.json`),
      "left behind",
    );
    // Only turned: the draft is not recorded again.
    assertEquals(ctx.store.get(NAME), draft);
  });
});

// round, readiness and result refuse a checkout that holds a later request
// never published, for any other request. revise says so before it writes
// there, as extend does.
Deno.test("revise: refuses a checkout that holds another later request never published, before it writes", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    const listing = (at: string) =>
      [...Deno.readDirSync(`${dir}/${at}`)].map((e) => e.name).sort();
    const before = [listing("spec"), listing(A_DIR)];
    const record = structuredClone(requestsRecord(ctx));
    // B is open, so the turn is refused for that first.
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2() }),
      Error,
      "is not finished",
    );
    const refused = await assertRejects(
      () => run(ctx, { outcomeSpec: v2(), leave: true }),
      Error,
      `holds request ${B_ID}`,
    );
    assertStringIncludes(refused.message, "has not been published");
    assertStringIncludes(refused.message, "can't be built in this checkout");
    assertStringIncludes(refused.message, "a branch from main");
    assertEquals([listing("spec"), listing(A_DIR)], before);
    assertEquals(requestsRecord(ctx), record);
    // In a checkout without B's work, request A is revised and B left.
    await Deno.remove(`${dir}/spec/requests/${B_ID}`, { recursive: true });
    await run(ctx, { outcomeSpec: v2(), leave: true });
    assertEquals(requestsRecord(ctx).building, null);
    assertEquals(requestsRecord(ctx).left!.map((l) => l.request), [B_ID]);
    assertEquals(listing(A_DIR).includes("outcome-spec.v2.json"), true);
  });
});

// An app with no later request has no record that holds its request's id, so
// an id the redactor would change is no reason to refuse a revision: such an
// app could be revised before requests had folders, and still can.
Deno.test("revise: an app with no later request is revised whatever its request's id", async () => {
  await withApp(async (dir, ctx) => {
    const a = structuredClone(OUTCOME);
    a.request.id = "https://tracker.example.com/r/7#v2";
    a.agreement.specHash = await outcomeSpecHash(a);
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify(a),
    );
    const next = structuredClone(a);
    next.specification.version = 2;
    next.agreement.specHash = await outcomeSpecHash(next);
    await run(ctx, { outcomeSpec: JSON.stringify(next) });
    const folders = [...Deno.readDirSync(`${dir}/spec/requests`)].map((e) =>
      e.name
    );
    assertEquals(folders.length, 1);
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec/requests/${folders[0]}`)].map((e) =>
        e.name
      ).sort(),
      ["change-plan.v2.md", "outcome-spec.v1.json", "outcome-spec.v2.json"],
    );
    // No record holds the id, changed or not.
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    assertEquals(JSON.stringify([...ctx.store]).includes("r/7"), false);
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      2,
    );
    // And again, from the folder.
    const v3 = structuredClone(next);
    v3.specification.version = 3;
    v3.agreement.specHash = await outcomeSpecHash(v3);
    await run(ctx, { outcomeSpec: JSON.stringify(v3) });
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      3,
    );
  });
});

// A request's folder is named from its id, 120 characters at most as a name.
// An app with no later request needs no folder and no record of the id, so
// it is revised whatever the id's length, in spec/ as before requests had
// folders.
Deno.test("revise: an app with no later request is revised however long its request's id, in spec/", async () => {
  await withApp(async (dir, ctx) => {
    const a = structuredClone(OUTCOME);
    // 62 characters, 178 as a folder name.
    a.request.id = "ORDERS/2026/" + "A".repeat(50);
    a.agreement.specHash = await outcomeSpecHash(a);
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify(a),
    );
    const at = (version: number) => {
      const next = structuredClone(a);
      next.specification.version = version;
      return outcomeSpecHash(next).then((specHash) => {
        next.agreement.specHash = specHash;
        return JSON.stringify(next);
      });
    };
    await run(ctx, { outcomeSpec: await at(2) });
    await run(ctx, { outcomeSpec: await at(3) });
    assertEquals(
      [...Deno.readDirSync(`${dir}/spec`)].map((e) => e.name).sort(),
      [
        "app-spec.json",
        "change-plan.v2.md",
        "change-plan.v3.md",
        "factory.json",
        "outcome-spec.v1.json",
        "outcome-spec.v2.json",
        "outcome-spec.v3.json",
      ],
    );
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      3,
    );
  });
});

// Turning to a request says "this one is being built again", at the version
// and hash the records hold. A checkout that holds another is not that
// build, so the turn is refused before anything is left or recorded.
Deno.test("revise: refuses to turn to a request at a version or hash the records don't hold", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    await publish(ctx);
    await run(ctx, { outcomeSpec: await requestB(2) });
    assertEquals(requestsRecord(ctx).requests[0].source.version, 2);
    // This checkout holds B at version 1 only, as its published branch does.
    await Deno.remove(`${dir}/spec/requests/${B_ID}/outcome-spec.v2.json`);
    await Deno.remove(`${dir}/spec/requests/${B_ID}/change-plan.v2.md`);
    // The first request is revised, and B's version 2 left.
    await run(ctx, { outcomeSpec: v2(), leave: true });
    assertEquals(requestsRecord(ctx).building, null);
    const record = structuredClone(requestsRecord(ctx));
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB(1), leave: true }),
      Error,
      `already has version 2 of request ${B_ID}'s spec, on record`,
    );
    assertStringIncludes(refused.message, "holds version 1");
    assertStringIncludes(refused.message, "this is version 1");
    assertEquals(requestsRecord(ctx), record);

    // The same for the request the app was built for: the draft holds
    // version 2 of it, and this checkout version 1.
    await Deno.remove(`${dir}/${A_DIR}/outcome-spec.v2.json`);
    await Deno.remove(`${dir}/${A_DIR}/change-plan.v2.md`);
    await Deno.remove(`${dir}/spec/requests/${B_ID}`, { recursive: true });
    await model.methods.extend.execute(
      model.methods.extend.arguments.parse({
        name: NAME,
        outcomeSpec: await requestB(2),
        leave: true,
      }),
      ctx,
    );
    assertEquals(requestsRecord(ctx).building, B_ID);
    await publish(ctx);
    const again = structuredClone(requestsRecord(ctx));
    const first = await assertRejects(
      () => run(ctx, { outcomeSpec: JSON.stringify(OUTCOME) }),
      Error,
      `already has version 2 of request ${OUTCOME.request.id}'s spec, on record`,
    );
    assertStringIncludes(first.message, "this is version 1");
    assertEquals(requestsRecord(ctx), again);
  });
});

// A request's spec only moves to a newer version. A stale checkout, one
// that holds an older version than the records, would otherwise take the
// record back to a version in between.
Deno.test("revise: refuses a version below the one on record, for a later request and the first", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    await run(ctx, { outcomeSpec: await requestB(3) });
    assertEquals(requestsRecord(ctx).requests[0].source.version, 3);
    // This checkout holds B at version 1 only, as a stale one does.
    const b = `${dir}/spec/requests/${B_ID}`;
    await Deno.remove(`${b}/outcome-spec.v3.json`);
    await Deno.remove(`${b}/change-plan.v3.md`);
    const record = structuredClone(requestsRecord(ctx));
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await requestB(2) }),
      Error,
      `already has version 3 of request ${B_ID}'s spec, on record`,
    );
    assertStringIncludes(refused.message, `recorded in ${dir}`);
    assertStringIncludes(refused.message, "holds version 1");
    assertStringIncludes(refused.message, "this is version 2");
    assertEquals(requestsRecord(ctx), record);
    assertEquals(
      [...Deno.readDirSync(b)].map((e) => e.name).sort(),
      ["change-plan.v1.md", "outcome-spec.v1.json"],
    );
  });
  // The request the app was built for: the draft holds its version.
  await withApp(async (dir, ctx) => {
    const at = async (version: number) => {
      const next = structuredClone(V2);
      next.specification.version = version;
      next.agreement.specHash = await outcomeSpecHash(next);
      return JSON.stringify(next);
    };
    await run(ctx, { outcomeSpec: await at(3) });
    await Deno.remove(`${dir}/${A_DIR}/outcome-spec.v3.json`);
    await Deno.remove(`${dir}/${A_DIR}/change-plan.v3.md`);
    const draft = structuredClone(ctx.store.get(NAME));
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await at(2) }),
      Error,
      `already has version 3 of request ${OUTCOME.request.id}'s spec, on record`,
    );
    assertStringIncludes(refused.message, "the draft's record");
    assertStringIncludes(refused.message, "holds version 1");
    assertStringIncludes(refused.message, "this is version 2");
    assertEquals(ctx.store.get(NAME), draft);
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name).sort(),
      ["outcome-spec.v1.json"],
    );
    // The version on record, and a newer one, are still taken.
    await run(ctx, { outcomeSpec: await at(4) });
    assertEquals(
      (ctx.store.get(NAME) as { source: { version: number } }).source.version,
      4,
    );
  });
});

Deno.test("leave=true: the build that is left is logged, by extend and by revise", async () => {
  await withApp(async (_dir, ctx) => {
    const logged: string[] = [];
    (ctx.logger as { info: unknown }).info = (
      msg: string,
      props: Record<string, unknown> = {},
    ) => logged.push(msg.replace(/\{(\w+)\}/g, (_, k) => String(props[k])));
    const left = () => logged.filter((l) => l.startsWith("Left "));
    // The first build is open: nothing says it was published.
    await model.methods.extend.execute(
      model.methods.extend.arguments.parse({
        name: NAME,
        outcomeSpec: await requestB(1),
        leave: true,
      }),
      ctx,
    );
    const why = requestsRecord(ctx).left![0].why;
    assertEquals(left(), [
      `Left ${NAME}'s build for the request it was built for, on leave=true: ${why}`,
    ]);
    // A turn that is refused leaves nothing, and logs nothing: B is open
    // and held here, so the checkout can't be turned to the first request.
    await assertRejects(
      () => run(ctx, { outcomeSpec: v2(), leave: true }),
      Error,
      "This checkout holds request",
    );
    assertEquals(left().length, 1);
    // Nor does one that leaves nothing.
    await publish(ctx);
    await run(ctx, { outcomeSpec: v2() });
    assertEquals(left().length, 1);
  });
});

// Two specs agreed under one version can't both be the request. The record
// holds one, and a checkout that holds an older version can't tell them
// apart by number, so the given spec is checked against the record.
Deno.test("revise: refuses another spec at the version on record, in a checkout that holds an older one", async () => {
  // Another agreed spec of B at a version: same id and number, another hash.
  const otherB = async (version: number) => {
    const b = JSON.parse(await requestB(version));
    b.specification.scope.out = ["Another agreement"];
    b.agreement.specHash = await outcomeSpecHash(b);
    return JSON.stringify(b);
  };
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    await run(ctx, { outcomeSpec: await requestB(3) });
    const b = `${dir}/spec/requests/${B_ID}`;
    await Deno.remove(`${b}/outcome-spec.v3.json`);
    await Deno.remove(`${b}/change-plan.v3.md`);
    const record = structuredClone(requestsRecord(ctx));
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await otherB(3) }),
      Error,
      `already has version 3 of request ${B_ID}'s spec, on record`,
    );
    assertStringIncludes(refused.message, `recorded in ${dir}`);
    assertStringIncludes(refused.message, "holds version 1");
    assertStringIncludes(refused.message, "another spec at that version");
    assertEquals(requestsRecord(ctx), record);
    assertEquals(
      [...Deno.readDirSync(b)].map((e) => e.name).sort(),
      ["change-plan.v1.md", "outcome-spec.v1.json"],
    );
    // The spec on record is still taken there: the same build, in a
    // checkout that had fallen behind.
    await run(ctx, { outcomeSpec: await requestB(3) });
    assertEquals(requestsRecord(ctx).requests[0].source.version, 3);
    assertEquals(
      [...Deno.readDirSync(b)].map((e) => e.name).sort(),
      [
        "change-plan.v1.md",
        "change-plan.v3.md",
        "outcome-spec.v1.json",
        "outcome-spec.v3.json",
      ],
    );
  });
  // The request the app was built for: the draft holds its version and hash.
  await withApp(async (dir, ctx) => {
    const at = async (version: number, out = V2.specification.scope.out) => {
      const next = structuredClone(V2);
      next.specification.version = version;
      next.specification.scope.out = out;
      next.agreement.specHash = await outcomeSpecHash(next);
      return JSON.stringify(next);
    };
    await run(ctx, { outcomeSpec: await at(3) });
    await Deno.remove(`${dir}/${A_DIR}/outcome-spec.v3.json`);
    await Deno.remove(`${dir}/${A_DIR}/change-plan.v3.md`);
    const draft = structuredClone(ctx.store.get(NAME));
    const refused = await assertRejects(
      async () => run(ctx, { outcomeSpec: await at(3, ["Another agreement"]) }),
      Error,
      `already has version 3 of request ${OUTCOME.request.id}'s spec, on record`,
    );
    assertStringIncludes(refused.message, "the draft's record");
    assertStringIncludes(refused.message, "another spec at that version");
    assertEquals(ctx.store.get(NAME), draft);
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name).sort(),
      ["outcome-spec.v1.json"],
    );
    await run(ctx, { outcomeSpec: await at(3) });
    assertEquals(
      [...Deno.readDirSync(`${dir}/${A_DIR}`)].map((e) => e.name).sort(),
      ["change-plan.v3.md", "outcome-spec.v1.json", "outcome-spec.v3.json"],
    );
  });
});

// #179: the spec on record, given again in a checkout that had fallen
// behind, is the same build: what was published of it still is.
Deno.test("revise: the spec on record, in a checkout that holds an older one, keeps what was published", async () => {
  await withApp(async (dir, ctx) => {
    await extend(ctx, await requestB(1));
    await run(ctx, { outcomeSpec: await requestB(3) });
    await publish(ctx);
    const entry =
      () => (requestsRecord(ctx).requests[0] as { published?: string });
    assertEquals(entry().published, "2026.11.10.1");
    const b = `${dir}/spec/requests/${B_ID}`;
    await Deno.remove(`${b}/outcome-spec.v3.json`);
    await Deno.remove(`${b}/change-plan.v3.md`);
    await run(ctx, { outcomeSpec: await requestB(3) });
    assertEquals(requestsRecord(ctx).requests[0].source.version, 3);
    assertEquals(entry().published, "2026.11.10.1");
  });
  // The request the app was built for: the draft's renderedAt says whether
  // it was drafted or revised since its last publish.
  await withApp(async (dir, ctx) => {
    const next = structuredClone(V2);
    next.specification.version = 3;
    next.agreement.specHash = await outcomeSpecHash(next);
    await run(ctx, { outcomeSpec: JSON.stringify(next) });
    await publish(ctx);
    const renderedAt = (ctx.store.get(NAME) as { renderedAt: string })
      .renderedAt;
    await Deno.remove(`${dir}/${A_DIR}/outcome-spec.v3.json`);
    await Deno.remove(`${dir}/${A_DIR}/change-plan.v3.md`);
    await new Promise((r) => setTimeout(r, 5));
    await run(ctx, { outcomeSpec: JSON.stringify(next) });
    const draft = ctx.store.get(NAME) as {
      renderedAt: string;
      source: { version: number };
    };
    assertEquals(draft.source.version, 3);
    assertEquals(draft.renderedAt, renderedAt);
  });
});

// puddleworks-factory#199: a revision made in another checkout is recorded
// there, so result reads it even before readiness runs again.
Deno.test("revise: records the checkout it revised in, and result reads it before readiness", async () => {
  await withApp(async (dir, ctx) => {
    const there = await Deno.realPath(
      await Deno.makeTempDir({ prefix: "factory-revise-there-" }),
    );
    try {
      await new Deno.Command("cp", { args: ["-a", `${dir}/.`, there] })
        .output();
      await run(ctx, { outcomeSpec: v2(), targetDir: there });
      const draft = ctx.store.get(NAME)! as { targetDir: string };
      assertEquals(draft.targetDir, there);
      // The old checkout no longer has the app definition; the new one does.
      const file = `${NAME}.app-definition.json`;
      await Deno.remove(`${dir}/${file}`);
      await model.methods.result.execute(
        model.methods.result.arguments.parse({
          name: NAME,
          buildRef: "revise/v2",
        }),
        ctx,
      );
      const result = ctx.store.get(`build-result-${NAME}`)!;
      assertEquals(result.appDefinition, file);
    } finally {
      await Deno.remove(there, { recursive: true });
    }
  });
});

// #233: the copy revise writes names an open question's asker by role, and
// names no participant and holds no email.
Deno.test("revise: the copy it writes names each open question's asker by role, and nobody by name", async () => {
  await withApp(async (dir, ctx) => {
    await run(ctx, {
      outcomeSpec: v2((s) => {
        (s as typeof V2).openQuestions = [
          {
            question: "Which suppliers first?",
            askedBy: "Tom Reyes",
            askedAt: "2026-10-08T09:00:00.000Z",
          },
          {
            question: "Is Friday still the day?",
            askedBy: "Sam Okafor",
            askedAt: "2026-10-08T09:05:00.000Z",
          },
        ];
      }),
    });
    const text = await Deno.readTextFile(
      `${dir}/${A_DIR}/outcome-spec.v2.json`,
    );
    const saved = JSON.parse(text);
    assertEquals(
      saved.openQuestions.map((q: { askedBy: string }) => q.askedBy),
      ["Builder", "Participant"],
    );
    assertEquals(
      [saved.request.initialDescription, saved.request.currentProcess],
      ["(on the request's page)", "(on the request's page)"],
    );
    for (
      const who of ["Priya", "Shah", "Tom Reyes", "Sam Okafor", "@example.com"]
    ) {
      assertEquals(text.includes(who), false, who);
    }
  });
});
