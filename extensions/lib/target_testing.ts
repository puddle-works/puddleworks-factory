/**
 * Test support: a throwaway checkout of an app repo that `render` accepts.
 *
 * @module
 */
import { checkoutGit, type GitRun, gitRunner } from "./git.ts";
import type { SwampRun } from "./recipe_check.ts";
import { FAKE_HASH, fakeQuality } from "./evidence_testing.ts";

/**
 * A new directory, by its real path, holding `.swamp.yaml` and a `.git` whose
 * origin is `repository` and whose HEAD is `branch`, like a fresh clone made
 * from the template, with nothing committed. No git command runs.
 */
export async function appCheckout(
  repository: string,
  prefix = "app-repo-",
  branch = "main",
): Promise<string> {
  const dir = await Deno.realPath(await Deno.makeTempDir({ prefix }));
  await Deno.writeTextFile(`${dir}/.swamp.yaml`, "tools:\n  - claude\n");
  // objects/ and refs/ make it a repo git reads, with nothing committed yet.
  await Deno.mkdir(`${dir}/.git/objects`, { recursive: true });
  await Deno.mkdir(`${dir}/.git/refs/heads`, { recursive: true });
  await Deno.writeTextFile(`${dir}/.git/HEAD`, `ref: refs/heads/${branch}\n`);
  await Deno.writeTextFile(
    `${dir}/.git/config`,
    `[core]\n\tbare = false\n[remote "origin"]\n\turl = ${repository}.git\n` +
      `\tfetch = +refs/heads/*:refs/remotes/origin/*\n`,
  );
  return dir;
}

/**
 * The environment for the tests' git: PATH and an empty HOME and
 * XDG_CONFIG_HOME, with no system config. Runners clear the inherited
 * environment, so neither global config nor environment-supplied config can
 * change what a test sees (#240, #241, #244). Each repo's own config applies.
 */
export const NO_GLOBAL_GIT: Record<string, string> = (() => {
  const home = Deno.makeTempDirSync({ prefix: "factory-test-home-" });
  globalThis.addEventListener("unload", () => {
    try {
      Deno.removeSync(home, { recursive: true });
    } catch { /* already gone */ }
  });
  return {
    get PATH() {
      return Deno.env.get("PATH") ?? "/usr/bin:/bin";
    },
    HOME: home,
    XDG_CONFIG_HOME: home,
    GIT_CONFIG_GLOBAL: `${home}/.gitconfig`,
    GIT_CONFIG_NOSYSTEM: "1",
  };
})();

/**
 * A plain git runner with a cleared environment, for a test that passes its
 * own runGit. It is not the product's git: Factory reads a checkout with
 * `checkoutGit`, which clears git's environment itself.
 */
export const testGit: GitRun = gitRunner({
  clearEnv: true,
  env: NO_GLOBAL_GIT,
});

/** Run git in dir, failing the test when it fails. */
export async function gitIn(dir: string, ...args: string[]): Promise<string> {
  const out = await new Deno.Command("git", {
    args,
    cwd: dir,
    clearEnv: true,
    env: NO_GLOBAL_GIT,
    stdin: "null",
    stdout: "piped",
    stderr: "piped",
  }).output();
  const text = new TextDecoder().decode(out.stdout);
  if (out.code !== 0) {
    throw new Error(
      `git ${args.join(" ")}: ${new TextDecoder().decode(out.stderr)}`,
    );
  }
  return text;
}

/**
 * Like appCheckout, but a real git repository on `branch`, so methods that
 * run git can read its commits. `commit` commits everything in it.
 */
export async function gitCheckout(
  repository: string,
  prefix = "app-git-",
  branch = "main",
): Promise<{ dir: string; commit: (message?: string) => Promise<string> }> {
  const dir = await Deno.realPath(await Deno.makeTempDir({ prefix }));
  await gitIn(dir, "init", "-q", "-b", branch);
  await gitIn(dir, "config", "user.email", "test@example.com");
  await gitIn(dir, "config", "user.name", "Test");
  await gitIn(dir, "config", "commit.gpgsign", "false");
  // Only the repo's own hooks, none of them: a global one can add trailers.
  await gitIn(dir, "config", "core.hooksPath", ".git/hooks");
  await gitIn(dir, "remote", "add", "origin", `${repository}.git`);
  await Deno.writeTextFile(`${dir}/.swamp.yaml`, "tools:\n  - claude\n");
  const commit = async (message = "change") => {
    await gitIn(dir, "add", "-A");
    await gitIn(dir, "commit", "-q", "--allow-empty", "-m", message);
    return (await gitIn(dir, "rev-parse", "HEAD")).trim();
  };
  return { dir, commit };
}

/**
 * render's arguments with `specDigest` the SHA-256 of the spec's text, inline
 * or in a file, as a person approving it would take it. A digest already
 * given is kept.
 */
