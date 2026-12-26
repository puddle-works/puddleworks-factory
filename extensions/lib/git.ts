/**
 * git, as the `round` method runs it to read the app repo's history.
 *
 * @module
 */

/** Run git with args in cwd. */
export type GitRun = (
  args: string[],
  cwd: string,
) => Promise<{ code: number; stdout: string; stderr: string }>;

const decoder = new TextDecoder();

/**
 * git itself, with `env` added to its environment, or, with `clearEnv`, as
 * its only environment. It only reads: status, show, diff, log, ls-tree,
 * rev-parse, symbolic-ref, remote get-url, config --get-all. A git that
 * waits, say for a password, is given up on after `timeoutMs`, and the error
 * says so.
 */
export function gitRunner(
  { timeoutMs = 60_000, env, clearEnv = false }: {
    timeoutMs?: number;
    env?: Record<string, string>;
    clearEnv?: boolean;
  } = {},
): GitRun {
  return async (args, cwd) => {
    const signal = AbortSignal.timeout(timeoutMs);
    // No shell is involved, so each argument stays one; the README says
    // round, visibility and readiness start git.
    // swamp-quality-ignore deno-command
    const run = await new Deno.Command("git", {
      args,
      cwd,
      ...(env ? { env } : {}),
      clearEnv,
      stdin: "null",
      stdout: "piped",
      stderr: "piped",
      signal,
    }).output();
    // Killed at the limit, git leaves only an exit code and says nothing.
    if (signal.aborted && run.code !== 0) {
      throw new Error(
        `git ${args[0]} was given up on after ${timeoutMs / 1000} s`,
      );
    }
    return {
      code: run.code,
      stdout: decoder.decode(run.stdout),
      stderr: decoder.decode(run.stderr),
    };
  };
}

/**
 * What git needs to reach a remote, passed through when set (Y346 a, ADR
 * 0032): an ssh agent, proxies in either case, and where to find CA
 * certificates. No GIT_* variable is among them.
 */
