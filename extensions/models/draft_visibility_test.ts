/**
 * Tests for the draft model's `visibility` method: before publishing, check
 * the app's repo and recommend sharing it publicly or keeping it private.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_visibility_test.ts
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { model } from "./draft.ts";
import { gitRunner } from "../lib/git.ts";
import {
  appCheckout,
  approved,
  cleanHistory,
  folderIn,
  gitIn,
  NAMES_FILE,
  PRIVATE_REASON,
  withOrigin,
  withOtherOwnerGit,
  withSlowGit,
} from "../lib/target_testing.ts";

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);

const REPO = "https://github.com/example/obsidian-puddle-scanner";
const NAME = "obsidian-puddle-scanner";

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
    store,
    writes,
  };
}

async function withDraft(
  fn: (dir: string, ctx: ReturnType<typeof makeContext>) => Promise<void>,
) {
  const dir = await appCheckout(REPO, "factory-visibility-");
  try {
    const ctx = makeContext();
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
    await fn(dir, ctx);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

const args = (overrides: Record<string, unknown> = {}) =>
  model.methods.visibility.arguments.parse({
    name: NAME,
    quality: 100,
    repoVisibility: "private",
    namesFile: NAMES_FILE,
    ...overrides,
  });

Deno.test("visibility: a fresh draft is recommended public", async () => {
  await withDraft(async (dir, ctx) => {
    await model.methods.visibility.execute(args(), ctx);
    const last = ctx.writes.at(-1)!;
    assertEquals(last.specName, "visibility");
    assertEquals(last.name, `visibility-${NAME}`);
    const data = ctx.store.get(last.name)!;
    assertEquals(data.name, NAME);
    assertEquals(data.targetDir, dir);
    assertEquals(data.recommendation, "public", JSON.stringify(data));
    assertEquals(data.canBePublic, true);
    assertEquals(data.manifestVisibility, "public");
    assertEquals(data.decision, "public");
    assertEquals(data.commit, "a".repeat(40));
    assertEquals(data.problems, []);
    assertEquals(data.repoVisibility, "private");
    assertEquals(data.findings, []);
  });
});

Deno.test("visibility: reads the repo's files, not .git or .swamp", async () => {
  await withDraft(async (dir, ctx) => {
    for (const d of [".git", ".swamp"]) {
      await Deno.mkdir(`${dir}/${d}`, { recursive: true });
      await Deno.writeTextFile(`${dir}/${d}/notes`, "/Users/alice/x/\n");
    }
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/spec/outcome-spec.v1.json`,
      JSON.stringify({
        specification: { constraints: ["For our team only"] },
      }),
    );
    await model.methods.visibility.execute(args(), ctx);
    const data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(data.recommendation, "public");
    assertEquals(
      (data.findings as Array<{ file: string }>).map((f) => f.file),
      ["spec/outcome-spec.v1.json"],
    );
  });
});

/** Run git in dir as `who`, with no global config, so the test sets every address. */
async function git(dir: string, who: string, ...args: string[]) {
  const [name, email] = who.split(/ <|>/);
  const out = await new Deno.Command("git", {
    args: ["-C", dir, ...args],
    env: {
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: name,
      GIT_AUTHOR_EMAIL: email,
      GIT_COMMITTER_NAME: name,
      GIT_COMMITTER_EMAIL: email,
    },
    stdout: "piped",
    stderr: "piped",
  }).output();
  const text = new TextDecoder().decode(out.stdout).trim();
  if (out.code !== 0) {
    throw new Error(new TextDecoder().decode(out.stderr));
  }
  return text;
}

const emailsCheck = (data: Record<string, unknown>) =>
  (data.checks as Array<{ id: string; ok: boolean; detail: string }>)
    .find((c) => c.id === "emails")!;

