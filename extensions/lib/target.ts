/**
 * Where a draft may be written: the root of a checkout of the approved app
 * repo, never the Factory's own checkout.
 *
 * `render` calls {@link checkTarget} before it writes anything, and
 * {@link checkOutputPath} for each file. Both read the filesystem and git's
 * own files only; they run no command. They confine what `render` writes, not
 * what an agent does with its own tools.
 *
 * @module
 */

/** The Factory's package name, as its manifest names it. */
export const FACTORY_PACKAGE = "@puddleworks/puddleworks-factory";

/** The Factory's repo, as `owner/name`. */
export const FACTORY_REPO = "puddle-works/puddleworks-factory";

/** What is known about a checkout once it is accepted. */
export interface Target {
  /** The checkout's real, absolute path. */
  root: string;
  /** Its origin, as `owner/name` for GitHub or a host-qualified path. */
  origin: string;
  /** The branch checked out, or null on a detached HEAD. */
  branch: string | null;
}

/**
 * `owner/name` of a GitHub repo URL, in lower case: https, ssh or scp form,
 * with or without `.git`. Null for anything else. A login in the URL is
 * dropped, so the result never holds a token.
 */
export function githubRepo(url: string): string | null {
  const m = url.trim().match(
    /^(?:(?:https|ssh|git):\/\/(?:[^@/]+@)?github\.com(?::\d+)?\/|(?:[^@/]+@)?github\.com:)([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i,
  );
  return m ? `${m[1]}/${m[2]}`.toLowerCase() : null;
}

/** An Amp-hosted project's HTTPS identity, keeping its path's case. */
function ampRepo(url: string): string | null {
  const m = url.trim().match(
    /^https:\/\/ampcode\.com\/@([A-Za-z0-9_-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/i,
  );
  return m && m[2] !== "." && m[2] !== ".."
    ? `ampcode.com/@${m[1]}/${m[2]}`
    : null;
}

/**
 * A host-qualified identity, so identical paths on different hosts never
 * match. Only GitHub and Amp are supported: null for any other host, so no
 * later step can mistake its repo for a GitHub one.
 */
export function repoIdentity(url: string): string | null {
  const github = githubRepo(url);
  return github === null ? ampRepo(url) : `github.com/${github}`;
}

/** Keep existing GitHub diagnostics, while naming the host for other origins. */
const showRepo = (identity: string) => identity.replace(/^github\.com\//, "");

async function readText(path: string): Promise<string | null> {
  try {
    return await Deno.readTextFile(path);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return null;
    throw e;
  }
}

async function lstat(path: string): Promise<Deno.FileInfo | null> {
  try {
    return await Deno.lstat(path);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return null;
    throw e;
  }
}

/**
 * Throw, in plain words and with no machine path, unless the checkout at
 * `root` has nothing at manifest.yaml or a regular file this user can read,
 * before anything reads it (#236, #238).
 */
export async function refuseManifestProblem(root: string): Promise<void> {
  const kind = await kindOf(`${root}/manifest.yaml`);
  if (kind === "folder") {
    throw new Error(
      "manifest.yaml is a folder in the checkout, where the app's manifest " +
        "goes. Move it out of the way, then run this again. Nothing was " +
        "written.",
    );
  }
  if (kind === "other") {
    throw new Error(
      "manifest.yaml in the checkout isn't a regular file, where the app's " +
        "manifest goes. Replace it with the manifest file or move it out of " +
        "the way, then run this again. Nothing was written.",
    );
  }
  if (kind === "unreadable") {
    throw new Error(
      "manifest.yaml in the checkout can't be read. Let this user read it, " +
        "then run this again. Nothing was written.",
    );
  }
}

/** `path` resolved against `base` when it is relative. */
const against = (base: string, path: string) =>
  path.startsWith("/") ? path : `${base}/${path}`;

/** The parent directory of an absolute path, or null at `/`. */
function parent(path: string): string | null {
  if (path === "/") return null;
  const slash = path.lastIndexOf("/");
  return slash <= 0 ? "/" : path.slice(0, slash);
}

/**
 * What is at `path`, found without reading it, so a named pipe found there is
 * never waited on: nothing, a folder, a regular file this user can or can't read,
 * or anything else (a pipe, a socket, a device, or a symlink that loops,
 * leads nowhere or leads to anything but a regular file).
 *
 * The type is checked by path, and the file is then opened here, and read by
 * its caller, by path again. A named pipe swapped in between could still make
 * either wait. Reading through this open handle wouldn't close that: Deno can't
 * open a file without waiting on a pipe, so the open here has the same gap.
 */
async function kindOf(
  path: string,
): Promise<"none" | "folder" | "file" | "unreadable" | "other"> {
  const link = await lstat(path);
  if (!link) return "none";
  if (link.isDirectory) return "folder";
  let info = link;
  if (link.isSymlink) {
    try {
      info = await Deno.stat(path);
    } catch {
      return "other";
    }
  }
  if (!info.isFile) return "other";
  try {
    (await Deno.open(path, { read: true })).close();
  } catch (e) {
    if (e instanceof Deno.errors.PermissionDenied) return "unreadable";
    throw e;
  }
  return "file";
}

/**
 * Whether `dir`, `up` folders above the checkout, holds the Factory's own
 * manifest. Anything there that isn't a regular file is no manifest, and
 * isn't read; checkTarget refuses one in the checkout itself first. One that
 * can't be read can't be shown not to be the Factory's, so it is refused.
 */
async function isFactory(dir: string, up: number): Promise<boolean> {
  const path = `${dir}/manifest.yaml`;
  const kind = await kindOf(path);
  if (kind === "unreadable") {
    throw new Error(
      `The manifest.yaml ${up} folder${up === 1 ? "" : "s"} above the ` +
        "checkout can't be read, so the checkout can't be shown to be " +
        "outside the Factory's own checkout. Let this user read it, or move " +
        "it, then run this again. Nothing was written.",
    );
  }
  if (kind !== "file") return false;
  const manifest = await Deno.readTextFile(path);
  return new RegExp(`^name:\\s*["']?${FACTORY_PACKAGE}["']?\\s*$`, "m").test(
    manifest,
  );
}

/** The url of `[remote "origin"]` in a git config. */
function originOf(config: string): string | null {
  let inOrigin = false;
  for (const raw of config.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("[")) {
      inOrigin = /^\[remote\s+"origin"\]$/.test(line);
    } else if (inOrigin) {
      const m = line.match(/^url\s*=\s*(.+)$/);
      if (m) return m[1].trim();
    }
  }
  return null;
}

/**
 * Accept `targetDir` as the place to write a draft for `repository`, or throw
 * saying why. It must be an absolute path to a directory, given as its real
 * path (no symlink or `..` on the way), holding `.swamp.yaml` and the root of
 * a git checkout or worktree whose origin is `repository`, on `branch` when
 * one is given. Neither it nor any directory above it may be the Factory's
 * checkout, and its origin may not be the Factory's repo.
 */
export async function checkTarget(
  targetDir: string,
  repository: string,
  branch?: string,
): Promise<Target> {
  if (!targetDir.startsWith("/")) {
    throw new Error(
      `targetDir must be an absolute path; ${targetDir} is relative.`,
    );
  }
  const root = targetDir.length > 1 ? targetDir.replace(/\/+$/, "") : "/";
  let real: string;
  try {
    real = await Deno.realPath(root);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) {
      throw new Error(`${root} does not exist.`);
    }
    throw e;
  }
  if (real !== root) {
    throw new Error(
      `${root} goes through a symlink or '..' to ${real}. ` +
        "Pass the checkout's real path, so what is approved is what is written.",
    );
  }
  await refuseManifestProblem(root);
  let up = 0;
  for (let dir: string | null = root; dir !== null; dir = parent(dir), up++) {
    if (await isFactory(dir, up)) {
      throw new Error(
        dir === root
          ? `${root} is the Factory's own checkout. Drafts go into the app's own repo; ` +
            "changing the Factory is separate work."
          : `${root} is inside the Factory's checkout at ${dir}. Drafts go into ` +
            "a checkout of the app's own repo, outside the Factory.",
      );
    }
  }
  if (!(await lstat(`${root}/.swamp.yaml`))) {
    throw new Error(
      `${root} does not look like an app repo checkout: it has no .swamp.yaml. ` +
        "Pass targetDir as the path of a checkout of the app's own swamp repo, e.g. a git worktree of it.",
    );
  }

  const dotGit = await lstat(`${root}/.git`);
  if (!dotGit) {
    throw new Error(
      `${root} is not the root of a git checkout: it has no .git. ` +
        "Pass the top of the app repo's checkout or worktree, not a folder inside it.",
    );
  }
  let gitDir = `${root}/.git`;
  if (dotGit.isFile) {
    const m = (await Deno.readTextFile(gitDir)).match(/^gitdir:\s*(.+)$/m);
    if (!m) throw new Error(`${root}/.git is a file with no gitdir line.`);
    gitDir = against(root, m[1].trim());
  } else if (!dotGit.isDirectory) {
    throw new Error(`${root}/.git is neither a directory nor a file.`);
  }
  const common = (await readText(`${gitDir}/commondir`))?.trim();
  const commonDir = common ? against(gitDir, common) : gitDir;

  const want = repoIdentity(repository);
  if (want === null) {
    throw new Error(
      "repository must be a GitHub or Amp repository URL, e.g. " +
        "https://github.com/example/my-app or https://ampcode.com/@example/my-app. " +
        "Other hosts are not supported.",
    );
  }
  const url = originOf((await readText(`${commonDir}/config`)) ?? "");
  const origin = url === null ? null : repoIdentity(url);
  if (origin === null) {
    throw new Error(
      `${root} has no GitHub or Amp origin remote, so it can't be shown to be a checkout of ${
        showRepo(want)
      }.`,
    );
  }
  if (origin === `github.com/${FACTORY_REPO}`) {
    throw new Error(
      `${root} is a checkout of the Factory's own repo (${FACTORY_REPO}). ` +
        "Drafts go into the app's own repo.",
    );
  }
  if (origin !== want) {
    throw new Error(
      `${root} is a checkout of ${showRepo(origin)}, not ${
        showRepo(want)
      }. Pass a checkout of the app's repo, ` +
        "or the repository it is a checkout of.",
    );
  }

  const head = (await readText(`${gitDir}/HEAD`))?.trim() ?? "";
  const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
  const current = ref ? ref[1] : null;
  if (branch !== undefined && current !== branch) {
    throw new Error(
      `${root} has ${
        current === null ? "a detached HEAD" : `branch ${current}`
      } checked out, not ${branch}.`,
    );
  }
  return { root, origin: showRepo(origin), branch: current };
}

/**
 * Throw unless `file`, relative to `root`, stays inside it and no part of it
 * that exists is a symlink, so a write there lands in the checkout itself.
 */
export async function checkOutputPath(
  root: string,
  file: string,
): Promise<void> {
  const parts = file.split("/");
  if (
    file.startsWith("/") ||
    parts.some((p) => p === "" || p === "." || p === "..")
  ) {
    throw new Error(`${file} is not a plain path inside the checkout.`);
  }
  let at = root;
  for (const part of parts) {
    at = `${at}/${part}`;
    const info = await lstat(at);
    if (info === null) return;
    if (info.isSymlink) {
      throw new Error(
        `${
          at.slice(root.length + 1)
        } in the checkout is a symlink, so writing ${file} could land outside it. ` +
          "Nothing was written.",
      );
    }
  }
}
