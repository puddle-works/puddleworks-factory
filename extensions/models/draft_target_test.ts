// render writes only into the root of a checkout of the approved app repo
// (#48), and only from the spec a person approved (#51). Every refusal writes
// no file and no resource.
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { model } from "./draft.ts";
import {
  appCheckout,
  approved,
  cleanHistory,
  gitCheckout,
  gitIn,
  makeFifo,
  NAMES_FILE,
  settlesWithin,
} from "../lib/target_testing.ts";
import { fakeSwamp, passingTests } from "../lib/evidence_testing.ts";

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);
const REPO = "https://github.com/example/obsidian-puddle-scanner";
const AMP_REPO = "https://ampcode.com/@puddleworks/behavior-upgrade-check";

function makeContext() {
  const writes: string[] = [];
  const store = new Map<string, Record<string, unknown>>();
  return {
    globalArgs: { typeScope: "@puddleworks" },
    readHistory: cleanHistory,
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(_spec: string, name: string, data: Record<string, unknown>) {
      writes.push(name);
      store.set(name, data);
      return Promise.resolve({ name });
    },
    readResource(name: string) {
      return Promise.resolve(store.get(name) ?? null);
    },
    runSwamp: fakeSwamp,
    runTests: passingTests,
    writes,
    store,
  };
}

const render = async (
  targetDir: string,
  over: Record<string, unknown> = {},
  ctx = makeContext(),
) =>
  model.methods.render.execute(
    model.methods.render.arguments.parse(
      await approved({
        spec: EXAMPLE_TEXT,
        targetDir,
        repository: REPO,
        ...over,
      }),
    ),
    ctx,
  );

/** Every file under dir, relative to it. */
async function filesIn(dir: string): Promise<string[]> {
  const out: string[] = [];
  const walk = async (d: string, at: string) => {
    for await (const e of Deno.readDir(d)) {
      const rel = at ? `${at}/${e.name}` : e.name;
      if (e.isDirectory) await walk(`${d}/${e.name}`, rel);
      else out.push(rel);
    }
  };
  await walk(dir, "");
  return out.sort();
}

/** Expect render to refuse, saying `says`, and leave `watch` unchanged. */
async function refuses(
  targetDir: string,
  says: string,
  watch: string,
  over: Record<string, unknown> = {},
) {
  const before = await filesIn(watch);
  const ctx = makeContext();
  await assertRejects(() => render(targetDir, over, ctx), Error, says);
  assertEquals(ctx.writes, []);
  assertEquals(await filesIn(watch), before);
}