// The commits go public with the repo, so a private build is checked too, and
// only the commits origin's main does not have are the build's to fix (#145).
Deno.test("visibility: a real address on a commit main does not have blocks; one already on main does not", async () => {
  await withDraft(async (dir, ctx) => {
    const old = "Old <old.author@acme.io>";
    const builder = "Builder <42+builder@users.noreply.github.com>";
    await git(dir, old, "commit", "-q", "--allow-empty", "-m", "Template");
    await git(dir, old, "update-ref", "refs/remotes/origin/main", "HEAD");
    await git(dir, builder, "add", "-A");
    await git(
      dir,
      builder,
      "commit",
      "-q",
      "-m",
      "Build it\n\nCo-authored-by: Amp <amp@ampcode.com>",
    );
    await model.methods.visibility.execute(args(), ctx);
    let data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(emailsCheck(data).ok, true, emailsCheck(data).detail);
    assertEquals(data.canBePublic, true, JSON.stringify(data.checks));

    await git(
      dir,
      builder,
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      "Fix it\n\nCo-authored-by: Sam Jones <sam.jones@acme.io>",
    );
    const sha = await git(dir, builder, "rev-parse", "--short", "HEAD");
    await model.methods.visibility.execute(args(), ctx);
    data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(data.canBePublic, false);
    assertEquals(data.recommendation, "private");
    assertEquals(
      (data.findings as Array<{ file: string; text: string }>)
        .map((f) => [f.file, f.text]),
      [[`commit ${sha} (Co-authored-by)`, "…@acme.io"]],
    );
    assertEquals(JSON.stringify(data).includes("sam.jones"), false);
    assertEquals(JSON.stringify(data).includes("old.author"), false);
  });
});

// puddleworks-factory#237: the commits checked are the checkout's, whatever
// git's own settings in the environment say.
Deno.test("visibility: GIT_DIR and GIT_WORK_TREE don't point the commit check at another repo", async () => {
  await withDraft(async (dir, ctx) => {
    const builder = "Builder <42+builder@users.noreply.github.com>";
    await git(dir, builder, "add", "-A");
    await git(dir, builder, "commit", "-q", "-m", "Build it");
    const other = await Deno.makeTempDir({
      prefix: "factory-visibility-other-",
    });
    try {
      await git(other, builder, "init", "-q");
      await git(
        other,
        "Sam Jones <sam.jones@acme.io>",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "Another repo",
      );
      Deno.env.set("GIT_DIR", `${other}/.git`);
      Deno.env.set("GIT_WORK_TREE", other);
      try {
        await model.methods.visibility.execute(args(), ctx);
      } finally {
        Deno.env.delete("GIT_DIR");
        Deno.env.delete("GIT_WORK_TREE");
      }
    } finally {
      await Deno.remove(other, { recursive: true });
    }
    const data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(emailsCheck(data).ok, true, emailsCheck(data).detail);
    assertEquals(JSON.stringify(data).includes("acme.io"), false);
  });
});

// puddleworks-factory#237, as the stack's L1 test does for result: the
// commits of a repo above a folder the recheck accepts aren't the build's.
Deno.test("visibility: a checkout whose .git isn't a repo isn't read as the repo above", async () => {
  await withDraft(async (dir, ctx) => {
    const above = await Deno.makeTempDir({
      prefix: "factory-visibility-above-",
    });
    try {
      const sam = "Sam Jones <sam.jones@acme.io>";
      await git(above, sam, "init", "-q");
      const inner = await folderIn(above, dir);
      await git(above, sam, "add", "-A");
      await git(above, sam, "commit", "-q", "-m", "Above");
      ctx.store.set(NAME, { ...ctx.store.get(NAME)!, targetDir: inner });
      await model.methods.visibility.execute(args(), ctx);
    } finally {
      await Deno.remove(above, { recursive: true });
    }
    const data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(JSON.stringify(data).includes("acme.io"), false);
    assertStringIncludes(emailsCheck(data).detail, "not a git repository");
  });
});

