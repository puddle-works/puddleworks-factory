/**
 * Tests for the draft model's `publication` method (ADR-004 item 2): every
 * package is pushed private first, and made public afterwards, only on the
 * decision and a person's yes, then checked from outside.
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
import { appCheckout, approved } from "../lib/target_testing.ts";

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);
const REPO = "https://github.com/example/obsidian-puddle-scanner";
const NAME = "obsidian-puddle-scanner";
const PKG = `@puddleworks/${NAME}`;

/** swamp's registry, as `extension visibility` reads and sets it. */
function context(registry: { visibility: "public" | "private" }) {
  const store = new Map<string, Record<string, unknown>>();
  const calls: string[][] = [];
  return {
    globalArgs: { typeScope: "@puddleworks" },
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(_s: string, name: string, data: Record<string, unknown>) {
      store.set(name, data);
      return Promise.resolve({ name });
    },
    readResource: (name: string) => Promise.resolve(store.get(name) ?? null),
    runSwamp: (args: string[]) => {
      calls.push(args);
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
  };
}

async function withDraft(
  registry: { visibility: "public" | "private" },
  /** What the registry API answers someone who isn't signed in. */
  status: () => number,
  fn: (ctx: ReturnType<typeof context>, fetched: string[]) => Promise<void>,
) {
  const dir = await appCheckout(REPO, "factory-publication-");
  const fetched: string[] = [];
  using _fetch = stub(io, "fetch", (url, init) => {
    fetched.push(`${url} ${JSON.stringify(init ?? {})}`);
    return Promise.resolve(new Response("{}", { status: status() }));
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
    await fn(ctx, fetched);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const run = (ctx: ReturnType<typeof context>, args: object) =>
  model.methods.publication.execute(
    model.methods.publication.arguments.parse({ name: NAME, ...args }),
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