export async function approved<T extends Record<string, unknown>>(
  args: T,
): Promise<T & { specDigest: string }> {
  const spec = String(args.spec);
  const text = spec.trim().startsWith("{")
    ? spec
    : await Deno.readTextFile(spec);
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  const specDigest = Array.from(
    new Uint8Array(hash),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
  return { specDigest, ...args };
}

/**
 * Give a checkout made by gitCheckout an origin git can fetch from and push
 * to: a new bare repo on this disk, which git uses in place of `repository`.
 * Its path is returned, for the test to remove.
 */
export async function withOrigin(
  dir: string,
  repository: string,
): Promise<string> {
  const origin = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "app-origin-" }),
  );
  await gitIn(origin, "init", "-q", "--bare", "-b", "main");
  await gitIn(dir, "config", `url.${origin}.insteadOf`, `${repository}.git`);
  return origin;
}

/**
 * A history with one clean commit, for tests that are not about it: what
 * `readHistory` in a method's context gives instead of running git.
 */
export const cleanHistory = () =>
  Promise.resolve({
    head: "a".repeat(40),
    dirty: [],
    files: [],
    messages: [],
    people: [],
    commits: 1,
    notRead: [],
  });

/** Give `fn` an environment whose git waits instead of answering. */
export async function withSlowGit(
  fn: (env: Record<string, string>) => Promise<void>,
): Promise<void> {
  const bin = await Deno.makeTempDir({ prefix: "slow-git-" });
  try {
    await Deno.writeTextFile(`${bin}/git`, "#!/bin/sh\nexec sleep 30\n");
    await Deno.chmod(`${bin}/git`, 0o755);
    await fn({ PATH: `${bin}:${Deno.env.get("PATH")}` });
  } finally {
    await Deno.remove(bin, { recursive: true });
  }
}

/**
 * Runs `fn` with a git on PATH that treats every repo as another user's, as
 * git does for a checkout owned by someone else (#242). The real git does the
 * work; only its ownership check is told to fail.
 */