// #242 (Y370-Y373 a): the commits check says the checkout is another
// user's in Factory's words, not git's safe.directory advice.
Deno.test("visibility: a checkout owned by another user fails the emails check in Factory's words, without git's advice or the full path", async () => {
  await withDraft(async (dir, ctx) => {
    await withOtherOwnerGit(() =>
      model.methods.visibility.execute(args(), ctx)
    );
    const detail = emailsCheck(ctx.store.get(`visibility-${NAME}`)!).detail;
    assertStringIncludes(detail, "belongs to another user");
    assertStringIncludes(detail, dir.split("/").at(-1)!);
    assertEquals(detail.includes("safe.directory"), false, detail);
    assertEquals(detail.includes(dir), false, detail);
  });
});

// puddleworks-factory#157: a git that waits, say for a password, is given up
// on, and the check says that is why it couldn't read the commits.
Deno.test("visibility: a git that never answers fails the emails check, which says it was given up on", async () => {
  await withDraft(async (_dir, ctx) => {
    await withSlowGit(async (env) => {
      await model.methods.visibility.execute(args(), {
        ...ctx,
        runGit: gitRunner({ timeoutMs: 200, env }),
      });
    });
    const data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(emailsCheck(data).ok, false);
    assertStringIncludes(
      emailsCheck(data).detail,
      "git rev-parse was given up on after 0.2 s",
    );
    assertEquals(data.canBePublic, false);
  });
});

// puddleworks-factory#157: before 2026.11.12.1 the skill copied the outcome
// spec into spec/ with people's addresses in it.
Deno.test("visibility: an outcome spec copied with addresses fails at each address's line, and passes once they are blank", async () => {
  await withDraft(async (dir, ctx) => {
    const path = "spec/outcome-spec.v1.json";
    await Deno.mkdir(`${dir}/spec`, { recursive: true });
    const copy = (owner: string, member: string) =>
      Deno.writeTextFile(
        `${dir}/${path}`,
        JSON.stringify(
          {
            format: "puddleworks.dev/outcome-spec/v1",
            specification: { version: 1, desiredOutcome: "Fewer lost notes" },
            agreement: { agreedBy: { name: "Owner", email: owner } },
            participants: [{ role: "outcome_owner", email: member }],
          },
          null,
          2,
        ) + "\n",
      );
    await copy("sam.jones@acme.io", "ali.khan@acme.io");
    const lines = (await Deno.readTextFile(`${dir}/${path}`)).split("\n");
    const at = (address: string) =>
      lines.findIndex((l) => l.includes(address)) + 1;
    await model.methods.visibility.execute(args(), ctx);
    let data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(emailsCheck(data).ok, false);
    assertEquals(data.canBePublic, false);
    assertEquals(
      (data.findings as Array<{ file: string; line: number }>)
        .map((f) => [f.file, f.line]),
      [[path, at("sam.jones")], [path, at("ali.khan")]],
    );
    assertEquals(/sam\.jones|ali\.khan/.test(JSON.stringify(data)), false);

    await copy("", "");
    await model.methods.visibility.execute(args(), ctx);
    data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(emailsCheck(data).ok, true, emailsCheck(data).detail);
    assertEquals(data.findings, []);
    assertEquals(data.canBePublic, true);
  });
});

Deno.test("visibility: says which files it did not read", async () => {
  await withDraft(async (dir, ctx) => {
    await Deno.mkdir(`${dir}/.claude/skills/app`, { recursive: true });
    await Deno.writeTextFile(`${dir}/.claude/skills/app/SKILL.md`, "# app\n");
    await Deno.mkdir(`${dir}/data`);
    await Deno.writeTextFile(`${dir}/data/big.json`, "x".repeat(600 * 1024));
    await Deno.writeFile(`${dir}/data/logo.png`, new Uint8Array([137, 0, 1]));
    await model.methods.visibility.execute(args(), ctx);
    const data = ctx.store.get(`visibility-${NAME}`)!;
    const secrets = (data.checks as Array<{ id: string; detail: string }>)
      .find((c) => c.id === "secrets")!;
    assertStringIncludes(
      secrets.detail,
      "not read: .claude/skills/app/ (not shipped), data/big.json (over 512 KB), data/logo.png (binary)",
    );
  });
});

