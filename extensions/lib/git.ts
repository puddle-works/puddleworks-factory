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
 * rev-parse. A git that waits, say for a password, is given up on after
 * `timeoutMs`, and the error says so.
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
