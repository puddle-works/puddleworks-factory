/**
 * Tests for how the Factory runs git: a git that waits is given up on, and
 * the error says so.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/git_test.ts
 *
 * @module
 */
import { assertEquals, assertRejects } from "jsr:@std/assert@1.0.19";
import {
  checkoutEnv,
  checkoutGit,
  gitRunner,
  gitStatus,
  realGit,
} from "./git.ts";
import {
  gitCheckout,
  gitIn,
  NO_GLOBAL_GIT,
  testGit,
  withGlobalConfig,
  withOtherOwnerGit,
  withSlowGit,
} from "./target_testing.ts";

// puddleworks-factory#157: git killed at the time limit exits with nothing on
// stderr, so without this the error only says that git failed.
Deno.test("git: one that waits is given up on, and the error says so and how long it had", async () => {
  await withSlowGit(async (env) => {
    const error = await assertRejects(
      () => gitRunner({ timeoutMs: 200, env })(["rev-parse", "HEAD"], "/"),
      Error,
    );
    assertEquals(
      error.message,
      "git rev-parse was given up on after 0.2 s",
    );
  });
});

// #244 L1 (Y393 a): run with a cleared environment, so inherited git config
// can't change the outcome. This no longer covers realGit's inherited-env
// branch directly; pushCheck's tests still exercise it.
Deno.test("git: one that fails in time keeps its own exit code and words", async () => {
  const out = await gitRunner({ clearEnv: true, env: NO_GLOBAL_GIT })(
    ["no-such-command"],
    "/",
  );
  assertEquals(out.code, 1);
  assertEquals(out.stderr.includes("no-such-command"), true, out.stderr);
});

// #237 (review K3, Y351 a): the local reads get only PATH, HOME, the ceiling
// and no global or system config, even
// when an ssh agent, a proxy or a CA store is set; the history check adds those.
Deno.test("git: checkoutEnv gives the local reads exactly PATH, HOME, the ceiling and no global config", async () => {
  const set = {
    SSH_AUTH_SOCK: "/tmp/agent.sock",
    HTTPS_PROXY: "http://proxy.example:3128",
    SSL_CERT_FILE: "/etc/ssl/cert.pem",
    PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin",
  };
  const before = Object.fromEntries(
    Object.keys(set).map((k) => [k, Deno.env.get(k)]),
  );
  for (const [k, v] of Object.entries(set)) Deno.env.set(k, v);
  try {
    assertEquals(Object.keys(checkoutEnv("/work/app")).sort(), [
      "GIT_CEILING_DIRECTORIES",
      "GIT_CONFIG_GLOBAL",
      "GIT_CONFIG_NOSYSTEM",
      "HOME",
      "PATH",
    ]);
    // No global or system config for the local reads (Y351 a).
    assertEquals(checkoutEnv("/work/app").GIT_CONFIG_GLOBAL, "/dev/null");
    assertEquals(checkoutEnv("/work/app").GIT_CONFIG_NOSYSTEM, "1");
    assertEquals(
      checkoutEnv("/work/app").GIT_CEILING_DIRECTORIES,
      "/work",
    );
    assertEquals(
      Object.keys(checkoutEnv("/work/app", { network: true })).sort(),
      [
        "GIT_CEILING_DIRECTORIES",
        "HOME",
        "HTTPS_PROXY",
        "PATH",
        "SSH_AUTH_SOCK",
        "SSL_CERT_FILE",
      ],
    );
    // And the git checkoutGit runs gets just those.
    const bin = await Deno.makeTempDir({ prefix: "factory-git-env-" });
    await Deno.writeTextFile(`${bin}/git`, "#!/bin/sh\nenv\n");
    await Deno.chmod(`${bin}/git`, 0o755);
    Deno.env.set("PATH", `${bin}:${before.PATH ?? "/usr/bin:/bin"}`);
    try {
      const out = await checkoutGit(bin)(["status"], bin);
      const names = out.stdout.trim().split("\n").map((l) => l.split("=")[0])
        .filter((n) => !["PWD", "SHLVL", "_", "OLDPWD"].includes(n));
      assertEquals(names.sort(), [
        "GIT_CEILING_DIRECTORIES",
        "GIT_CONFIG_GLOBAL",
        "GIT_CONFIG_NOSYSTEM",
        "HOME",
        "PATH",
      ]);
    } finally {
      await Deno.remove(bin, { recursive: true });
    }
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
    }
  }
});