Deno.test("visibility: reads the skills the manifest ships", async () => {
  await withDraft(async (dir, ctx) => {
    const token = ["ghp_", "c".repeat(36)].join("");
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      (await Deno.readTextFile(`${dir}/manifest.yaml`)) + "skills:\n  - app\n",
    );
    for (const skill of ["app", "local"]) {
      await Deno.mkdir(`${dir}/.claude/skills/${skill}`, { recursive: true });
      await Deno.writeTextFile(
        `${dir}/.claude/skills/${skill}/SKILL.md`,
        `# ${skill}\n\ntoken: ${token}\n`,
      );
    }
    await model.methods.visibility.execute(args(), ctx);
    const data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(data.canBePublic, false);
    const files = (data.findings as Array<{ file: string }>).map((f) => f.file);
    assertEquals(
      files.includes(".claude/skills/app/SKILL.md"),
      true,
      files.join(),
    );
    assertEquals(files.includes(".claude/skills/local/SKILL.md"), false);
    const secrets = (data.checks as Array<{ id: string; detail: string }>)
      .find((c) => c.id === "secrets")!;
    assertStringIncludes(secrets.detail, ".claude/skills/local/ (not shipped)");
  });
});

Deno.test("visibility: lists symlinks it did not follow", async () => {
  await withDraft(async (dir, ctx) => {
    await Deno.writeTextFile(`${dir}/outside.env`, "PW=x\n");
    await Deno.mkdir(`${dir}/config`);
    await Deno.symlink(`${dir}/outside.env`, `${dir}/config/prod.env`);
    await model.methods.visibility.execute(args(), ctx);
    const data = ctx.store.get(`visibility-${NAME}`)!;
    const secrets = (data.checks as Array<{ id: string; detail: string }>)
      .find((c) => c.id === "secrets")!;
    assertStringIncludes(secrets.detail, "config/prod.env (symlink)");
  });
});

Deno.test("visibility: targetDir overrides where the draft was written", async () => {
  await withDraft(async (_dir, ctx) => {
    const other = await appCheckout(REPO, "factory-visibility-");
    try {
      await model.methods.visibility.execute(args({ targetDir: other }), ctx);
      const data = ctx.store.get(`visibility-${NAME}`)!;
      assertEquals(data.targetDir, other);
      assertEquals(data.manifestVisibility, null);
      assertEquals(data.canBePublic, false);
    } finally {
      await Deno.remove(other, { recursive: true });
    }
  });
});

Deno.test("visibility: with no draft for the name it says what to run", async () => {
  const ctx = makeContext();
  const err = await assertRejects(
    () => model.methods.visibility.execute(args(), ctx),
    Error,
  );
  assertStringIncludes(err.message, NAME);
  assertStringIncludes(err.message, "@puddleworks/puddleworks-factory-build");
  assertEquals(ctx.writes.length, 0);
});

Deno.test("visibility: quality is a percentage", () => {
  for (const quality of [-1, 101, 99.5]) {
    const parsed = model.methods.visibility.arguments.safeParse({
      name: NAME,
      quality,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    });
    assertEquals(parsed.success, false, String(quality));
  }
});

Deno.test("visibility: records the quality once the registry gives its points", async () => {
  await withDraft(async (_dir, ctx) => {
    await model.methods.visibility.execute(
      args({ quality: 87, provisionalQuality: 100 }),
      ctx,
    );
    const data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(data.quality, 87);
    assertEquals(data.provisionalQuality, 100);
    assertEquals(data.canBePublic, true, JSON.stringify(data.checks));
  });
});