Deno.test("target: a checkout of the app repo is accepted, on the branch asked for", async () => {
  const dir = await appCheckout(REPO, "app-repo-", "draft/obsidian");
  try {
    const ctx = makeContext();
    await render(dir, { branch: "draft/obsidian" }, ctx);
    assertEquals(ctx.writes, ["obsidian-puddle-scanner"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// sha256sum docs/contracts/app-spec.v1.example.json, taken outside the code.
const EXAMPLE_SHA256 =
  "c1b544cdd463bdbe74e6f93f1dfa88d67e39588ffb724c36e5082c2d1251cc8c";

Deno.test("target: the spec file a person approved renders; the same file edited after does not", async () => {
  const dir = await appCheckout(REPO);
  const specDir = await Deno.makeTempDir();
  const spec = `${specDir}/app-spec.json`;
  try {
    await Deno.writeTextFile(spec, EXAMPLE_TEXT);
    const ctx = makeContext();
    await render(dir, { spec, specDigest: EXAMPLE_SHA256 }, ctx);
    assertEquals(ctx.writes, ["obsidian-puddle-scanner"]);

    const fresh = await appCheckout(REPO);
    try {
      await Deno.writeTextFile(
        spec,
        EXAMPLE_TEXT.replace("Obsidian", "Obsidian "),
      );
      await refuses(fresh, "has changed since it was approved", fresh, {
        spec,
        specDigest: EXAMPLE_SHA256,
      });
    } finally {
      await Deno.remove(fresh, { recursive: true });
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(specDir, { recursive: true });
  }
});

Deno.test("target: render needs the approved spec's SHA-256, and says how to get it", () => {
  for (const specDigest of [undefined, ""]) {
    const parsed = model.methods.render.arguments.safeParse({
      spec: EXAMPLE_TEXT,
      targetDir: "/tmp/app",
      repository: REPO,
      specDigest,
    });
    assertEquals(parsed.success, false, String(specDigest));
    assertStringIncludes(parsed.error!.message, "specDigest");
    assertStringIncludes(parsed.error!.message, "sha256sum");
  }
});

Deno.test("target: the Factory's own checkout is refused", async () => {
  const dir = await appCheckout(REPO);
  try {
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      'manifestVersion: 1\nname: "@puddleworks/puddleworks-factory"\n',
    );
    await refuses(dir, "the Factory's own checkout", dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// #238: a symlink to a regular file is read through, so a manifest.yaml
// that links to the Factory's manifest still marks the Factory's checkout.
Deno.test("target: the Factory's checkout is refused when its manifest.yaml is a symlink to the manifest", async () => {
  const dir = await appCheckout(REPO);
  try {
    await Deno.writeTextFile(
      `${dir}/factory-manifest.yaml`,
      'manifestVersion: 1\nname: "@puddleworks/puddleworks-factory"\n',
    );
    await Deno.symlink("factory-manifest.yaml", `${dir}/manifest.yaml`);
    await refuses(dir, "the Factory's own checkout", dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: a checkout inside the Factory's checkout is refused", async () => {
  const factory = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-" }),
  );
  try {
    await Deno.writeTextFile(
      `${factory}/manifest.yaml`,
      'name: "@puddleworks/puddleworks-factory"\n',
    );
    const inner = await appCheckout(REPO);
    const nested = `${factory}/apps`;
    await Deno.rename(inner, nested);
    await refuses(nested, "inside the Factory's checkout", factory);
  } finally {
    await Deno.remove(factory, { recursive: true });
  }
});

// #236: a folder where the manifest goes is refused in plain words, naming
// the file and no machine path, and nothing is written.
Deno.test("target: a folder at manifest.yaml is refused plainly, and nothing is written", async () => {
  const dir = await appCheckout(REPO);
  try {
    await Deno.mkdir(`${dir}/manifest.yaml`);
    await Deno.writeTextFile(`${dir}/manifest.yaml/kept.txt`, "kept\n");
    const ctx = makeContext();
    const before = await filesIn(dir);
    const e = await assertRejects(() => render(dir, {}, ctx), Error);
    assertEquals(
      e.message,
      "manifest.yaml is a folder in the checkout, where the app's manifest " +
        "goes. Move it out of the way, then run this again. Nothing was " +
        "written.",
    );
    assertEquals(e.message.includes(dir), false);
    assertEquals(ctx.writes, []);
    assertEquals(await filesIn(dir), before);
    assertEquals((await Deno.stat(`${dir}/manifest.yaml`)).isDirectory, true);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// Above the checkout, a folder of that name is no Factory checkout either.
Deno.test("target: a folder named manifest.yaml above the checkout doesn't stop render", async () => {
  const outer = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "outer-" }),
  );
  try {
    await Deno.mkdir(`${outer}/manifest.yaml`);
    const nested = `${outer}/apps`;
    await Deno.rename(await appCheckout(REPO), nested);
    const ctx = makeContext();
    await render(nested, {}, ctx);
    assertEquals(ctx.writes, ["obsidian-puddle-scanner"]);
  } finally {
    await Deno.remove(outer, { recursive: true });
  }
});

// #238: anything else at manifest.yaml that isn't a regular file is refused
// in plain words before anything reads it, and nothing is written. A named
// pipe would otherwise keep render waiting for ever.
Deno.test("target: a named pipe, a symlink loop or an unreadable file at manifest.yaml is refused plainly", async () => {
  const cases: Array<
    [string, (path: string) => Promise<void>, string]
  > = [
    ["a named pipe", makeFifo, "isn't a regular file"],
    [
      "a symlink loop",
      (path) => Deno.symlink("manifest.yaml", path),
      "isn't a regular file",
    ],
    [
      "a symlink to nothing",
      (path) => Deno.symlink("nowhere.yaml", path),
      "isn't a regular file",
    ],
  ];
  // Root reads a file whatever its mode says.
  if (Deno.uid() !== 0) {
    cases.push([
      "an unreadable file",
      async (path) => {
        await Deno.writeTextFile(path, "name: x\n");
        await Deno.chmod(path, 0o000);
      },
      "can't be read",
    ]);
  }
  for (const [what, make, says] of cases) {
    const dir = await appCheckout(REPO);
    try {
      await make(`${dir}/manifest.yaml`);
      const ctx = makeContext();
      const before = await filesIn(dir);
      const e = await settlesWithin(
        assertRejects(() => render(dir, {}, ctx), Error),
        `${dir}/manifest.yaml`,
      );
      assertStringIncludes(e.message, `manifest.yaml in the checkout ${says}`);
      assertStringIncludes(e.message, "Nothing was written.");
      assertEquals(e.message.includes(dir), false, what);
      assertEquals(e.message.includes("os error"), false, what);
      assertEquals(ctx.writes, [], what);
      assertEquals(await filesIn(dir), before, what);
    } finally {
      await Deno.chmod(`${dir}/manifest.yaml`, 0o644).catch(() => {});
      await Deno.remove(dir, { recursive: true });
    }
  }
});

// Above the checkout, anything that isn't a regular file is no Factory
// checkout, and isn't read; an unreadable regular file can't be shown not to
// be the Factory's, so it is refused, naming how far up it is and no path.
Deno.test("target: above the checkout, a named pipe at manifest.yaml is passed over and an unreadable one refused plainly", async () => {
  const outer = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "outer-" }),
  );
  try {
    const nested = `${outer}/apps`;
    await Deno.rename(await appCheckout(REPO), nested);
    await makeFifo(`${outer}/manifest.yaml`);
    const ctx = makeContext();
    await settlesWithin(render(nested, {}, ctx), `${outer}/manifest.yaml`);
    assertEquals(ctx.writes, ["obsidian-puddle-scanner"]);
    if (Deno.uid() !== 0) {
      await Deno.remove(`${outer}/manifest.yaml`);
      await Deno.writeTextFile(`${outer}/manifest.yaml`, "name: x\n");
      await Deno.chmod(`${outer}/manifest.yaml`, 0o000);
      const again = makeContext();
      const e = await assertRejects(
        () => render(nested, { overwrite: true }, again),
        Error,
      );
      assertEquals(
        e.message,
        "The manifest.yaml 1 folder above the checkout can't be read, so " +
          "the checkout can't be shown to be outside the Factory's own " +
          "checkout. Let this user read it, or move it, then run this " +
          "again. Nothing was written.",
      );
      assertEquals(again.writes, []);
    }
  } finally {
    await Deno.chmod(`${outer}/manifest.yaml`, 0o644).catch(() => {});
    await Deno.remove(outer, { recursive: true });
  }
});

Deno.test("target: a checkout whose origin is the Factory's repo is refused", async () => {
  const dir = await appCheckout(
    "https://github.com/puddle-works/puddleworks-factory",
  );
  try {
    await refuses(dir, "the Factory's own repo", dir, {
      repository: "https://github.com/puddle-works/puddleworks-factory",
    });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: a checkout of another repo is refused", async () => {
  const dir = await appCheckout("git@github.com:example/something-else");
  try {
    await refuses(dir, "example/something-else, not example/obsidian", dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: an ssh origin of the same repo is accepted", async () => {
  const dir = await appCheckout(
    "git@github.com:Example/obsidian-puddle-scanner",
  );
  try {
    await render(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: render and result use the approved Amp repository", async () => {
  const dir = await appCheckout(AMP_REPO);
  try {
    const ctx = makeContext();
    const source = {
      url: "https://example.com/requests/19",
      version: 1,
      specHash: "abc123",
    };
    await render(dir, {
      repository: AMP_REPO,
      spec: JSON.stringify({ ...JSON.parse(EXAMPLE_TEXT), source }),
    }, ctx);
    await model.methods.visibility.execute(
      model.methods.visibility.arguments.parse({
        name: "obsidian-puddle-scanner",
        quality: 100,
        repoVisibility: "unknown",
      }),
      ctx,
    );
    const visibility = ctx.store.get("visibility-obsidian-puddle-scanner")!;
    const repoCheck =
      (visibility.checks as Array<{ id: string; ok: boolean; detail: string }>)
        .find(
          (check) => check.id === "repo-visibility",
        )!;
    assertEquals(repoCheck.ok, false);
    assertStringIncludes(repoCheck.detail, "not checked");
    await model.methods.readiness.execute(
      model.methods.readiness.arguments.parse({
        name: "obsidian-puddle-scanner",
        review: "review.json",
      }),
      ctx,
    );
    assertEquals(ctx.store.has("readiness-obsidian-puddle-scanner"), true);
    // cbfc6d1 review F6: no PR or push to main delivers an Amp build.
    for (
      const delivery of [
        { pullRequest: "https://github.com/example/app/pull/1" },
        {
          pushedCommit: `https://github.com/example/app/commit/${
            "a".repeat(40)
          }`,
        },
      ]
    ) {
      await assertRejects(
        () =>
          model.methods.result.execute(
            model.methods.result.arguments.parse({
              name: "obsidian-puddle-scanner",
              buildRef: "a".repeat(40),
              ...delivery,
            }),
            ctx,
          ),
        Error,
        "not a GitHub repo",
      );
    }
    assertEquals(ctx.store.has("build-result-obsidian-puddle-scanner"), false);
    await model.methods.result.execute(
      model.methods.result.arguments.parse({
        name: "obsidian-puddle-scanner",
        buildRef: "puck/behavior-upgrade-check",
      }),
      ctx,
    );
    const result = ctx.store.get("build-result-obsidian-puddle-scanner")!;
    assertEquals(result.repository, AMP_REPO);
    assertEquals(result.source, source);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: an Amp checkout of another project is refused before rendering", async () => {
  const dir = await appCheckout(
    "https://ampcode.com/@puddleworks/another-project",
  );
  try {
    await refuses(dir, "not", dir, { repository: AMP_REPO });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// adb5274 review P1: Factory supports GitHub and Amp only. Another host's
// repo, even one its checkout matches exactly, is refused before anything is
// written, so no later step can treat it as GitHub.
Deno.test("target: a repo on another host is refused, even when the checkout matches it", async () => {
  for (
    const repository of [
      "https://gitlab.com/acme/obsidian-puddle-scanner",
      "https://git.example.com/acme/obsidian-puddle-scanner",
      // cbfc6d1 review F4 (M1): an Amp-shaped path on another host.
      "https://other.example/@acme/obsidian-puddle-scanner",
    ]
  ) {
    const dir = await appCheckout(repository);
    try {
      // Exactly the approved URL, with no .git a stricter host rule might add.
      await Deno.writeTextFile(
        `${dir}/.git/config`,
        `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${repository}\n`,
      );
      await refuses(dir, "GitHub or Amp", dir, { repository });
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  }
});

Deno.test("target: an Amp worktree uses its shared origin", async () => {
  const checkout = await gitCheckout(AMP_REPO);
  const worktree = `${checkout.dir}-worktree`;
  try {
    await checkout.commit();
    await gitIn(
      checkout.dir,
      "worktree",
      "add",
      "-q",
      "-b",
      "draft/amp",
      worktree,
    );
    await render(worktree, { repository: AMP_REPO, branch: "draft/amp" });
    await refuses(worktree, "not", worktree, {
      repository: "https://ampcode.com/@puddleworks/other-project",
    });
  } finally {
    await Deno.remove(worktree, { recursive: true });
    await Deno.remove(checkout.dir, { recursive: true });
  }
});

Deno.test("target: later stages reject an Amp checkout whose origin changed", async () => {
  const dir = await appCheckout(AMP_REPO);
  try {
    const ctx = makeContext();
    await render(dir, { repository: AMP_REPO }, ctx);
    const config = await Deno.readTextFile(`${dir}/.git/config`);
    await Deno.writeTextFile(
      `${dir}/.git/config`,
      config.replace("behavior-upgrade-check", "another-project"),
    );
    ctx.writes.length = 0;
    const calls = [
      () =>
        model.methods.visibility.execute(
          model.methods.visibility.arguments.parse({
            name: "obsidian-puddle-scanner",
            quality: 100,
            repoVisibility: "private",
          }),
          ctx,
        ),
      () =>
        model.methods.round.execute(
          model.methods.round.arguments.parse({
            name: "obsidian-puddle-scanner",
          }),
          ctx,
        ),
      () =>
        model.methods.readiness.execute(
          model.methods.readiness.arguments.parse({
            name: "obsidian-puddle-scanner",
            review: "review.json",
          }),
          ctx,
        ),
      () =>
        model.methods.result.execute(
          model.methods.result.arguments.parse({
            name: "obsidian-puddle-scanner",
            buildRef: "puck/build",
          }),
          ctx,
        ),
    ];
    for (const call of calls) {
      await assertRejects(call, Error, "another-project, not");
    }
    assertEquals(ctx.writes, []);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: a result cannot substitute another repository", async () => {
  const dir = await appCheckout(AMP_REPO);
  try {
    const ctx = makeContext();
    await render(dir, { repository: AMP_REPO }, ctx);
    ctx.writes.length = 0;
    await assertRejects(
      () =>
        model.methods.result.execute(
          model.methods.result.arguments.parse({
            name: "obsidian-puddle-scanner",
            repository: "https://github.com/puddleworks/behavior-upgrade-check",
            buildRef: "puck/build",
          }),
          ctx,
        ),
      Error,
      "not puddleworks/behavior-upgrade-check",
    );
    assertEquals(ctx.writes, []);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: a path through a symlink, or with '..', is refused", async () => {
  const dir = await appCheckout(REPO);
  const link = `${dir}-link`;
  try {
    await Deno.symlink(dir, link);
    await refuses(link, "symlink or '..'", dir);
    await Deno.mkdir(`${dir}/extensions`);
    await refuses(`${dir}/extensions/..`, "symlink or '..'", dir);
  } finally {
    await Deno.remove(link).catch(() => {});
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: a folder inside the checkout, or a relative path, is refused", async () => {
  const dir = await appCheckout(REPO);
  try {
    await Deno.mkdir(`${dir}/sub`);
    await Deno.writeTextFile(`${dir}/sub/.swamp.yaml`, "tools: []\n");
    await refuses(`${dir}/sub`, "not the root of a git checkout", dir);
    await refuses("some/relative/dir", "absolute path", dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: another branch checked out is refused", async () => {
  const dir = await appCheckout(REPO);
  try {
    await refuses(dir, "branch main checked out, not draft/x", dir, {
      branch: "draft/x",
    });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("target: a draft file whose folder is a symlink out of the checkout writes nothing", async () => {
  const dir = await appCheckout(REPO);
  const outside = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "outside-" }),
  );
  try {
    await Deno.symlink(outside, `${dir}/workflows`);
    await refuses(dir, "workflows in the checkout is a symlink", dir);
    assertEquals(await filesIn(outside), []);
  } finally {
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(outside, { recursive: true });
  }
});

const NAME = "obsidian-puddle-scanner";

/** The checks a person runs after render, each on a chosen checkout. */
const CHECKS = {
  visibility: (ctx: ReturnType<typeof makeContext>, targetDir?: string) =>
    model.methods.visibility.execute(
      model.methods.visibility.arguments.parse({
        name: NAME,
        quality: 100,
        repoVisibility: "private",
        namesFile: NAMES_FILE,
        ...(targetDir ? { targetDir } : {}),
      }),
      ctx,
    ),
  readiness: (ctx: ReturnType<typeof makeContext>, targetDir?: string) =>
    model.methods.readiness.execute(
      model.methods.readiness.arguments.parse({
        name: NAME,
        review: "swamp-extension-review/report.json",
        ...(targetDir ? { targetDir } : {}),
      }),
      ctx,
    ),
  revise: (ctx: ReturnType<typeof makeContext>, targetDir?: string) =>
    model.methods.revise.execute(
      model.methods.revise.arguments.parse({
        name: NAME,
        outcomeSpec: "spec/outcome-spec.v2.json",
        ...(targetDir ? { targetDir } : {}),
      }),
      ctx,
    ),
};

/** Render into a fresh app checkout, then run fn with it and the context. */
async function withDraft(
  fn: (dir: string, ctx: ReturnType<typeof makeContext>) => Promise<void>,
) {
  const dir = await appCheckout(REPO);
  try {
    const ctx = makeContext();
    await render(dir, {}, ctx);
    ctx.writes.length = 0;
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

for (const [method, check] of Object.entries(CHECKS)) {
  Deno.test(`target: ${method} refuses a targetDir that is the Factory's checkout`, async () => {
    await withDraft(async (_dir, ctx) => {
      const factory = await appCheckout(REPO, "factory-");
      try {
        await Deno.writeTextFile(
          `${factory}/manifest.yaml`,
          'name: "@puddleworks/puddleworks-factory"\n',
        );
        await assertRejects(
          () => check(ctx, factory),
          Error,
          "the Factory's own checkout",
        );
        assertEquals(ctx.writes, []);
      } finally {
        await Deno.remove(factory, { recursive: true });
      }
    });
  });

  Deno.test(`target: ${method} refuses a targetDir that is a checkout of another repo`, async () => {
    await withDraft(async (_dir, ctx) => {
      const other = await appCheckout("https://github.com/example/other-app");
      try {
        await assertRejects(
          () => check(ctx, other),
          Error,
          "example/other-app, not example/obsidian-puddle-scanner",
        );
        assertEquals(ctx.writes, []);
      } finally {
        await Deno.remove(other, { recursive: true });
      }
    });
  });

  Deno.test(`target: ${method} checks the draft's own checkout again, as it is now`, async () => {
    await withDraft(async (dir, ctx) => {
      // The checkout's origin was changed after the draft was rendered.
      const config = await Deno.readTextFile(`${dir}/.git/config`);
      await Deno.writeTextFile(
        `${dir}/.git/config`,
        config.replace("example/obsidian-puddle-scanner", "example/moved"),
      );
      await assertRejects(() => check(ctx), Error, "example/moved, not");
      assertEquals(ctx.writes, []);
    });
  });

  // #236: the draft's checkout is checked again, as it is now.
  Deno.test(`target: ${method} refuses a draft's checkout whose manifest.yaml is now a folder`, async () => {
    await withDraft(async (dir, ctx) => {
      await Deno.remove(`${dir}/manifest.yaml`);
      await Deno.mkdir(`${dir}/manifest.yaml`);
      const e = await assertRejects(() => check(ctx), Error);
      assertStringIncludes(
        e.message,
        "manifest.yaml is a folder in the checkout",
      );
      assertStringIncludes(e.message, "Nothing was written.");
      assertEquals(e.message.includes(dir), false);
      assertEquals(ctx.writes, []);
    });
  });

  Deno.test(`target: ${method} refuses a draft recorded without its repository`, async () => {
    await withDraft(async (_dir, ctx) => {
      const { repository: _, ...old } = ctx.store.get(NAME)!;
      ctx.store.set(NAME, old);
      await assertRejects(
        () => check(ctx),
        Error,
        "recorded without its repository",
      );
      assertEquals(ctx.writes, []);
    });
  });
}

Deno.test("target: visibility accepts another checkout of the same repo", async () => {
  await withDraft(async (_dir, ctx) => {
    const worktree = await appCheckout(REPO, "worktree-");
    try {
      await CHECKS.visibility(ctx, worktree);
      assertEquals(ctx.writes, [`visibility-${NAME}`]);
    } finally {
      await Deno.remove(worktree, { recursive: true });
    }
  });
});

const hex = async (text: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
    ),
  ].map((b) => b.toString(16).padStart(2, "0")).join("");

// `--input "spec=$(cat spec.json)"` passes the file without its last newline,
// so the file's sha256sum is not the inline text's (round 3 of 2026.11.30.1).
Deno.test("target: an inline spec says its digest is of the text exactly as passed", async () => {
  const dir = await appCheckout(REPO);
  try {
    const inline = EXAMPLE_TEXT.replace(/\n+$/, "");
    await refuses(dir, "pass the file's path", dir, {
      spec: inline,
      specDigest: EXAMPLE_SHA256,
    });
    await refuses(dir, 'printf %s "$S" | sha256sum', dir, {
      spec: inline,
      specDigest: EXAMPLE_SHA256,
    });
    const ctx = makeContext();
    await render(dir, { spec: inline, specDigest: await hex(inline) }, ctx);
    assertEquals(ctx.writes, ["obsidian-puddle-scanner"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
