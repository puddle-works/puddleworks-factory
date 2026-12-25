/**
 * Tests for the draft model's `profile` method (#234): write extend's
 * starter builder profile, spec/factory.json, for an app nobody is
 * extending, list it in the draft record, and never replace one.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_profile_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { model } from "./draft.ts";
import { parseFactoryProfile } from "../contracts/factory_profile_v1.ts";
import { profileBlockers } from "../lib/profile.ts";
import {
  appCheckout,
  approved,
  cleanHistory,
  gitIn,
} from "../lib/target_testing.ts";

const APP_SPEC = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);
/** The request the app was built for. */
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
/** A later request, listed in the app spec's requests. */
const B = {
  id: "e2d6574b-9005-4253-874e-33c44647f0e5",
  url:
    "https://capture.example.com/requests/e2d6574b-9005-4253-874e-33c44647f0e5",
  version: 1,
  specHash: `sha256:${"0".repeat(64)}`,
};
const PROFILE = "spec/factory.json";

function makeContext() {
  const store = new Map<string, Record<string, unknown>>();
  const said: string[] = [];
  const say = (message: string, props: Record<string, unknown> = {}) =>
    said.push(
      message.replace(/\{(\w+)\}/g, (_, k) => String(props[k] ?? `{${k}}`)),
    );
  return {
    globalArgs: { typeScope: "@puddleworks" },
    readHistory: cleanHistory,
    logger: { debug: () => {}, info: say, warning: say },
    writeResource(_spec: string, name: string, data: Record<string, unknown>) {
      store.set(name, structuredClone(data));
      return Promise.resolve({ name });
    },
    readResource: (name: string) =>
      Promise.resolve(structuredClone(store.get(name) ?? null)),
    store,
    said,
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

/** What the store holds, as plain values, to compare before and after. */
const stored = (ctx: Ctx) => structuredClone(Object.fromEntries(ctx.store));

/**
 * An app drafted before render wrote builder profiles: rendered, then its
 * spec/factory.json removed and its draft record listing none. With
 * `outcome`, the first request's outcome spec is in spec/, as every app was
 * built before requests had folders. `requests` go in its app spec.
 */
async function withOlderApp(
  fn: (dir: string, ctx: Ctx) => Promise<void>,
  { outcome = true, requests = [] as object[] } = {},
) {
  const dir = await appCheckout(REPO, "factory-profile-");
  try {
    const ctx = makeContext();
    await model.methods.render.execute(
      model.methods.render.arguments.parse(
        await approved({ spec: APP_SPEC, targetDir: dir, repository: REPO }),
      ),
      ctx,
    );
    await Deno.remove(`${dir}/${PROFILE}`);
    const draft = ctx.store.get(NAME)!;
    draft.files = (draft.files as string[]).filter((f) => f !== PROFILE);
    const spec = JSON.parse(APP_SPEC);
    if (requests.length) spec.requests = requests;
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify(spec, null, 2) + "\n",
    );
    if (outcome) {
      await Deno.writeTextFile(
        `${dir}/spec/outcome-spec.v1.json`,
        JSON.stringify(A),
      );
    }
    ctx.said.length = 0;
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const run = (ctx: Ctx, args: object = {}) =>
  model.methods.profile.execute(
    model.methods.profile.arguments.parse({ name: NAME, ...args }),
    ctx,
  );

const listed = (ctx: Ctx) =>
  (ctx.store.get(NAME)!.files as string[]).includes(PROFILE);

Deno.test("profile: an app with no profile gets extend's starter, which parses, and its draft record lists it", async () => {
  await withOlderApp(async (dir, ctx) => {
    const before = await snapshot(dir);
    await run(ctx);
    const after = await snapshot(dir);
    // Only the profile is written: the app's code, tests and docs are not.
    assertEquals(
      Object.keys(after).sort(),
      [...Object.keys(before), PROFILE].sort(),
    );
    for (const [path, text] of Object.entries(before)) {
      assertEquals(after[path], text, path);
    }
    const parsed = parseFactoryProfile(JSON.parse(after[PROFILE]));
    assertEquals(parsed.ok, true);
    if (!parsed.ok) return;
    assertEquals(parsed.profile.extension, `@puddleworks/${NAME}`);
    assertEquals(parsed.profile.methods.length, 1);
    assertEquals(parsed.profile.methods[0].serves, [A_ID]);
    assertEquals(
      parsed.profile.methods[0].model,
      `extensions/models/${NAME.replaceAll("-", "_")}.ts`,
    );
    // Readiness requires it from now on, as for one extend wrote (Y337).
    assertEquals(listed(ctx), true);
    // No request is recorded: profile builds nothing. The build in hand is
    // open (never published), and profile doesn't check that (Y358 a).
    assertEquals(ctx.store.has(`requests-${NAME}`), false);
    assertStringIncludes(ctx.said.join("\n"), `Wrote a starter ${PROFILE}`);
  });
});

Deno.test("profile: a usable profile is kept, and nothing is written or recorded", async () => {
  await withOlderApp(async (dir, ctx) => {
    // The builder's own, already listed, as render lists one.
    const first = await run(ctx);
    assertEquals(listed(ctx), true);
    const mine = JSON.parse(await Deno.readTextFile(`${dir}/${PROFILE}`));
    mine.invariants = [{ id: "NO-WRITE", text: "Never edit the vault" }];
    await Deno.writeTextFile(`${dir}/${PROFILE}`, JSON.stringify(mine));
    const before = await snapshot(dir);
    const records = stored(ctx);
    ctx.said.length = 0;
    const second = await run(ctx);
    assertEquals(await snapshot(dir), before);
    assertEquals(stored(ctx), records);
    assertEquals(second.dataHandles, []);
    assertEquals(first.dataHandles.length > 0, true);
    const said = ctx.said.join("\n");
    assertStringIncludes(
      said,
      `${NAME} already has a usable ${PROFILE}, so profile kept it as it is`,
    );
    assertEquals(said.includes("readiness will name"), false);
  });
});

// Y356 a (review H2): a usable profile that passes readiness but that the
// draft record doesn't list, such as one the builder added by hand to an app
// drafted before render wrote profiles, is kept, and the record stays as it
// is.
Deno.test("profile: a usable profile the draft record doesn't list is kept, and the record is left unlisted", async () => {
  await withOlderApp(async (dir, ctx) => {
    await run(ctx);
    const draft = ctx.store.get(NAME)!;
    draft.files = (draft.files as string[]).filter((f) => f !== PROFILE);
    // Readiness's own check passes it, so this isn't Y355's case.
    const files = [];
    for (
      const path of [PROFILE, "spec/app-spec.json", "spec/outcome-spec.v1.json"]
    ) {
      files.push({ path, text: await Deno.readTextFile(`${dir}/${path}`) });
    }
    assertEquals(await profileBlockers(dir, files), {
      blockers: [],
      missing: false,
    });
    const before = await snapshot(dir);
    const records = stored(ctx);
    ctx.said.length = 0;
    const done = await run(ctx);
    assertEquals(done.dataHandles, []);
    assertEquals(await snapshot(dir), before);
    assertEquals(stored(ctx), records);
    assertEquals(listed(ctx), false);
    const said = ctx.said.join("\n");
    assertStringIncludes(
      said,
      `${NAME} already has a usable ${PROFILE}, so profile kept it as it is`,
    );
    assertEquals(said.includes("readiness will name"), false);
  });
});

// Y354 a: serves is every outcome spec's request in the checkout, which is
// what readiness checks, and every request in the app spec; not only the
// request of the newest outcome spec.
Deno.test("profile: the starter serves every outcome spec's request and every request in the app spec", async () => {
  await withOlderApp(async (dir, ctx) => {
    // Request B, revised to version 2, is the newest outcome spec here.
    await Deno.mkdir(`${dir}/spec/requests/${B.id}`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/requests/${B.id}/outcome-spec.v2.json`,
      JSON.stringify({ request: { id: B.id }, specification: { version: 2 } }),
    );
    await run(ctx);
    const profile = JSON.parse(await Deno.readTextFile(`${dir}/${PROFILE}`));
    assertEquals(
      [...profile.methods[0].serves].sort(),
      [A_ID, B.id].sort(),
    );
  }, { requests: [{ ...B, version: 2 }] });
});

// Y355 a: one that parses but that readiness blocks is the builder's to fix.
// Y356 a: one the record doesn't list is kept unlisted.
Deno.test("profile: a profile that parses but that readiness blocks is kept, unlisted, and readiness is named", async () => {
  await withOlderApp(async (dir, ctx) => {
    await run(ctx);
    const mine = JSON.parse(await Deno.readTextFile(`${dir}/${PROFILE}`));
    mine.methods[0].serves = []; // request A is in no method's serves
    await Deno.writeTextFile(`${dir}/${PROFILE}`, JSON.stringify(mine));
    const draft = ctx.store.get(NAME)!;
    draft.files = (draft.files as string[]).filter((f) => f !== PROFILE);
    const before = await snapshot(dir);
    const records = stored(ctx);
    ctx.said.length = 0;
    const done = await run(ctx);
    assertEquals(done.dataHandles, []);
    assertEquals(await snapshot(dir), before);
    assertEquals(stored(ctx), records);
    assertEquals(listed(ctx), false);
    const said = ctx.said.join("\n");
    assertStringIncludes(said, "so profile kept it as it is");
    assertStringIncludes(said, "readiness will name what to fix");
  });
});

// Y357 a: adopt=true is the user's yes to adopting, so the app is adopted
// even when its profile is already there, which is kept.
Deno.test("profile: adopting an app whose profile is there adopts it and keeps the profile", async () => {
  await withOlderApp(async (dir, ctx) => {
    await run(ctx);
    const text = await Deno.readTextFile(`${dir}/${PROFILE}`);
    const other = makeContext(); // another swamp repo: nothing recorded
    await run(other, { adopt: true, targetDir: dir });
    assertEquals(await Deno.readTextFile(`${dir}/${PROFILE}`), text);
    const draft = other.store.get(NAME)! as { adopted?: unknown };
    assertEquals(draft.adopted !== undefined, true);
    // Y356 a: profile didn't write it, so the record doesn't list it.
    assertEquals(listed(other), false);
    assertStringIncludes(
      other.said.join("\n"),
      `${NAME} already has a usable ${PROFILE}, so profile kept it as it is`,
    );
    assertStringIncludes(other.said.join("\n"), `Adopted ${NAME}`);
  });
});

// Y353 a: a profile that is there but isn't usable is refused with
// readiness's own reason, and nothing is written or recorded.
Deno.test("profile: a folder, a symlink, a file that isn't JSON or one that isn't factory-profile/v1 is refused with readiness's reason", async () => {
  let notJson = "";
  try {
    JSON.parse("{ not json");
  } catch (e) {
    notJson = (e as Error).message;
  }
  const notV1 = { apiVersion: "puddleworks.dev/factory-profile/v0" };
  const notV1Problems = (() => {
    const parsed = parseFactoryProfile(notV1);
    return parsed.ok ? [] : parsed.problems;
  })();
  assertEquals(notV1Problems.length > 0, true);
  const shapes: Array<
    [string, (path: string, dir: string) => Promise<void>, string[]]
  > = [
    ["a folder", async (path) => {
      await Deno.mkdir(path);
      await Deno.writeTextFile(`${path}/kept.txt`, "kept\n");
    }, [`${PROFILE} is a folder: the profile must be a JSON file.`]],
    ["a symlink", async (path, dir) => {
      await Deno.writeTextFile(`${dir}/elsewhere.json`, "{}\n");
      await Deno.symlink(`${dir}/elsewhere.json`, path);
    }, [
      `${PROFILE} is there but wasn't read (a symlink, binary or over 512 KB).`,
    ]],
    ["not JSON", (path) => Deno.writeTextFile(path, "{ not json"), [
      `${PROFILE} is not JSON: ${notJson}.`,
    ]],
    [
      "not factory-profile/v1",
      (path) => Deno.writeTextFile(path, JSON.stringify(notV1)),
      notV1Problems.map((p) => `${PROFILE}: ${p}`),
    ],
  ];
  for (const [shape, make, reasons] of shapes) {
    await withOlderApp(async (dir, ctx) => {
      await make(`${dir}/${PROFILE}`, dir);
      const before = await snapshot(dir);
      const records = stored(ctx);
      const e = await assertRejects(() => run(ctx), Error);
      for (const reason of reasons) {
        assertStringIncludes(e.message, reason, shape);
      }
      assertStringIncludes(e.message, "Nothing was written", shape);
      assertEquals(await snapshot(dir), before, shape);
      assertEquals(stored(ctx), records, shape);
      assertEquals(listed(ctx), false, shape);
      if (shape === "a symlink") {
        assertEquals((await Deno.lstat(`${dir}/${PROFILE}`)).isSymlink, true);
      }
    });
  }
});

// Y352 a: an app this model never drafted is refused unless adopt=true.
Deno.test("profile: an app with no draft record is refused without adopt=true, and adopting it needs targetDir", async () => {
  await withOlderApp(async (dir) => {
    const ctx = makeContext(); // another swamp repo: nothing recorded
    const before = await snapshot(dir);
    const refused = await assertRejects(
      () => run(ctx, { targetDir: dir }),
      Error,
      "adopt=true",
    );
    assertStringIncludes(refused.message, `No draft of "${NAME}"`);
    assertStringIncludes(refused.message, "run profile again");
    await assertRejects(() => run(ctx, { adopt: true }), Error, "targetDir");
    assertEquals(ctx.store.size, 0);
    assertEquals(await snapshot(dir), before);
  });
});

// Y352 a: adopted as extend adopts (ADR 0025), then the starter. Its serves
// is the outcome spec's request and every request in the app spec; with no
// outcome spec, the app spec's requests alone.
Deno.test("profile: adopt=true adopts the app, then writes the starter serving its requests", async () => {
  for (const outcome of [true, false]) {
    await withOlderApp(async (dir) => {
      const ctx = makeContext();
      await run(ctx, { adopt: true, targetDir: dir });
      const draft = ctx.store.get(NAME)! as Record<string, unknown> & {
        adopted?: { from: object };
      };
      assertEquals(draft.adopted !== undefined, true);
      assertEquals(draft.targetDir, dir);
      assertEquals(draft.repository, REPO);
      assertEquals(draft.files, [PROFILE]);
      const parsed = parseFactoryProfile(
        JSON.parse(await Deno.readTextFile(`${dir}/${PROFILE}`)),
      );
      assertEquals(parsed.ok, true);
      if (!parsed.ok) return;
      assertEquals(
        parsed.profile.methods[0].serves,
        outcome ? [A_ID, B.id] : [B.id],
      );
      assertEquals(ctx.store.has(`requests-${NAME}`), false);
    }, { outcome, requests: [B] });
  }
});

Deno.test("profile: adopting an app with no app spec writes the starter app spec, no profile, and stops", async () => {
  await withOlderApp(async (dir) => {
    const ctx = makeContext();
    await Deno.remove(`${dir}/spec/app-spec.json`);
    const e = await assertRejects(
      () => run(ctx, { adopt: true, targetDir: dir }),
      Error,
      "starter",
    );
    assertStringIncludes(e.message, "run profile again with adopt=true");
    assertStringIncludes(e.message, "Nothing was recorded");
    const starter = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/app-spec.json`),
    );
    assertEquals(typeof starter.starter, "string");
    assertStringIncludes(starter.starter, "Written by profile");
    await assertRejects(() => Deno.lstat(`${dir}/${PROFILE}`));
    assertEquals(ctx.store.size, 0);
  }, { outcome: false });
});

// Y361 a (review H1): a spec/factory.json that appears after the check, and
// before the starter is written, is never replaced.
Deno.test("profile: a profile that appears while it runs is left as it is, and nothing is written", async () => {
  await withOlderApp(async (dir, ctx) => {
    const planted = "planted while profile ran\n";
    const mkdir = Deno.mkdir.bind(Deno);
    // The starter's folder is made just before the write: plant one there.
    const made = stub(
      Deno,
      "mkdir",
      async (path: string | URL, options?: Deno.MkdirOptions) => {
        await mkdir(path, options);
        if (String(path) === `${dir}/spec`) {
          await Deno.writeTextFile(`${dir}/${PROFILE}`, planted);
        }
      },
    );
    const records = stored(ctx);
    try {
      const e = await assertRejects(() => run(ctx), Error);
      assertEquals(
        e.message,
        "spec/factory.json appeared while profile was running; nothing was " +
          "written, run profile again.",
      );
    } finally {
      made.restore();
    }
    assertEquals(made.calls.length > 0, true);
    assertEquals(await Deno.readTextFile(`${dir}/${PROFILE}`), planted);
    assertEquals(stored(ctx), records);
    assertEquals(listed(ctx), false);
  });
});

// Review J1: the starter's path is checked before it is written, so a spec/
// that is a symlink can't take it outside the checkout.
Deno.test("profile: a spec folder that is a symlink out of the checkout is refused, and nothing is written there", async () => {
  await withOlderApp(async (dir, ctx) => {
    const outside = await Deno.realPath(
      await Deno.makeTempDir({ prefix: "factory-profile-outside-" }),
    );
    try {
      // The app's spec files, moved out and linked back as spec/.
      await Deno.rename(`${dir}/spec`, `${outside}/spec`);
      await Deno.symlink(`${outside}/spec`, `${dir}/spec`);
      const there = await snapshot(outside);
      const records = stored(ctx);
      const e = await assertRejects(() => run(ctx), Error);
      assertEquals(
        e.message,
        `spec in the checkout is a symlink, so writing ${PROFILE} could ` +
          "land outside it. Nothing was written.",
      );
      assertEquals(await snapshot(outside), there);
      await assertRejects(() => Deno.lstat(`${outside}/${PROFILE}`));
      assertEquals((await Deno.lstat(`${dir}/spec`)).isSymlink, true);
      assertEquals(stored(ctx), records);
      assertEquals(listed(ctx), false);
    } finally {
      await Deno.remove(`${dir}/spec`);
      await Deno.remove(outside, { recursive: true });
    }
  });
});

// Review H3: an app spec no starter can be made from is refused by its path
// in the checkout, never the checkout's own path.
Deno.test("profile: an app spec that isn't valid is refused without the checkout's path, writing nothing", async () => {
  await withOlderApp(async (dir, ctx) => {
    await Deno.writeTextFile(
      `${dir}/spec/app-spec.json`,
      JSON.stringify({ name: NAME }),
    );
    const before = await snapshot(dir);
    const records = stored(ctx);
    const e = await assertRejects(() => run(ctx), Error);
    assertEquals(
      e.message.startsWith(
        "spec/app-spec.json is not a valid app spec, so no starter can be " +
          "made from it. Nothing was written:\n- ",
      ),
      true,
      e.message,
    );
    assertEquals(e.message.includes(dir), false);
    assertEquals(await snapshot(dir), before);
    assertEquals(stored(ctx), records);
  });
});

// #220 and #236: the checkout is checked as the other methods check it,
// before anything is written.
Deno.test("profile: a checkout of another repo, or with a folder at manifest.yaml, is refused before anything is written", async () => {
  for (const problem of ["origin", "manifest folder"]) {
    await withOlderApp(async (dir, ctx) => {
      if (problem === "origin") {
        await gitIn(
          dir,
          "remote",
          "set-url",
          "origin",
          "https://github.com/example/another-app",
        );
      } else {
        await Deno.remove(`${dir}/manifest.yaml`);
        await Deno.mkdir(`${dir}/manifest.yaml`);
        await Deno.writeTextFile(`${dir}/manifest.yaml/kept.txt`, "kept\n");
      }
      const before = await snapshot(dir);
      const records = stored(ctx);
      const e = await assertRejects(() => run(ctx), Error);
      if (problem === "manifest folder") {
        assertEquals(
          e.message,
          "manifest.yaml is a folder in the checkout, where the app's " +
            "manifest goes. Move it out of the way, then run this again. " +
            "Nothing was written.",
        );
      } else {
        assertStringIncludes(e.message, "another-app");
      }
      assertEquals(await snapshot(dir), before, problem);
      assertEquals(stored(ctx), records, problem);
    });
  }
});

// Review F1 (#231), as for extend: swamp keeps the name latest, so adoption
// refuses it before anything is written.
Deno.test("profile: adopting an app named latest is refused before anything is written", async () => {
  await withOlderApp(async (dir) => {
    const ctx = makeContext();
    const before = await snapshot(dir);
    const e = await assertRejects(
      () =>
        model.methods.profile.execute(
          model.methods.profile.arguments.parse({
            name: "latest",
            adopt: true,
            targetDir: dir,
          }),
          ctx,
        ),
      Error,
      "Nothing was written",
    );
    assertStringIncludes(e.message, "latest");
    assertEquals(ctx.store.size, 0);
    assertEquals(await snapshot(dir), before);
  });
});
