/**
 * Tests for reading what a repo's history would make public: every branch,
 * tag and pull request on origin while the repo is private, and only the new
 * commits once it is public.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/history_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { type History, readHistory } from "./history.ts";
import { gitCheckout, gitIn, withOrigin } from "./target_testing.ts";

const REPO = "https://github.com/example/tide-times";

/** A checkout with an origin that git can fetch from, on this disk. */
async function withRepo(
  fn: (
    dir: string,
    commit: (message?: string) => Promise<string>,
    origin: string,
  ) => Promise<void>,
) {
  const { dir, commit } = await gitCheckout(REPO, "factory-history-");
  const origin = await withOrigin(dir, REPO);
  try {
    await fn(dir, commit, origin);
  } finally {
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(origin, { recursive: true });
  }
}

async function read(
  dir: string,
  repoVisibility: "public" | "private" = "private",
  skip: (path: string) => boolean = () => false,
): Promise<History> {
  const h = await readHistory(dir, { repoVisibility, skip });
  if ("error" in h) throw new Error(h.error);
  return h;
}

const texts = (h: History, path: string) =>
  h.files.filter((f) => f.path === path).map((f) => f.text);

Deno.test("history: a file deleted since is still read, with the commit that added it", async () => {
  await withRepo(async (dir, commit) => {
    await Deno.writeTextFile(`${dir}/old.md`, "gone\n");
    const added = await commit("Add it");
    await Deno.remove(`${dir}/old.md`);
    const head = await commit("Remove it");
    await gitIn(dir, "push", "-q", "origin", "main");
    const h = await read(dir);
    assertEquals(texts(h, "old.md"), ["gone\n"]);
    const file = h.files.find((f) => f.path === "old.md")!;
    assertEquals(added.startsWith(file.commit), true);
    assertEquals(file.commit.length < 40, true, "abbreviated");
    assertEquals(h.head, head);
    assertEquals(h.dirty, []);
    assertEquals(h.commits, 2);
  });
});

Deno.test("history: branches, tags and pull requests only origin has are fetched and read", async () => {
  await withRepo(async (dir, commit, origin) => {
    await commit("Start");
    await gitIn(dir, "push", "-q", "origin", "main");
    // Made in another clone, so this checkout has never seen them.
    const other = await Deno.makeTempDir({ prefix: "factory-other-" });
    try {
      await gitIn(other, "clone", "-q", origin, "c");
      const c = `${other}/c`;
      await gitIn(c, "config", "user.email", "other@acme.io");
      await gitIn(c, "config", "user.name", "Other");
      await gitIn(c, "config", "commit.gpgsign", "false");
      await gitIn(c, "config", "tag.gpgsign", "false");
      for (
        const [file, ref] of [
          ["branch.md", "refs/heads/side"],
          ["pull.md", "refs/pull/7/head"],
          ["tag.md", "refs/tags/v1"],
        ]
      ) {
        await gitIn(c, "checkout", "-q", "--detach", "origin/main");
        await Deno.writeTextFile(`${c}/${file}`, `${file}\n`);
        await gitIn(c, "add", "-A");
        await gitIn(c, "commit", "-q", "-m", `Add ${file}`);
        if (ref.startsWith("refs/tags/")) {
          await gitIn(c, "tag", "-a", "v1", "-m", "Tag words");
          await gitIn(c, "push", "-q", "origin", "v1");
        } else await gitIn(c, "push", "-q", "origin", `HEAD:${ref}`);
      }
    } finally {
      await Deno.remove(other, { recursive: true });
    }
    const h = await read(dir);
    for (const f of ["branch.md", "pull.md", "tag.md"]) {
      assertEquals(texts(h, f), [`${f}\n`], f);
    }
    const said = h.messages.map((m) => m.text).join("\n");
    assertStringIncludes(said, "Add pull.md");
    assertStringIncludes(said, "Tag words");
    assertEquals(
      h.people.some((p) => p.author === "Other <other@acme.io>"),
      true,
    );
  });
});

