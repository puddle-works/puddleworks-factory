/**
 * Tests for the gate model: its settings and arguments, that `check` records
 * one answer per app, and what `latest` answers.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/gate_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertObjectMatch,
  assertRejects,
} from "jsr:@std/assert@1.0.19";
import { model } from "./gate.ts";
import { model as draftModel } from "./draft.ts";
import type { GateTools } from "../lib/gate.ts";

const COMMIT = "a".repeat(40);
const none = () => Promise.resolve({ code: 1, stdout: "", stderr: "broke" });
const TOOLS: GateTools = {
  swamp: none,
  gh: none,
  git: () => none,
  main: () => Promise.resolve({ error: "broke" }),
  now: () => new Date("2026-12-26T12:00:00Z"),
};

function makeContext(globals: Record<string, unknown> = {}) {
  const store = new Map<string, Record<string, unknown>>();
  const asked: string[] = [];
  return {
    store,
    asked,
    globalArgs: model.globalArguments.parse(globals),
    repoDir: "/work/desk",
    logger: { info: () => {} },
    writeResource(_spec: string, name: string, data: Record<string, unknown>) {
      store.set(name, structuredClone(data));
      return Promise.resolve({ name });
    },
    readResource: (name: string) =>
      Promise.resolve(structuredClone(store.get(name) ?? null)),
    tools: {
      ...TOOLS,
      swamp: (_args: string[], cwd: string) => {
        asked.push(cwd);
        return none();
      },
    } as GateTools,
  };
}

const check = (ctx: ReturnType<typeof makeContext>, args = {}) =>
  model.methods.check.execute(
    model.methods.check.arguments.parse({
      app: "widgets",
      commit: COMMIT,
      ...args,
    }),
    ctx,
  );
const latest = async (ctx: ReturnType<typeof makeContext>, app: string) => {
  await model.methods.latest.execute(
    model.methods.latest.arguments.parse({ app }),
    ctx,
  );
  return ctx.store.get("answer") as { items: Array<{ line: string }> };
};

Deno.test("gate model: its type, version and methods", () => {
  assertEquals(model.type, "@puddleworks/puddleworks-factory/gate");
  assertEquals(model.version, draftModel.version);
  assertEquals(Object.keys(model.methods), ["check", "latest"]);
});

Deno.test("gate model: the build records are in its own repo unless factoryRepo says where", async () => {
  const own = makeContext();
  await check(own);
  assertEquals(new Set(own.asked), new Set(["/work/desk"]));
  const other = makeContext({ factoryRepo: "/work/builder/" });
  await check(other);
  assertEquals(new Set(other.asked), new Set(["/work/builder"]));
  const home = makeContext({ factoryRepo: "~/builder" });
  await check(home);
  assertEquals(
    new Set(home.asked),
    new Set([`${Deno.env.get("HOME")}/builder`]),
  );
});

Deno.test("gate model: a relative factoryRepo is refused", async () => {
  await assertRejects(
    () => check(makeContext({ factoryRepo: "builder" })),
    Error,
    "absolute",
  );
});

Deno.test("gate model: check takes a whole commit, and a blank or 0 input as not given", () => {
  const args = model.methods.check.arguments;
  assertObjectMatch(
    args.parse({
      app: "widgets",
      commit: COMMIT,
      targetDir: "",
      review: "",
      pullRequest: "",
      captureNumber: 0,
      decision: "",
      privateReason: "",
      privateUntil: "",
      publicWhen: "",
      namesFile: "",
    }),
    {
      app: "widgets",
      commit: COMMIT,
      targetDir: undefined,
      review: undefined,
      pullRequest: undefined,
      captureNumber: undefined,
      decision: undefined,
      privateReason: undefined,
      privateUntil: undefined,
      publicWhen: undefined,
      namesFile: undefined,
    },
  );
  assertEquals(
    args.parse({ app: "a", commit: COMMIT, captureNumber: "312" })
      .captureNumber,
    312,
  );
  for (
    const bad of [
      { app: "widgets", commit: "a".repeat(12) },
      { app: 'x" || true || "', commit: COMMIT },
      { app: "widgets", commit: COMMIT, targetDir: "relative" },
      { app: "widgets", commit: COMMIT, captureNumber: -1 },
      { app: "widgets", commit: COMMIT, decision: "maybe" },
    ]
  ) assertEquals(args.safeParse(bad).success, false, JSON.stringify(bad));
});

Deno.test("gate model AC5: latest answers the last record for that app, and its blockers", async () => {
  const ctx = makeContext();
  await check(ctx);
  assertEquals([...ctx.store.keys()], ["gate-widgets"]);
  const { items } = await latest(ctx, "widgets");
  assertEquals(items[0].line.startsWith("widgets is blocked ("), true);
  const { blockers } = ctx.store.get("gate-widgets") as { blockers: string[] };
  assertEquals(blockers.length > 0, true);
  assertEquals(
    items.slice(1, 1 + blockers.length).map((i) => i.line),
    blockers.map((b) => `- ${b}`),
  );
  await check(ctx, { commit: "b".repeat(40) });
  const again = await latest(ctx, "widgets");
  assertEquals(again.items[0].line.includes("b".repeat(40)), true);
  // A phrase is matched in any case.
  assertEquals((await latest(ctx, "Widgets")).items.length > 0, true);
});

Deno.test("gate model AC5: latest gives no lines for an app never checked", async () => {
  const ctx = makeContext();
  await check(ctx);
  assertEquals((await latest(ctx, "gadgets")).items, []);
});

Deno.test("gate model: latest runs no program", async () => {
  const ctx = makeContext();
  await latest(ctx, "widgets");
  assertEquals(ctx.asked, []);
});