// Y351 a: global config can hide a file from the clean check, or run a
// command of its own while git only reads, so the local reads go without it.
Deno.test("git: the local reads ignore global config that hides a file or runs a command", async () => {
  const { dir, commit } = await gitCheckout(
    "https://github.com/example/tide-times",
    "factory-global-",
  );
  try {
    await commit("built");
    // gitCheckout's own hooksPath would win over the global one.
    await gitIn(dir, "config", "--unset", "core.hooksPath");
    await Deno.writeTextFile(`${dir}/secret.txt`, "left behind\n");
    await withGlobalConfig(
      (home) =>
        `[core]\n\texcludesFile = ${home}/ignore\n` +
        `\tfsmonitor = ${home}/fsmonitor.sh\n\thooksPath = ${home}/hooks\n`,
      async (home) => {
        const ran = `${home}/ran.txt`;
        await Deno.writeTextFile(`${home}/ignore`, "secret.txt\n");
        await Deno.mkdir(`${home}/hooks`);
        for (
          const script of [
            `${home}/fsmonitor.sh`,
            `${home}/hooks/post-index-change`,
          ]
        ) {
          await Deno.writeTextFile(
            script,
            `#!/bin/sh\necho "$0" >> '${ran}'\nexit 1\n`,
          );
          await Deno.chmod(script, 0o755);
        }
        // An older timestamp than the index holds makes git status refresh
        // the index and write it, which runs post-index-change.
        const earlier = new Date(Date.now() - 60_000);
        for (const entry of Deno.readDirSync(dir)) {
          if (entry.isFile) {
            Deno.utimeSync(`${dir}/${entry.name}`, earlier, earlier);
          }
        }
        const status = await gitStatus(checkoutGit(dir), dir);
        assertEquals(
          status.flatMap((e) => e.paths).includes("secret.txt"),
          true,
          JSON.stringify(status),
        );
        const commands = await Deno.readTextFile(ran).catch(() => "");
        assertEquals(commands, "");
      },
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// Y379 a (#241): git 2.55.0 runs hooks set in git config, which the history
// check turns off, so the tests need that git or newer, first on PATH. An
// older one fails here by name instead of passing those tests quietly.
// FACTORY_SKIP_GITHOOKS=1 skips it on purpose, and the run then lists it as
// ignored: CI sets it only when the runner's git is older (Y381 b).
const GIT_VERSION = (await realGit(["--version"], "/")).stdout.trim();
const OLD_GIT = (() => {
  const [major, minor] = (/git version (\d+)\.(\d+)/.exec(GIT_VERSION) ?? [])
    .slice(1).map(Number);
  return !(major > 2 || (major === 2 && minor >= 55));
})();
Deno.test({
  name:
    "test helpers: the git first on PATH is 2.55.0 or newer, so hooks set in git config are tested",
  ignore: OLD_GIT && Deno.env.get("FACTORY_SKIP_GITHOOKS") === "1",
  fn() {
    assertEquals(
      OLD_GIT,
      false,
      `${GIT_VERSION}: put git 2.55.0 or newer first on PATH, or set ` +
        "FACTORY_SKIP_GITHOOKS=1 to skip this test on purpose",
    );
  },
});

// #241 U4 and system config: the tests' own git reads no global config a
// GIT_CONFIG_GLOBAL in the user's environment names, and no system config,
// even one GIT_CONFIG_SYSTEM names.
Deno.test("test helpers: gitIn and testGit read no config GIT_CONFIG_GLOBAL or GIT_CONFIG_SYSTEM names", async () => {
  const dir = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-test-git-" }),
  );
  try {
    await Deno.writeTextFile(`${dir}/planted`, "[factory]\n\tplanted = yes\n");
    for (const name of ["GIT_CONFIG_GLOBAL", "GIT_CONFIG_SYSTEM"]) {
      const before = Deno.env.get(name);
      Deno.env.set(name, `${dir}/planted`);
      try {
        await assertRejects(
          () => gitIn(dir, "config", "--get", "factory.planted"),
          Error,
          undefined,
          `gitIn, ${name}`,
        );
        const out = await testGit(["config", "--get", "factory.planted"], dir);
        assertEquals(out.code, 1, `testGit, ${name}`);
      } finally {
        if (before === undefined) Deno.env.delete(name);
        else Deno.env.set(name, before);
      }
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// #244: a caller's command-line config in the environment must not reach
// either test helper, while the checkout's own config still applies.
for (const source of ["count", "parameters"] as const) {
  Deno.test(`test helpers: ${source} environment config does not reach git`, async () => {
    const dir = await Deno.makeTempDir({ prefix: "factory-test-env-" });
    const names = [
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_KEY_0",
      "GIT_CONFIG_VALUE_0",
      "GIT_CONFIG_PARAMETERS",
    ];
    const before = names.map((name) => Deno.env.get(name));
    try {
      for (const name of names) Deno.env.delete(name);
      await gitIn(dir, "init", "-q");
      await gitIn(dir, "config", "factory.local", "kept");
      if (source === "count") {
        Deno.env.set("GIT_CONFIG_COUNT", "1");
        Deno.env.set("GIT_CONFIG_KEY_0", "factory.planted");
        Deno.env.set("GIT_CONFIG_VALUE_0", "yes");
      } else {
        Deno.env.set("GIT_CONFIG_PARAMETERS", "'factory.planted=yes'");
      }
      const out = await testGit(["config", "--get", "factory.planted"], dir);
      assertEquals(out.code, 1, `testGit inherited ${source}`);
      assertEquals(out.stdout, "", `testGit returned ${source}`);
      await assertRejects(
        () => gitIn(dir, "config", "--get", "factory.planted"),
        Error,
        undefined,
        `gitIn inherited ${source}`,
      );
      assertEquals(
        await gitIn(dir, "config", "--get", "factory.local"),
        "kept\n",
      );
    } finally {
      names.forEach((name, i) => {
        if (before[i] === undefined) Deno.env.delete(name);
        else Deno.env.set(name, before[i]!);
      });
      await Deno.remove(dir, { recursive: true });
    }
  });
}

// #242 review F2: result passes its targetDir as given, so a trailing slash
// must still name the checkout's folder, not an empty one.
Deno.test("git: another user's checkout is named by its folder, with or without trailing slashes, and / by itself", async () => {
  const { dir } = await gitCheckout(
    "https://github.com/example/tide-times",
    "factory-owner-",
  );
  const name = dir.split("/").at(-1)!;
  try {
    // A root of "/" has no folder name, so the root itself names it.
    const rows = [[dir, name], [`${dir}/`, name], [`${dir}//`, name], [
      "/",
      "/",
    ]];
    for (const [root, shown] of rows) {
      const e = await withOtherOwnerGit(() =>
        assertRejects(
          () => checkoutGit(root)(["status", "--porcelain"], dir),
          Error,
        )
      );
      assertEquals(
        e.message.startsWith(
          `This checkout (${shown}) belongs to another user`,
        ),
        true,
        `${root}: ${e.message}`,
      );
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// #242 Y380 a: a relative root is resolved against the working folder before
// it is named, so "." and ".." get a real folder's name; a symlinked root
// keeps the link's own name, since naming never reads the filesystem.
Deno.test("git: a relative root is named by the folder it resolves to, and a symlink by its own name", async () => {
  const { dir } = await gitCheckout(
    "https://github.com/example/tide-times",
    "factory-owner-",
  );
  const name = dir.split("/").at(-1)!;
  const links = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-links-" }),
  );
  await Deno.mkdir(`${dir}/sub`);
  await Deno.symlink(dir, `${links}/tide-link`);
  const before = Deno.cwd();
  try {
    const rows: [string, string, string][] = [
      [dir, ".", name],
      [`${dir}/sub`, "..", name],
      [dir, "./sub/..", name],
      [before, `${links}/tide-link`, "tide-link"],
    ];
    for (const [from, root, shown] of rows) {
      Deno.chdir(from);
      const e = await withOtherOwnerGit(() =>
        assertRejects(
          () => checkoutGit(root)(["status", "--porcelain"], dir),
          Error,
        )
      );
      assertEquals(
        e.message.startsWith(
          `This checkout (${shown}) belongs to another user`,
        ),
        true,
        `${root} from ${from}: ${e.message}`,
      );
    }
  } finally {
    Deno.chdir(before);
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(links, { recursive: true });
  }
});

// A git on PATH that prints `stderr` and exits with `code`, for wordings the
// installed git doesn't give.
async function withFakeGit<T>(
  stderr: string,
  code: number,
  fn: () => Promise<T>,
): Promise<T> {
  const bin = await Deno.makeTempDir({ prefix: "fake-git-" });
  await Deno.writeTextFile(`${bin}/stderr`, stderr);
  await Deno.writeTextFile(
    `${bin}/git`,
    `#!/bin/sh\ncat '${bin}/stderr' >&2\nexit ${code}\n`,
  );
  await Deno.chmod(`${bin}/git`, 0o755);
  const before = Deno.env.get("PATH");
  Deno.env.set("PATH", `${bin}:${before ?? "/usr/bin:/bin"}`);
  try {
    return await fn();
  } finally {
    if (before === undefined) Deno.env.delete("PATH");
    else Deno.env.set("PATH", before);
    await Deno.remove(bin, { recursive: true });
  }
}

// #242 Y378 a: git's ownership refusal is its "fatal: " line, in today's
// wording or the older "unsafe repository" one; the phrase echoed anywhere
// else, or the line with another exit code, keeps git's own reason.
Deno.test("git: only git's fatal ownership line, old or new wording, with exit 128 gets Factory's words", async () => {
  const at = "/srv/other/tide-times";
  const advice = "To add an exception for this directory, call:\n\n" +
    `\tgit config --global --add safe.directory ${at}\n`;
  const refused: [string, string][] = [
    [
      "new wording",
      `fatal: detected dubious ownership in repository at '${at}'\n${advice}`,
    ],
    [
      "old wording",
      `fatal: unsafe repository ('${at}' is owned by someone else)\n${advice}`,
    ],
    // Y384 c: git's first "fatal: " line counts, even after a warning.
    [
      "a warning first",
      "warning: unable to access '/etc/gitattributes': Permission denied\n" +
      `fatal: detected dubious ownership in repository at '${at}'\n${advice}`,
    ],
    // #243: the advice line is compared whole, so CRLF line ends still count.
    [
      "CRLF line ends",
      `fatal: detected dubious ownership in repository at '${at}'\r\n` +
      advice.replaceAll("\n", "\r\n"),
    ],
  ];
  for (const [what, stderr] of refused) {
    const e = await withFakeGit(stderr, 128, () =>
      assertRejects(
        () => checkoutGit(at)(["status", "--porcelain"], "/"),
        Error,
      ));
    assertEquals(
      e.message.startsWith("This checkout (tide-times) belongs to another"),
      true,
      `${what}: ${e.message}`,
    );
    assertEquals(e.message.includes(at), false, `${what}: ${e.message}`);
  }
  const kept: [string, string, number][] = [
    [
      "the phrase only echoed",
      "fatal: ambiguous argument 'detected dubious ownership in repository': unknown revision\n",
      128,
    ],
    [
      "the old phrase only echoed",
      "fatal: pathspec 'unsafe repository ('x' is owned by someone else)' did not match\n",
      128,
    ],
    // Review G1: git's full refusal text counts only at the start of its
    // line, and only with what git puts after the phrase.
    [
      "the new text mid-line",
      `error: hook said fatal: detected dubious ownership in repository at '${at}'\n`,
      128,
    ],
    [
      "the old text mid-line",
      `error: hook said fatal: unsafe repository ('${at}' is owned by someone else)\n`,
      128,
    ],
    [
      'the new phrase without " at \'"',
      "fatal: detected dubious ownership in repository settings: bad config\n",
      128,
    ],
    [
      'the old phrase without "(\'"',
      "fatal: unsafe repository: bare checkout refused\n",
      128,
    ],
    // Y384 c: only git's first "fatal: " line counts, so an argument with a
    // newline in it can't put the refusal on a later line.
    [
      "the full text quoted inside the first fatal line",
      `fatal: ambiguous argument 'fatal: detected dubious ownership in repository at '${at}'': unknown revision\n`,
      128,
    ],
    [
      "the refusal after a newline in an echoed argument",
      `fatal: ambiguous argument 'a\nfatal: detected dubious ownership in repository at '${at}'': unknown revision\n`,
      128,
    ],
    // #243 Y392 a: a warning that echoes a config value holding a newline
    // can make the first "fatal: " line read as the refusal; without git's
    // advice line straight after it, it isn't one.
    [
      "the refusal echoed in a warning, without git's advice line after it",
      "warning: ignoring unknown core.fsyncMethod value 'x\n" +
      `fatal: detected dubious ownership in repository at '${at}''\n` +
      "fatal: ambiguous argument 'HEAD': unknown revision or path not in the working tree.\n",
      128,
    ],
    // #243: only git's exact advice line, straight after its ownership line.
    [
      "the advice line, but not straight after the fatal line",
      `fatal: detected dubious ownership in repository at '${at}'\n\n${advice}`,
      128,
    ],
    [
      "another line starting like the advice",
      `fatal: detected dubious ownership in repository at '${at}'\n` +
      "To add an exception, see the docs.\n",
      128,
    ],
    [
      "the advice line after another fatal line",
      `fatal: ambiguous argument 'HEAD': unknown revision\n${advice}`,
      128,
    ],
    [
      // Review F1: the advice line too, so only the exit code keeps it.
      "another exit code",
      `fatal: detected dubious ownership in repository at '${at}'\n${advice}`,
      1,
    ],
    // Review F2: only git's first fatal line counts, even when a later one is
    // the full refusal with its advice line.
    [
      "the full refusal after another fatal line",
      "fatal: ambiguous argument 'HEAD': unknown revision\n" +
      `fatal: detected dubious ownership in repository at '${at}'\n${advice}`,
      128,
    ],
    // Review F3: the advice line must be exactly git's, and after the fatal
    // line, not before it.
    [
      "the advice line closed by an echo's quote",
      `fatal: detected dubious ownership in repository at '${at}'\n` +
      "To add an exception for this directory, call:'\n",
      128,
    ],
    [
      "the advice line before the fatal line",
      "To add an exception for this directory, call:\n" +
      `fatal: detected dubious ownership in repository at '${at}'\n`,
      128,
    ],
  ];
  for (const [what, stderr, code] of kept) {
    // A kept row wrongly refused fails here, by assertion, with Factory's words.
    const out = await withFakeGit(
      stderr,
      code,
      () =>
        checkoutGit(at)(["status", "--porcelain"], "/").catch(
          (error: unknown) => ({
            code: null,
            stderr: error instanceof Error ? error.message : String(error),
          }),
        ),
    );
    assertEquals([out.code, out.stderr], [code, stderr], what);
  }
});

// #243 Y392 a: the case #243 reports, with the git on PATH. A checkout's own
// config value holding a newline is echoed in git's warning, so the first
// "fatal: " line reads as the refusal, but the read failed for another reason.
Deno.test("git: a config value echoed in a warning isn't taken for another user's checkout", async () => {
  const dir = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-echo-" }),
  );
  try {
    await gitIn(dir, "init", "-q");
    await Deno.writeTextFile(
      `${dir}/.git/config`,
      "[core]\n\tfsyncMethod = " +
        `"x\\nfatal: detected dubious ownership in repository at '${dir}'"\n`,
      { append: true },
    );
    const out = await checkoutGit(dir)(["rev-parse", "HEAD"], dir).catch(
      (error: unknown) => ({
        code: null,
        stderr: error instanceof Error ? error.message : String(error),
      }),
    );
    assertEquals(
      out.stderr.includes("belongs to another user"),
      false,
      out.stderr,
    );
    assertEquals(out.code, 128);
    assertEquals(
      out.stderr.split("\n").find((line) => line.startsWith("fatal: ")),
      `fatal: detected dubious ownership in repository at '${dir}''`,
      out.stderr,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// #242: only git's ownership refusal gets Factory's words; any other failure
// of a local read keeps git's own exit code and reason.
Deno.test("git: a local read that fails for another reason keeps git's own reason", async () => {
  const dir = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-not-repo-" }),
  );
  try {
    const out = await checkoutGit(dir)(["status", "--porcelain"], dir).catch(
      (error: unknown) => ({
        code: null,
        stderr: error instanceof Error ? error.message : String(error),
      }),
    );
    assertEquals(out.stderr.includes("not a git repository"), true, out.stderr);
    assertEquals(out.code, 128);
    assertEquals(out.stderr.includes("belongs to another user"), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
