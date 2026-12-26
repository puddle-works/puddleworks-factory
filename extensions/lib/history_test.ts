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
import { type History, historyReader, readHistory } from "./history.ts";
import {
  folderIn,
  gitCheckout,
  gitIn,
  NO_GLOBAL_GIT,
  withGlobalConfig,
  withOrigin,
} from "./target_testing.ts";

// A host that never resolves (RFC 6761), so a fetch or ls-remote that missed
// its insteadOf rewrite fails here instead of asking github.com (#241 F1).
const REPO = "https://github.invalid/example/tide-times";

/**
 * The history check without the user's global or system git config (#241),
 * for the tests that aren't about what of it reaches git.
 */
const isolated = historyReader({ env: NO_GLOBAL_GIT });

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
  const h = await isolated(dir, { repoVisibility, skip });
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
      const h = await isolated(`${shallow}/c`, {
        repoVisibility: "private",
        skip: () => false,
      });
      assertStringIncludes((h as { error: string }).error, "--unshallow");
    } finally {
      await Deno.remove(shallow, { recursive: true });
    }
    await Deno.rename(origin, `${origin}-gone`);
    try {
      const h = await isolated(dir, {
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

// puddleworks-factory#237, Y346 (a): git runs with a cleared environment, so
// git's own settings there can't point it at another repo or change how it
// connects, while what reaching origin needs still comes through.
Deno.test("history: GIT_DIR and GIT_WORK_TREE don't point it at another repo", async () => {
  await withRepo(async (dir, commit) => {
    const head = await commit("built");
    const other = await Deno.makeTempDir({ prefix: "factory-history-other-" });
    await Deno.remove(other);
    const cp = await new Deno.Command("cp", { args: ["-a", dir, other] })
      .output();
    assertEquals(cp.code, 0);
    await gitIn(other, "commit", "-q", "--allow-empty", "-m", "another repo");
    Deno.env.set("GIT_DIR", `${other}/.git`);
    Deno.env.set("GIT_WORK_TREE", other);
    try {
      assertEquals((await read(dir)).head, head);
    } finally {
      Deno.env.delete("GIT_DIR");
      Deno.env.delete("GIT_WORK_TREE");
      await Deno.remove(other, { recursive: true });
    }
  });
});

Deno.test("history: git gets what reaching origin needs, and no other setting", async () => {
  await withRepo(async (dir, commit) => {
    await commit("built");
    const bin = await Deno.makeTempDir({ prefix: "factory-history-git-" });
    const seen = `${bin}/env.txt`;
    const real = new TextDecoder().decode(
      (await new Deno.Command("sh", { args: ["-c", "command -v git"] })
        .output()).stdout,
    ).trim();
    // A git that writes down its environment, then is git.
    await Deno.writeTextFile(
      `${bin}/git`,
      `#!/bin/sh\nenv >> '${seen}'\nexec '${real}' "$@"\n`,
    );
    await Deno.chmod(`${bin}/git`, 0o755);
    const set = {
      PATH: `${bin}:${Deno.env.get("PATH")}`,
      SSH_AUTH_SOCK: "/tmp/agent.sock",
      HTTPS_PROXY: "http://proxy.example:3128",
      no_proxy: "example.com",
      SSL_CERT_FILE: "/etc/ssl/cert.pem",
      SSL_CERT_DIR: "/etc/ssl/certs",
      GIT_SSH_COMMAND: "ssh -i /tmp/key",
      GIT_ASKPASS: "/bin/true",
      FACTORY_UNRELATED: "1",
    };
    const before = Object.fromEntries(
      Object.keys(set).map((k) => [k, Deno.env.get(k)]),
    );
    for (const [k, v] of Object.entries(set)) Deno.env.set(k, v);
    try {
      await read(dir);
    } finally {
      for (const [k, v] of Object.entries(before)) {
        if (v === undefined) Deno.env.delete(k);
        else Deno.env.set(k, v);
      }
    }
    const lines = new Set((await Deno.readTextFile(seen)).split("\n"));
    await Deno.remove(bin, { recursive: true });
    for (
      const kept of [
        "SSH_AUTH_SOCK=/tmp/agent.sock",
        "HTTPS_PROXY=http://proxy.example:3128",
        "no_proxy=example.com",
        "SSL_CERT_FILE=/etc/ssl/cert.pem",
        "SSL_CERT_DIR=/etc/ssl/certs",
      ]
    ) {
      assertEquals(lines.has(kept), true, kept);
    }
    const names = [...lines].map((l) => l.split("=")[0]);
    for (
      const gone of ["GIT_SSH_COMMAND", "GIT_ASKPASS", "FACTORY_UNRELATED"]
    ) {
      assertEquals(names.includes(gone), false, gone);
    }
  });
});

// Y351 a: only the local reads go without global config. What reaches
// origin keeps it, so an insteadOf or credential helper set there still
// works.
Deno.test("history: reaching origin still reads global config, such as an insteadOf", async () => {
  await withRepo(async (dir, commit, origin) => {
    const head = await commit("built");
    // Pushed, so origin has a branch and the fetch runs too.
    await gitIn(dir, "push", "-q", "origin", "main");
    await gitIn(dir, "config", "--unset", `url.${origin}.insteadOf`);
    await withGlobalConfig(
      () => `[url "${origin}"]\n\tinsteadOf = ${REPO}.git\n`,
      async () => {
        const h = await readHistory(dir, {
          repoVisibility: "private",
          skip: () => false,
        });
        if ("error" in h) throw new Error(h.error);
        assertEquals(h.head, head);
      },
    );
  });
});

// Y366 a (#241): the history check's local reads get the other reads'
// environment, so a global hook, fsmonitor command or excludesFile doesn't
// apply to them. Only the commands that reach origin, ls-remote and fetch,
// keep global config, so the global insteadOf still gets them there, and
// they turn off a global hook or fsmonitor command (Y374 b).
Deno.test("history: a global hook or fsmonitor never runs, and a global excludesFile doesn't reach its local reads", async () => {
  await withRepo(async (dir, commit, origin) => {
    const head = await commit("built");
    // Pushed, so origin has a branch and the fetch runs too.
    await gitIn(dir, "push", "-q", "origin", "main");
    await gitIn(dir, "config", "--unset", `url.${origin}.insteadOf`);
    await Deno.writeTextFile(`${dir}/late.md`, "late\n");
    await withGlobalConfig(
      (home) =>
        `[url "${origin}"]\n\tinsteadOf = ${REPO}.git\n` +
        `[core]\n\thooksPath = ${home}/hooks\n` +
        `\tfsmonitor = ${home}/fsmonitor\n` +
        `\texcludesFile = ${home}/excludes\n`,
      async (home) => {
        // Each writes down what it is and the git command that ran it.
        const log = `${home}/ran.txt`;
        const script = (what: string) =>
          `#!/bin/sh\necho "${what} :: $(ps -o args= -p $PPID)" >> '${log}'\n` +
          (what === "fsmonitor" ? "exit 1\n" : "exit 0\n");
        await Deno.mkdir(`${home}/hooks`);
        for (
          const hook of [
            "post-index-change",
            "reference-transaction",
            "post-checkout",
            "pre-auto-gc",
          ]
        ) {
          await Deno.writeTextFile(`${home}/hooks/${hook}`, script(hook));
          await Deno.chmod(`${home}/hooks/${hook}`, 0o755);
        }
        await Deno.writeTextFile(`${home}/fsmonitor`, script("fsmonitor"));
        await Deno.chmod(`${home}/fsmonitor`, 0o755);
        await Deno.writeTextFile(`${home}/excludes`, "late.md\n");
        const h = await readHistory(dir, {
          repoVisibility: "private",
          skip: () => false,
        });
        if ("error" in h) throw new Error(h.error);
        assertEquals(h.head, head, "the fetch followed the global insteadOf");
        assertEquals(h.dirty, ["late.md"], "the global excludesFile");
        const ran = (await Deno.readTextFile(log).catch(() => ""))
          .split("\n").filter(Boolean);
        assertEquals(ran, [], "no global hook or fsmonitor runs");
      },
    );
  });
});

// The stack's L1 test does this for result: a folder whose .git isn't a repo,
// inside another repo, isn't read as that repo.
Deno.test("history: a checkout whose .git isn't a repo isn't read as the repo above", async () => {
  await withRepo(async (dir, commit) => {
    await commit("built");
    const above = await gitCheckout(REPO, "factory-history-above-");
    const origin = await withOrigin(above.dir, REPO);
    try {
      const inner = await folderIn(above.dir, dir);
      await above.commit("above");
      const h = await isolated(inner, {
        repoVisibility: "private",
        skip: () => false,
      });
      assertEquals("error" in h, true, JSON.stringify(h).slice(0, 200));
      assertStringIncludes(
        (h as { error: string }).error,
        "not a git repository",
      );
    } finally {
      await Deno.remove(above.dir, { recursive: true });
      await Deno.remove(origin, { recursive: true });
    }
  });
});

// Y374 b: ls-remote and fetch keep global config, but run no hook or
// fsmonitor command, the checkout's own included. A fetch that stores nothing
// triggers no hook a test can plant, so this checks the two settings git gets.
Deno.test("history: ls-remote and fetch run with no hook or fsmonitor", async () => {
  await withRepo(async (dir, commit) => {
    await commit("built");
    await gitIn(dir, "push", "-q", "origin", "main");
    const bin = await Deno.makeTempDir({ prefix: "factory-history-args-" });
    const seen = `${bin}/args.txt`;
    const real = new TextDecoder().decode(
      (await new Deno.Command("sh", { args: ["-c", "command -v git"] })
        .output()).stdout,
    ).trim();
    // A git that writes down its arguments, one call a line, then is git.
    await Deno.writeTextFile(
      `${bin}/git`,
      `#!/bin/sh\necho "$*" >> '${seen}'\nexec '${real}' "$@"\n`,
    );
    await Deno.chmod(`${bin}/git`, 0o755);
    const path = Deno.env.get("PATH");
    Deno.env.set("PATH", `${bin}:${path}`);
    try {
      await read(dir);
    } finally {
      if (path === undefined) Deno.env.delete("PATH");
      else Deno.env.set("PATH", path);
    }
    const calls = (await Deno.readTextFile(seen)).split("\n").filter(Boolean);
    await Deno.remove(bin, { recursive: true });
    const remote = calls.filter((c) => / (ls-remote|fetch) /.test(c));
    assertEquals(remote.length, 2, calls.join("\n"));
    for (const c of remote) {
      assertStringIncludes(c, "-c core.fsmonitor=false");
      assertStringIncludes(c, "-c core.hooksPath=/dev/null");
    }
  });
});

// Y379 a: a hook set in git config (hook.<name>.command and .event), not
// through core.hooksPath, is turned off for ls-remote and fetch when it is
// global, and refused when the checkout's own config sets it. Its name may
// hold a space or "=" (#241 review F1), so it is turned off through
// GIT_CONFIG_KEY_n, never a -c argument split at its first "=".
// An empty name, from a [hook ""] section, and names with a "." in them
// are turned off too (#241 review H1, L1).
for (
  const name of [
    "planted",
    "my hook",
    "a=b",
    "a\tb",
    "",
    ".",
    "a.enabled",
    "x.command",
  ]
) {
  Deno.test(`history: a hook set in global git config never runs, and is turned off for ls-remote and fetch, named ${JSON.stringify(name)}`, async () => {
    await withRepo(async (dir, commit) => {
      await commit("built");
      await gitIn(dir, "push", "-q", "origin", "main");
      // Loose objects and gc.auto=1, so the fetch's own maintenance runs gc,
      // which starts ref transactions: the planted hook's events.
      for (let i = 0; i < 400; i++) {
        await Deno.writeTextFile(`${dir}/.blob`, `x${i}\n`);
        await gitIn(dir, "hash-object", "-w", ".blob");
      }
      await Deno.remove(`${dir}/.blob`);
      await withGlobalConfig(
        (home) =>
          `[hook "${name}"]\n\tcommand = ${home}/hook\n` +
          `\tevent = reference-transaction\n\tevent = pre-auto-gc\n` +
          `[gc]\n\tauto = 1\n\tautoDetach = false\n` +
          `[maintenance]\n\tautoDetach = false\n`,
        async (home) => {
          const log = `${home}/ran.txt`;
          await Deno.writeTextFile(
            `${home}/hook`,
            `#!/bin/sh\necho "$*" >> '${log}'\n`,
          );
          await Deno.chmod(`${home}/hook`, 0o755);
          const bin = await Deno.makeTempDir({
            prefix: "factory-history-args-",
          });
          const seen = `${bin}/args.txt`;
          const real = new TextDecoder().decode(
            (await new Deno.Command("sh", { args: ["-c", "command -v git"] })
              .output()).stdout,
          ).trim();
          // Each call on one line: its arguments, then its GIT_CONFIG_*
          // variables.
          await Deno.writeTextFile(
            `${bin}/git`,
            `#!/bin/sh\necho "$* || $(env | grep '^GIT_CONFIG_' | sort | tr '\\n' '|')" >> '${seen}'\nexec '${real}' "$@"\n`,
          );
          await Deno.chmod(`${bin}/git`, 0o755);
          const path = Deno.env.get("PATH");
          Deno.env.set("PATH", `${bin}:${path}`);
          try {
            const h = await readHistory(dir, {
              repoVisibility: "private",
              skip: () => false,
            });
            if ("error" in h) throw new Error(h.error);
          } finally {
            if (path === undefined) Deno.env.delete("PATH");
            else Deno.env.set("PATH", path);
          }
          assertEquals(
            await Deno.readTextFile(log).catch(() => ""),
            "",
            "the planted hook ran",
          );
          const calls = (await Deno.readTextFile(seen)).split("\n");
          await Deno.remove(bin, { recursive: true });
          const remote = calls.filter((c) => / (ls-remote|fetch) /.test(c));
          assertEquals(remote.length, 2, calls.join("\n"));
          for (const c of remote) {
            assertStringIncludes(c, "GIT_CONFIG_COUNT=1|");
            assertStringIncludes(c, `GIT_CONFIG_KEY_0=hook.${name}.enabled|`);
            assertStringIncludes(c, "GIT_CONFIG_VALUE_0=false|");
            assertEquals(c.includes("-c hook."), false, c);
          }
        },
      );
    });
  });
}

// #241 review F1: the disables go after any GIT_CONFIG_COUNT entries the
// environment already gives git, which keep working.
Deno.test("history: a GIT_CONFIG_COUNT entry git already gets still applies when a global hook is turned off", async () => {
  await withRepo(async (dir, commit, origin) => {
    const head = await commit("built");
    await gitIn(dir, "push", "-q", "origin", "main");
    // Only the entry below now sends REPO to the origin on this disk.
    await gitIn(dir, "config", "--unset", `url.${origin}.insteadOf`);
    await withGlobalConfig(
      (home) =>
        `[hook "planted"]\n\tcommand = ${home}/hook\n` +
        `\tevent = reference-transaction\n`,
      async (home) => {
        const log = `${home}/ran.txt`;
        await Deno.writeTextFile(
          `${home}/hook`,
          `#!/bin/sh\necho "$*" >> '${log}'\n`,
        );
        await Deno.chmod(`${home}/hook`, 0o755);
        const h = await historyReader({
          env: {
            GIT_CONFIG_COUNT: "1",
            GIT_CONFIG_KEY_0: `url.${origin}.insteadOf`,
            GIT_CONFIG_VALUE_0: `${REPO}.git`,
          },
        })(dir, { repoVisibility: "private", skip: () => false });
        if ("error" in h) throw new Error(h.error);
        assertEquals(h.head, head, "the fetch followed the entry's insteadOf");
        assertEquals(await Deno.readTextFile(log).catch(() => ""), "");
      },
    );
  });
});

Deno.test("history: a hook set in the checkout's own git config is refused, naming only its folder", async () => {
  await withRepo(async (dir, commit) => {
    await commit("built");
    await gitIn(dir, "push", "-q", "origin", "main");
    const names = [
      "mine",
      "my hook",
      "a=b",
      "a\tb",
      "",
      ".",
      "a.enabled",
      "x.command",
    ];
    const config = `${dir}/.git/config`;
    for (
      const [where, name] of [
        ...names.map((n) => ["--local", n]),
        ["--worktree", "mine"],
      ]
    ) {
      for (const old of names.filter(Boolean)) {
        await gitIn(
          dir,
          "config",
          "--local",
          "--unset-all",
          `hook.${old}.command`,
        )
          .catch(() => {});
      }
      if (where === "--worktree") {
        await gitIn(dir, "config", "extensions.worktreeConfig", "true");
      }
      // git config refuses to set an empty name, which a [hook ""] section
      // in the file still gives (#241 review H1).
      const before = await Deno.readTextFile(config);
      if (name === "") {
        await Deno.writeTextFile(
          config,
          `${before}[hook ""]\n\tcommand = /bin/true\n`,
        );
      } else {
        await gitIn(dir, "config", where, `hook.${name}.command`, "/bin/true");
      }
      const h = await readHistory(dir, {
        repoVisibility: "private",
        skip: () => false,
      });
      assertEquals("error" in h, true, `${where} ${JSON.stringify(name)}`);
      const error = (h as { error: string }).error;
      if (name === "") await Deno.writeTextFile(config, before);
      assertStringIncludes(error, `(hook.${name})`, `${where} ${name}`);
      assertStringIncludes(error, dir.split("/").at(-1)!);
      assertEquals(
        error.includes(dir),
        false,
        `${where}: only the folder name`,
      );
    }
    // A key in a [hook] section with no name, such as hook.foo, is no hook,
    // so it is not refused (#241 review of 0860bb6, L1).
    await gitIn(
      dir,
      "config",
      "--worktree",
      "--unset-all",
      "hook.mine.command",
    );
    await Deno.writeTextFile(config, "[hook]\n\tfoo = bar\n", { append: true });
    const h = await readHistory(dir, {
      repoVisibility: "private",
      skip: () => false,
    });
    assertEquals("error" in h ? h.error : "", "", "hook.foo is no hook");
  });
});

// #241 review F1: git refuses a hook name with a newline in it, so no
// config can hold one for the check to miss.
Deno.test("history: git refuses a hook name with a newline", async () => {
  await withRepo(async (dir) => {
    for (const where of ["--local", "--global"]) {
      const out = await new Deno.Command("git", {
        args: ["-C", dir, "config", where, "hook.a\nb.command", "/bin/true"],
        clearEnv: true,
        env: {
          ...NO_GLOBAL_GIT,
          HOME: dir,
          GIT_CONFIG_GLOBAL: `${dir}/.global`,
        },
        stdout: "piped",
        stderr: "piped",
      }).output();
      assertEquals(out.code, 1, where);
      assertStringIncludes(
        new TextDecoder().decode(out.stderr),
        "invalid key (newline)",
      );
    }
  });
});
