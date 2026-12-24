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
import { gitRunner, realGit } from "./git.ts";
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