const NETWORK = [
  "SSH_AUTH_SOCK",
  ...["HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "ALL_PROXY"]
    .flatMap((name) => [name, name.toLowerCase()]),
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
];

/**
 * The whole environment git gets for the checkout at `root`, so git's
 * settings in this process, such as GIT_DIR or GIT_WORK_TREE, can't point it
 * at another repo (#237): PATH and HOME, a ceiling so no repo above `root` is
 * read, and, with `network`, what reaching origin needs. Without `network`
 * git reads no global or system config either (Y351 a, ADR 0032), so none can
 * hide a file from these reads or run a command of its own; the fetch keeps
 * them, for an insteadOf or credential helper set there.
 */
export function checkoutEnv(
  root: string,
  { network = false }: { network?: boolean } = {},
): Record<string, string> {
  const env: Record<string, string> = {
    PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin",
    HOME: Deno.env.get("HOME") ?? "/",
    GIT_CEILING_DIRECTORIES: root.replace(/\/[^/]*$/, "") || "/",
  };
  if (!network) {
    env.GIT_CONFIG_GLOBAL = "/dev/null";
    env.GIT_CONFIG_NOSYSTEM = "1";
  }
  for (const name of network ? NETWORK : []) {
    const value = Deno.env.get(name);
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/**
 * git's own line refusing another user's checkout, in today's wording and the
 * older "unsafe repository" one (#242, Y378 a). Only git's first line that
 * starts with "fatal: " is matched, so a warning before it doesn't hide the
 * refusal, and the phrase echoed inside git's own fatal line, or after a
 * newline in it, doesn't count (Y384 c). git's advice line, "To add an
 * exception for this directory, call:", must come straight after it (#243,
 * Y392 a), so a config value echoed in a warning before git's fatal line no
 * longer reads as the refusal: git ends the echo with a quote, so it can't
 * end on the advice line. Three limits remain. A crafted value that echoes
 * the fatal line and the advice line, with a line break after it, is still
 * misread; that takes a deliberately crafted checkout, gives only a wrong
 * reason, and leaks nothing. On Windows, git 2.38 and later puts
 * lines about the owner between the two, so a refusal there shows git's own
 * message again, as before #242 (Y394 a). And a real refusal of a checkout
 * whose path holds a line break splits git's fatal line, so it too shows
 * git's own message, with the full path.
 */
const OTHER_OWNER =
  /^fatal: (detected dubious ownership in repository at '|unsafe repository \(')/;

/** The advice git prints on the line after its ownership refusal. */
const ADVICE = "To add an exception for this directory, call:";

/**
 * Whether git's first stderr line that starts with "fatal: " is its
 * ownership refusal, with git's advice line straight after it (#243, Y392 a).
 */
function refusedForOwner(stderr: string): boolean {
  const lines = stderr.split(/\r?\n/);
  const at = lines.findIndex((line) => line.startsWith("fatal: "));
  return at >= 0 && OTHER_OWNER.test(lines[at]) && lines[at + 1] === ADVICE;
}

/**
 * `root` as an absolute path, resolved against the working folder without
 * reading the filesystem, so "." and ".." become real folders and a symlink
 * keeps its own name (#242, Y380 a). No trailing slash, except for "/".
 */
function resolved(root: string): string {
  const parts: string[] = [];
  const full = root.startsWith("/") ? root : `${Deno.cwd()}/${root}`;
  for (const part of full.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/**
 * Factory's words for git refusing the checkout at `root` because another
 * user owns it, naming it by its folder only (#242, Y370-Y373 a); null for
 * any other result. git advises a global safe.directory, which the local
 * reads never read (Y351 a). The history check's local reads use it too
 * (Y377 a).
 */
export function otherOwner(
  root: string,
  out: { code: number; stderr: string },
): string | null {
  if (out.code !== 128 || !refusedForOwner(out.stderr)) {
    return null;
  }
  const path = resolved(root);
  return `This checkout (${
    path.split("/").at(-1) || path
  }) belongs to another user, so Factory won't read it. Run Factory as ` +
    "the checkout's owner, or clone it again as yourself.";
}

/**
 * git for the checkout at `root`, with only `checkoutEnv`'s environment. A
 * refusal because another user owns it is thrown in Factory's words
 * (`otherOwner`). Every other result comes back as git gave it.
 */
export function checkoutGit(root: string): GitRun {
  const run = gitRunner({ clearEnv: true, env: checkoutEnv(root) });
  return async (args, cwd) => {
    const out = await run(args, cwd);
    const refused = otherOwner(root, out);
    if (refused) throw new Error(refused);
    return out;
  };
}

/** git itself, as `gitRunner` runs it when nothing else is asked. */
export const realGit: GitRun = gitRunner();

/** git's output, or an error that says which command failed and why. */
export async function git(
  run: GitRun,
  args: string[],
  cwd: string,
): Promise<string> {
  const out = await run(args, cwd);
  if (out.code !== 0) {
    throw new Error(
      `git ${args.join(" ")} failed in ${cwd}: ${
        (out.stderr || out.stdout).trim().split("\n").at(-1) ?? ""
      }`,
    );
  }
  return out.stdout;
}

/**
 * What `git status` lists in cwd, untracked files one by one: each entry's
 * two-letter status and its paths as they are on disk, a renamed or copied
 * file's new name and then its old one.
 */
export async function gitStatus(
  run: GitRun,
  cwd: string,
  ...pathspecs: string[]
): Promise<Array<{ status: string; paths: string[] }>> {
  // -z: without it a path with a space or special character is quoted, and a
  // rename is one line, "old -> new".
  const fields = (await git(
    run,
    ["status", "--porcelain", "-z", "--untracked-files=all", ...pathspecs],
    cwd,
  )).split("\0");
  const entries: Array<{ status: string; paths: string[] }> = [];
  for (let i = 0; i < fields.length; i++) {
    if (!fields[i]) continue;
    const status = fields[i].slice(0, 2);
    const paths = [fields[i].slice(3)];
    if (/[RC]/.test(status)) paths.push(fields[++i]);
    entries.push({ status, paths });
  }
  return entries;
}

/**
 * Recheck the exact push a person was shown. Git resolves pushurl and URL
 * rewrites here; reading .git/config alone would miss both. This is a
 * preflight, not a push or a guarantee that the configuration cannot change
 * afterwards. Never echo git's output: a configured URL could contain a
 * credential.
 */
export async function checkPushRequest(
  run: GitRun,
  root: string,
  request: { branch: string; head: string; destination: string },
): Promise<void> {
  const read = async (args: string[]): Promise<string> => {
    const result = await run(args, root);
    if (result.code !== 0) {
      throw new Error("Could not check the push request with git.");
    }
    return result.stdout.replace(/\n$/, "");
  };
  const branch = await read(["symbolic-ref", "--quiet", "HEAD"]);
  if (branch !== `refs/heads/${request.branch}`) {
    throw new Error("The checked-out branch differs from the push request.");
  }
  const head = await read(["rev-parse", "--verify", "HEAD"]);
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) || head !== request.head) {
    throw new Error("The checkout's HEAD differs from the push request.");
  }
  const destinations = await read([
    "remote",
    "get-url",
    "--push",
    "--all",
    "origin",
  ]);
  if (destinations !== request.destination) {
    throw new Error(
      "Git's effective push destination differs from the push request or is not unique.",
    );
  }
  // A push refspec or mirror setting changes which remote branch a push
  // updates, whatever the command names, so neither may be set.
  for (const key of ["remote.origin.push", "remote.origin.mirror"]) {
    const set = await run(["config", "--get-all", key], root);
    if (set.code !== 1) {
      throw new Error(
        `${key} is set in this checkout, so the push could update another ` +
          "remote branch. Remove it first.",
      );
    }
  }
}