Deno.test("visibility: the quality with the registry's points is a percentage, 0 when not given", () => {
  assertEquals(args().provisionalQuality, 0);
  for (const provisionalQuality of [-1, 101, 99.5]) {
    const parsed = model.methods.visibility.arguments.safeParse({
      name: NAME,
      quality: 87,
      provisionalQuality,
      repoVisibility: "private",
      namesFile: NAMES_FILE,
    });
    assertEquals(parsed.success, false, String(provisionalQuality));
  }
});

Deno.test("visibility: what it did not read is logged as a warning", async () => {
  await withDraft(async (dir, ctx) => {
    await Deno.symlink("README.md", `${dir}/linked.md`);
    const warned: string[] = [];
    await model.methods.visibility.execute(args(), {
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

const checkOf = (data: Record<string, unknown>, id: string) =>
  (data.checks as Array<{ id: string; ok: boolean; detail: string }>)
    .find((c) => c.id === id);

Deno.test("visibility: a private decision needs its reason, and checks no history or names", async () => {
  await withDraft(async (dir, ctx) => {
    const private_ = { decision: "private", namesFile: "" };
    const asRecorded = async (more: Record<string, unknown>) => {
      await model.methods.visibility.execute(
        args({ ...private_, ...more }),
        { ...ctx, readHistory: () => Promise.reject(new Error("not read")) },
      );
      return ctx.store.get(`visibility-${NAME}`)!;
    };
    // The manifest still says public.
    assertEquals(
      ((await asRecorded(PRIVATE_REASON)).problems as string[]).length,
      1,
    );
    const file = `${dir}/manifest.yaml`;
    await Deno.writeTextFile(
      file,
      (await Deno.readTextFile(file)).replace(
        "visibility: public",
        "visibility: private",
      ),
    );
    assertEquals(((await asRecorded({})).problems as string[]).length, 1);
    const data = await asRecorded(PRIVATE_REASON);
    assertEquals(data.problems, []);
    assertEquals(data.privateReason, {
      reason: PRIVATE_REASON.privateReason,
      until: PRIVATE_REASON.privateUntil,
      publicWhen: PRIVATE_REASON.publicWhen,
    });
    assertEquals(checkOf(data, "history"), undefined);
    assertEquals(checkOf(data, "names"), undefined);
  });
});

Deno.test("visibility: a list of names that is missing or in the checkout blocks, and no name is recorded or logged", async () => {
  await withDraft(async (dir, ctx) => {
    const said: string[] = [];
    const log = (msg: string, props?: Record<string, unknown>) =>
      void said.push(`${msg} ${JSON.stringify(props ?? {})}`);
    const names = async (namesFile: string) => {
      await model.methods.visibility.execute(args({ namesFile }), {
        ...ctx,
        logger: { debug: log, info: log, warning: log },
      });
      return ctx.store.get(`visibility-${NAME}`)!;
    };
    assertStringIncludes(
      checkOf(await names(""), "names")!.detail,
      "namesFile",
    );
    assertEquals((await names("/nowhere/names")).canBePublic, false);
    await Deno.writeTextFile(`${dir}/names.txt`, "Quentin Vole\n");
    const inside = await names(`${dir}/names.txt`);
    assertStringIncludes(checkOf(inside, "names")!.detail, "inside");
    await Deno.remove(`${dir}/names.txt`);

    const list = await Deno.makeTempFile();
    try {
      await Deno.writeTextFile(list, "Quentin Vole\n");
      await Deno.writeTextFile(`${dir}/NOTES.md`, "Ask Quentin Vole\n");
      const data = await names(list);
      assertEquals(checkOf(data, "names")!.ok, false);
      assertStringIncludes(checkOf(data, "names")!.detail, "NOTES.md:1");
      assertEquals(/quentin|vole/i.test(JSON.stringify(data)), false);
      assertEquals(/quentin|vole/i.test(said.join()), false);
    } finally {
      await Deno.remove(list);
    }
  });
});

// With git itself: a file a later commit removed still goes public.
Deno.test("visibility: reads the real history, fetching origin first", async () => {
  await withDraft(async (dir, ctx) => {
    const origin = await withOrigin(dir, REPO);
    try {
      const who = "Builder <42+builder@users.noreply.github.com>";
      await Deno.writeTextFile(`${dir}/old.md`, "in /Users/alice/notes/\n");
      await git(dir, who, "add", "-A");
      await git(dir, who, "commit", "-q", "-m", "Build it");
      await git(dir, who, "rm", "-q", "old.md");
      await git(dir, who, "commit", "-q", "-m", "Tidy up");
      await gitIn(dir, "push", "-q", "origin", "HEAD:refs/heads/main");
      await model.methods.visibility.execute(args(), {
        ...ctx,
        readHistory: undefined,
      });
      const data = ctx.store.get(`visibility-${NAME}`)!;
      assertEquals(data.commit, await git(dir, who, "rev-parse", "HEAD"));
      assertEquals(checkOf(data, "internal-details")!.ok, true);
      assertEquals(checkOf(data, "history")!.ok, false);
      assertStringIncludes(checkOf(data, "history")!.detail, ": old.md:1");
      assertEquals(data.canBePublic, false);
    } finally {
      await Deno.remove(origin, { recursive: true });
    }
  });
});

// #242 Y377 (a): the real history check, too, says a checkout owned by
// another user is theirs in Factory's words, naming only its folder, not
// git's safe.directory advice with the full path.
Deno.test("visibility: the real history check of a checkout owned by another user records Factory's words, naming only its folder", async () => {
  await withDraft(async (dir, ctx) => {
    const origin = await withOrigin(dir, REPO);
    try {
      await withOtherOwnerGit(() =>
        model.methods.visibility.execute(args(), {
          ...ctx,
          readHistory: undefined,
        })
      );
      const detail = checkOf(ctx.store.get(`visibility-${NAME}`)!, "history")!
        .detail;
      const folder = dir.split("/").at(-1)!;
      assertStringIncludes(
        detail,
        `This checkout (${folder}) belongs to another user, so Factory won't ` +
          "read it. Run Factory as the checkout's owner, or clone it again as " +
          "yourself.",
      );
      assertEquals(detail.includes("safe.directory"), false, detail);
      for (const part of dir.split("/").filter(Boolean).slice(0, -1)) {
        assertEquals(detail.includes(`/${part}`), false, `${part}: ${detail}`);
      }
    } finally {
      await Deno.remove(origin, { recursive: true });
    }
  });
});

// Every committed skill goes public with the repo, shipped or not. Only the
// ones swamp installs itself, which are public text, are left out.
Deno.test("visibility: the history is read for every skill but swamp's own", async () => {
  await withDraft(async (_dir, ctx) => {
    let skip: (path: string) => boolean = () => true;
    await model.methods.visibility.execute(args(), {
      ...ctx,
      readHistory: (_root, opts) => {
        skip = opts.skip;
        return cleanHistory();
      },
    });
    assertEquals(
      [
        ".claude/skills/mine/SKILL.md",
        ".claude/skills/swampy/SKILL.md",
        ".claude/skills/swamp/SKILL.md",
        ".claude/skills/swamp-getting-started/SKILL.md",
        "README.md",
      ].map((p) => skip(p)),
      [false, false, true, true, false],
    );
  });
});

// #220: an Amp project's visibility may be unchecked. Its history is then read
// in full, as for a private repo, never only what its default branch lacks.
Deno.test("visibility: an unchecked repo visibility reads the whole history", async () => {
  await withDraft(async (_dir, ctx) => {
    const asked: string[] = [];
    await model.methods.visibility.execute(
      args({ repoVisibility: "unknown" }),
      {
        ...ctx,
        readHistory: (_root, opts) => {
          asked.push(opts.repoVisibility);
          return cleanHistory();
        },
      },
    );
    assertEquals(asked, ["private"]);
    const data = ctx.store.get(`visibility-${NAME}`)!;
    assertEquals(data.repoVisibility, "unknown");
  });
});