// What is on a public repo's main is public already, so refusing it protects
// nothing; what this build adds is not.
Deno.test("history: in a public repo only the commits its main lacks are read", async () => {
  await withRepo(async (dir, commit) => {
    await Deno.writeTextFile(`${dir}/old.md`, "old\n");
    await commit("Old");
    await gitIn(dir, "push", "-q", "origin", "main");
    await gitIn(dir, "checkout", "-q", "-b", "draft/x");
    await Deno.writeTextFile(`${dir}/new.md`, "new\n");
    await commit("New");
    const now = await read(dir, "public");
    assertEquals(now.files.map((f) => f.path), ["new.md"]);
    assertEquals(now.commits, 1);
    // Pushing the branch doesn't take its commits out of the check.
    await gitIn(dir, "push", "-q", "origin", "draft/x");
    assertEquals((await read(dir, "public")).commits, 1);
    assertEquals((await read(dir, "private")).commits, 2);
  });
});

Deno.test("history: what only a merge commit wrote is read", async () => {
  await withRepo(async (dir, commit) => {
    await commit("Start");
    await gitIn(dir, "checkout", "-q", "-b", "side");
    await Deno.writeTextFile(`${dir}/a.md`, "a\n");
    await commit("Side");
    await gitIn(dir, "checkout", "-q", "main");
    await commit("Main");
    await gitIn(dir, "merge", "-q", "--no-ff", "--no-commit", "side");
    await Deno.writeTextFile(`${dir}/only-in-merge.md`, "evil\n");
    await commit("Merge");
    assertEquals(texts(await read(dir), "only-in-merge.md"), ["evil\n"]);
  });
});

Deno.test("history: says what is not committed, and what it skipped", async () => {
  await withRepo(async (dir, commit) => {
    await Deno.writeFile(`${dir}/logo.png`, new Uint8Array([137, 0, 1]));
    await Deno.writeTextFile(`${dir}/big.txt`, "x".repeat(600 * 1024));
    await Deno.mkdir(`${dir}/vendor`);
    await Deno.writeTextFile(`${dir}/vendor/a.md`, "a\n");
    await Deno.writeTextFile(`${dir}/odd "name".md`, "odd\n");
    await commit("Start");
    await Deno.writeTextFile(`${dir}/late.md`, "late\n");
    const h = await read(dir, "private", (p) => p.startsWith("vendor/"));
    assertEquals(h.dirty, ["late.md"]);
    assertEquals(h.notRead, [
      "big.txt (over 512 KB)",
      "logo.png (binary)",
      "vendor/a.md (not shipped)",
    ]);
    assertEquals(texts(h, 'odd "name".md'), ["odd\n"]);
  });
});

Deno.test("history: an origin that can't be read, or a shallow clone, is an error, not a clean answer", async () => {
  await withRepo(async (dir, commit, origin) => {
    await commit("One");
    await commit("Two");
    await gitIn(dir, "push", "-q", "origin", "main");
    const shallow = await Deno.realPath(
      await Deno.makeTempDir({ prefix: "factory-shallow-" }),
    );
    try {
      await gitIn(shallow, "clone", "-q", "--depth=1", `file://${origin}`, "c");
      const h = await readHistory(`${shallow}/c`, {
        repoVisibility: "private",
        skip: () => false,
      });
      assertStringIncludes((h as { error: string }).error, "--unshallow");
    } finally {
      await Deno.remove(shallow, { recursive: true });
    }
    await Deno.rename(origin, `${origin}-gone`);
    try {
      const h = await readHistory(dir, {
        repoVisibility: "private",
        skip: () => false,
      });
      assertStringIncludes((h as { error: string }).error, "ls-remote");
    } finally {
      await Deno.rename(`${origin}-gone`, origin);
    }
  });
});

Deno.test("history: with nothing committed there is no head", async () => {
  await withRepo(async (dir) => {
    const h = await read(dir);
    assertEquals(h.head, null);
    assertEquals(h.commits, 0);
    assertEquals(h.dirty, [".swamp.yaml"]);
  });
});