export async function withOtherOwnerGit<T>(fn: () => Promise<T>): Promise<T> {
  const real = new TextDecoder().decode(
    (await new Deno.Command("sh", { args: ["-c", "command -v git"] }).output())
      .stdout,
  ).trim();
  const bin = await Deno.makeTempDir({ prefix: "other-owner-git-" });
  await Deno.writeTextFile(
    `${bin}/git`,
    `#!/bin/sh\nGIT_TEST_ASSUME_DIFFERENT_OWNER=1 exec '${real}' "$@"\n`,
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

/** A list of names for the visibility check that no fixture has. */
export const NAMES_FILE = new URL("./testdata/names.txt", import.meta.url)
  .pathname;

/** Why a test's app is private, as the visibility method takes it. */
export const PRIVATE_REASON = {
  privateReason: "It names a client's systems",
  privateUntil: "The client agrees",
  publicWhen: "The client's yes",
};

/**
 * Make the manifest.yaml in dir say `version`, as the checkout of a build
 * published at that version did. render names today's version, and a build
 * result only records the version the build is (ADR 0022).
 */
export async function builtAs(dir: string, version: string): Promise<void> {
  const path = `${dir}/manifest.yaml`;
  const text = await Deno.readTextFile(path);
  if (!/^version: .*$/m.test(text)) {
    throw new Error(`${path} has no version: line`);
  }
  await Deno.writeTextFile(
    path,
    text.replace(/^version: .*$/m, `version: ${JSON.stringify(version)}`),
  );
}

/**
 * The checkout of the build in hand of app `name`, as result finds it: the
 * later request's being built, if the requests record names one, else the
 * draft's.
 */
export function checkoutInHand(
  store: { get(key: string): unknown },
  name: string,
): string {
  const recorded = store.get(`requests-${name}`) as {
    building?: string | null;
    requests?: Array<{ id: string; targetDir: string }>;
  } | undefined;
  const later = recorded?.requests?.find((r) => r.id === recorded.building);
  return later?.targetDir ??
    (store.get(name) as { targetDir: string }).targetDir;
}

/**
 * Record a ready readiness check of the build in hand of app `name` at
 * `version`, as readiness writes one after the latest render or adoption: a
 * build result records a published version only for a build that was ready
 * (#235). A reuse build's checkout is the one its reuse record names. Its
 * content hash is FAKE_HASH, which `tied` gives result's quality run.
 */
export function readyInHand(
  store: {
    get(key: string): unknown;
    set(key: string, value: Record<string, unknown>): unknown;
  },
  name: string,
  version: string,
): void {
  const recorded = store.get(`requests-${name}`) as {
    building?: string | null;
    requests?: Array<{ id: string }>;
  } | undefined;
  const later = recorded?.requests?.find((r) => r.id === recorded.building);
  store.set(later ? `readiness-${name}.${later.id}` : `readiness-${name}`, {
    name,
    targetDir: store.get(name)
      ? checkoutInHand(store, name)
      : (store.get(`reuse-${name}`) as { targetDir: string }).targetDir,
    ...(later ? { request: later.id } : {}),
    ready: true,
    package: null,
    version,
    visibility: null,
    recommendation: null,
    reviewFile: "",
    review: null,
    criteria: [],
    blockers: [],
    contentHash: FAKE_HASH,
    summary: "",
    pullRequest: null,
    commit: null,
    assessedAt: new Date(Date.now() + 60_000).toISOString(),
  });
}

/** The commit `tied` git says the checkout's HEAD and any buildRef are. */
export const TIED_COMMIT = "c5aaad329c9ceb4edc0504a98ff5d6e5528ac8fd";

/**
 * `ctx` whose git says each commit result resolves (#235) is TIED_COMMIT,
 * and that the checkout has no changes (Y344 a), for a test whose checkout
 * has no commits or not that one. Every other git command goes to the
 * context's own, or to the product's own local git, `checkoutGit`, for the
 * folder it runs in.
 */
export function tiedGit<C extends object>(
  ctx: C & { runGit?: GitRun },
): C & { runGit: GitRun } {
  const git = ctx.runGit ?? ((args, cwd) => checkoutGit(cwd)(args, cwd));
  return {
    ...ctx,
    runGit: (args, cwd) =>
      args[0] === "rev-parse" && args.at(-1)?.endsWith("^{commit}")
        ? Promise.resolve({ code: 0, stdout: `${TIED_COMMIT}\n`, stderr: "" })
        : args[0] === "status"
        ? Promise.resolve({ code: 0, stdout: "", stderr: "" })
        : git(args, cwd),
  };
}

/**
 * `ctx` for a result that records a published version, in a test not about
 * its tie to buildRef (#235): its git is tiedGit's, and its quality run
 * reports FAKE_HASH, as readyInHand records. Every other swamp command goes
 * to the context's own.
 */
export function tied<C extends object>(
  ctx: C & { runGit?: GitRun; runSwamp?: SwampRun },
): C & { runGit: GitRun; runSwamp: SwampRun } {
  const swamp = ctx.runSwamp;
  return {
    ...tiedGit(ctx),
    runSwamp: (args, cwd, timeoutMs) => {
      const quality = fakeQuality(args);
      if (quality) return quality;
      if (swamp) return swamp(args, cwd, timeoutMs);
      throw new Error(`unexpected swamp call in a test: ${args.join(" ")}`);
    },
  };
}

/** A named pipe at `path`: a read of it waits for a writer that never comes. */
export async function makeFifo(path: string): Promise<void> {
  const out = await new Deno.Command("mkfifo", { args: [path] }).output();
  if (!out.success) throw new Error(`mkfifo ${path} failed`);
}

/** `promise`, or "late" when it hasn't settled within `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<T | "late"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<"late">((done) => timer = setTimeout(() => done("late"), ms)),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * `promise`, failing the test when it hasn't settled within `seconds`. Then
 * the pipe at `fifo` is opened for reading and writing and closed, which
 * never blocks, so a read left waiting on it ends and the suite doesn't hang.
 */
export async function settlesWithin<T>(
  promise: Promise<T>,
  fifo: string,
  seconds = 5,
): Promise<T> {
  const settled = promise.then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  const first = await within(settled, seconds * 1000);
  if (first === "late") {
    await new Deno.Command("sh", {
      args: ["-c", 'exec 3<>"$1"; exec 3>&-', "sh", fifo],
    }).output();
    await within(settled, 2000);
    throw new Error(`still waiting after ${seconds}s on ${fifo}`);
  }
  if ("error" in first) throw first.error;
  return first.value;
}

/**
 * A copy of checkout `dir` at `name` inside `parent`, which the checkout
 * recheck still takes for `dir`'s checkout: its `.git` holds only `dir`'s
 * config and HEAD, which git doesn't take for a repo. So only
 * GIT_CEILING_DIRECTORIES keeps git from reading `parent` for it (#237).
 */
export async function folderIn(
  parent: string,
  dir: string,
  name = "inner",
): Promise<string> {
  const inner = `${parent}/${name}`;
  const cp = await new Deno.Command("cp", { args: ["-a", dir, inner] })
    .output();
  if (cp.code !== 0) throw new Error(`cp -a ${dir} ${inner} failed`);
  await Deno.remove(`${inner}/.git`, { recursive: true });
  await Deno.mkdir(`${inner}/.git`);
  await Deno.copyFile(`${dir}/.git/config`, `${inner}/.git/config`);
  await Deno.writeTextFile(`${inner}/.git/HEAD`, "ref: refs/heads/main\n");
  return inner;
}

/**
 * Runs `fn` with HOME set to a new folder whose `.gitconfig` is `config`,
 * for tests of what global git config reaches (Y351 a). Run any git the test
 * itself needs before this, or inside it on purpose.
 */
export async function withGlobalConfig<T>(
  config: (home: string) => string,
  fn: (home: string) => Promise<T>,
): Promise<T> {
  const home = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-home-" }),
  );
  await Deno.writeTextFile(`${home}/.gitconfig`, config(home));
  const before = Deno.env.get("HOME");
  Deno.env.set("HOME", home);
  try {
    return await fn(home);
  } finally {
    if (before === undefined) Deno.env.delete("HOME");
    else Deno.env.set("HOME", before);
    await Deno.remove(home, { recursive: true });
  }
}
