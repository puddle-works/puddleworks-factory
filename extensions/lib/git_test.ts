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
import { checkoutEnv, checkoutGit, gitRunner, realGit } from "./git.ts";
import { withSlowGit } from "./target_testing.ts";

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

Deno.test("git: one that fails in time keeps its own exit code and words", async () => {
  const out = await realGit(["no-such-command"], "/");
  assertEquals(out.code, 1);
  assertEquals(out.stderr.includes("no-such-command"), true, out.stderr);
});

// #237 (review K3): the local reads get only PATH, HOME and the ceiling, even
// when an ssh agent, a proxy or a CA store is set; the history check adds those.
Deno.test("git: checkoutEnv gives the local reads exactly PATH, HOME and the ceiling", async () => {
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
      "HOME",
      "PATH",
    ]);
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
      assertEquals(names.sort(), ["GIT_CEILING_DIRECTORIES", "HOME", "PATH"]);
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
