/**
 * What a repo's git history would make public.
 *
 * Making a private repo public shows every commit on every branch, tag and
 * pull request, not only the files as they are now. This reads them all: each
 * version of each file, each commit's and tag's message, and who they name.
 * In a repo that is public already, only the commits its default branch lacks
 * are still to be checked.
 *
 * @module
 */
import type { CommitPeople, Visibility } from "./visibility.ts";
import { checkoutEnv, otherOwner } from "./git.ts";

/** One version of one file, and the first commit that has it. */
export interface HistoryFile {
  /** The commit, abbreviated. */
  commit: string;
  path: string;
  text: string;
}

/** What the history holds that is public once the repo is. */
export interface History {
  /** The full id of the commit checked out, or null before the first. */
  head: string | null;
  /** Files changed or added since that commit: they are in no commit. */
  dirty: string[];
  files: HistoryFile[];
  /** Each commit's message, and each annotated tag's. */
  messages: Array<{ commit: string; text: string }>;
  people: CommitPeople[];
  /** How many commits were read. */
  commits: number;
  /** What was skipped and why, e.g. `data/big.json (over 512 KB)`. */
  notRead: string[];
}

/** Read a checkout's history, or say why it can't be read. */
export type HistoryReader = (
  root: string,
  opts: {
    /** Who can see the repo now. */
    repoVisibility: Visibility;
    /** Paths not to read, such as skills the manifest doesn't ship. */
    skip: (path: string) => boolean;
  },
) => Promise<History | { error: string }>;

const LIMIT = 512 * 1024;
const decoder = new TextDecoder();

/** Run git in root, with `input` on its stdin; an error names the command. */
type Git = (
  root: string,
  args: string[],
  input?: string,
  opts?: {
    network?: boolean;
    /**
     * Hooks to turn off, by name, for the commands that reach origin. Each
     * goes to git as a GIT_CONFIG_KEY_n entry, after any the environment
     * already has, so a name with a space or "=" stays whole (#241 F1).
     */
    hooksOff?: string[];
    /** Exit code 1 means nothing was found, not a failure. */
    noneIsEmpty?: boolean;
  },
) => Promise<Uint8Array>;

/** git for the history check, with `extra` laid over its environment. */
const gitWith = (extra: Record<string, string>): Git =>
async (
  root,
  args,
  input = "",
  { network = false, hooksOff = [], noneIsEmpty = false } = {},
) => {
  const env: Record<string, string> = {
    ...checkoutEnv(root, { network }),
    GIT_TERMINAL_PROMPT: "0",
    GIT_NO_REPLACE_OBJECTS: "1",
    ...extra,
  };
  if (hooksOff.length) {
    const count = Number(env.GIT_CONFIG_COUNT ?? "0");
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(
        "GIT_CONFIG_COUNT is not a count, so git would refuse it",
      );
    }
    hooksOff.forEach((name, n) => {
      env[`GIT_CONFIG_KEY_${count + n}`] = `hook.${name}.enabled`;
      env[`GIT_CONFIG_VALUE_${count + n}`] = "false";
    });
    env.GIT_CONFIG_COUNT = String(count + hooksOff.length);
  }
  // No shell is involved, so each argument stays one; the README says
  // visibility and readiness run git, and fetch.
  // swamp-quality-ignore deno-command
  const child = new Deno.Command("git", {
    args: [
      "-C",
      root,
      "-c",
      "log.showRoot=true",
      // What reaches origin keeps global config for insteadOf and credential
      // helpers, but runs no hook or fsmonitor command set there.
      ...(network
        ? ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"]
        : []),
      ...args,
    ],
    // Only what git needs here (#237, ADR 0032): never a repo above the
    // checkout or another one, and never a question. Only what reaches
    // origin keeps global and system config and what the network needs; the
    // local reads get the other reads' environment, so no global hook,
    // fsmonitor or excludesFile applies to them (Y366 a, #241).
    clearEnv: true,
    env,
    stdin: "piped",
    stdout: "piped",
    stderr: "piped",
    signal: AbortSignal.timeout(120_000),
  }).spawn();
  const done = child.output();
  const writer = child.stdin.getWriter();
  // git may end without reading it all: its exit code says so.
  await writer.write(new TextEncoder().encode(input)).catch(() => {});
  await writer.close().catch(() => {});
  const out = await done;
  if (noneIsEmpty && out.code === 1) return new Uint8Array();
  // A local read of another user's checkout says so in Factory's words, not
  // git's safe.directory advice with the full path (#242, Y377 a). ls-remote
  // and fetch keep git's own words.
  const refused = network
    ? null
    : otherOwner(root, { code: out.code, stderr: decoder.decode(out.stderr) });
  if (refused) throw new Error(refused);
  if (out.code !== 0) {
    throw new Error(
      `git ${args[0]} failed: ${
        decoder.decode(out.stderr).trim().split("\n").at(-1) ?? ""
      }`,
    );
  }
  return out.stdout;
};

const textOf = (git: Git) => async (...args: Parameters<Git>) =>
  decoder.decode(await git(...args));

/**
 * The name of each hook set in global, XDG or system git config
 * (`hook.<name>.command`), to turn off for the commands that reach origin,
 * which read that config (Y379 a). A hook set in the checkout's own config is
 * refused instead: git would run it while the history is fetched. A name may
 * hold a space, "=" or tab, so the config is read with -z (#241 F1); git
 * refuses one with a newline.
 */
async function hooksOff(git: Git, root: string): Promise<string[]> {
  // Each record is `scope\0key\nvalue\0`.
  const fields = decoder.decode(
    await git(
      root,
      ["config", "-z", "--show-scope", "--get-regexp", "^hook\\."],
      "",
      { network: true, noneIsEmpty: true },
    ),
  ).split("\0");
  const names = new Set<string>();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const scope = fields[i];
    const key = fields[i + 1].split("\n")[0];
    // A [hook ""] section gives an empty name, which is still a hook
    // (#241 review H1).
    const last = key.lastIndexOf(".");
    if (last < "hook.".length) continue;
    const name = key.slice("hook.".length, last);
    if (scope === "local" || scope === "worktree") {
      throw new Error(
        `the checkout ${
          root.split("/").at(-1)
        } sets a git hook in its own git config (hook.${name}), which git ` +
          "would run while the history is fetched: remove it, then run this " +
          "again",
      );
    }
    names.add(name);
  }
  return [...names];
}

/** What origin has, by full ref name, and the commit its default branch is at. */
async function originRefs(git: Git, root: string, off: string[]) {
  const refs = new Map<string, string>();
  let main: string | undefined;
  const lines = (await textOf(git)(root, ["ls-remote", "origin"], "", {
    network: true,
    hooksOff: off,
  })).split("\n");
  for (const line of lines) {
    const [sha, ref] = line.split("\t");
    if (ref === "HEAD") main = sha;
    else if (
      ref && /^refs\/(heads|tags)\/.*[^}]$|^refs\/pull\/\d+\/head$/.test(ref)
    ) {
      refs.set(ref, sha);
    }
  }
  return { refs, main };
}

/** The commit origin's `main` is at now, or why it can't be told. */
export type MainReader = (
  root: string,
) => Promise<{ commit: string } | { error: string }>;

/**
 * Asks origin itself where `main` is, not the checkout's copy of it, and
 * fetches that commit when the checkout doesn't have it, so its history can
 * be compared. Only objects are fetched: no branch, tag or FETCH_HEAD moves.
 * `env` is laid over git's environment, as a test passes an empty HOME.
 */
export const mainReader = (
  { env = {} }: { env?: Record<string, string> } = {},
): MainReader =>
async (root) => {
  const git = gitWith(env);
  try {
    const off = await hooksOff(git, root);
    const main = (await originRefs(git, root, off)).refs.get("refs/heads/main");
    if (!main) return { error: "origin has no main branch" };
    const [, type] = (await textOf(git)(
      root,
      ["cat-file", "--batch-check"],
      `${main}\n`,
    )).trim().split(" ");
    if (type !== "commit") {
      await git(
        root,
        [
          "fetch",
          "--quiet",
          "--no-tags",
          "--no-write-fetch-head",
          "--refmap=",
          "origin",
          "refs/heads/main",
        ],
        "",
        { network: true, hooksOff: off },
      );
    }
    return { commit: main };
  } catch (e) {
    return { error: (e as Error).message };
  }
};

/** Each object's type and bytes, by id; blobs over the limit without bytes. */
async function objects(git: Git, root: string, ids: string[]) {
  const text = textOf(git);
  const found = new Map<string, { type: string; bytes: Uint8Array | null }>();
  const input = (list: string[]) => list.map((id) => `${id}\n`).join("");
  const small: string[] = [];
  for (
    const line of (await text(root, ["cat-file", "--batch-check"], input(ids)))
      .split("\n")
  ) {
    const [id, type, size] = line.split(" ");
    if (!size) continue;
    found.set(id, { type, bytes: null });
    if (Number(size) <= LIMIT) small.push(id);
  }
  const out = await git(root, ["cat-file", "--batch"], input(small));
  for (let at = 0; at < out.length;) {
    const eol = out.indexOf(10, at);
    const [id, type, size] = decoder.decode(out.subarray(at, eol)).split(" ");
    const end = eol + 1 + Number(size);
    found.set(id, { type, bytes: out.subarray(eol + 1, end) });
    at = end + 1;
  }
  return found;
}

/** Every version of every file in the commits `range` names, oldest first. */
async function fileVersions(git: Git, root: string, range: string) {
  const text = textOf(git);
  const seen = new Map<string, { commit: string; path: string; id: string }>();
  // -m: a merge against each parent, so what only the merge wrote is there.
  const tokens = (await text(root, [
    "log",
    "--stdin",
    "--reverse",
    "-m",
    "--raw",
    "--no-abbrev",
    "--no-renames",
    "--no-ext-diff",
    "--no-show-signature",
    "-z",
    "--format=%x1e%H",
  ], range)).split("\0");
  let commit = "";
  for (let i = 0; i < tokens.length; i++) {
    const id = /^[0-9a-f]+/.exec(tokens[i].split("\x1e")[1] ?? "");
    if (id) commit = id[0];
    const entry = /:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) [A-Z]\d*$/.exec(
      tokens[i],
    );
    if (!entry) continue;
    const path = tokens[++i];
    const [, mode, blob] = entry;
    // Deleted, or a submodule, whose commit is not in this repo.
    if (/^0+$/.test(blob) || mode === "160000") continue;
    const key = `${blob} ${path}`;
    if (!seen.has(key)) seen.set(key, { commit, path, id: blob });
  }
  return [...seen.values()];
}

/**
 * git itself, with `env` laid over the environment each git gets, as a test
 * passes an empty HOME. It fetches origin's branches, tags and pull requests
 * first.
 */
export const historyReader = (
  { env = {} }: { env?: Record<string, string> } = {},
): HistoryReader =>
async (root, opts) => {
  const git = gitWith(env);
  const text = textOf(git);
  try {
    if (
      (await text(root, ["rev-parse", "--is-shallow-repository"])).trim() ===
        "true"
    ) {
      return {
        error:
          "the checkout is a shallow clone, without its whole history: run git fetch --unshallow",
      };
    }
    // Both NUL-separated, so a path is never quoted.
    const status = (await text(root, [
      "status",
      "--porcelain",
      "-z",
      "--no-renames",
      "--untracked-files=all",
    ])).split("\0").filter(Boolean).map((l) => l.slice(3)).sort();
    const head = (await text(root, ["rev-parse", "--verify", "--quiet", "HEAD"])
      .catch(() => "")).trim() || null;
    const off = await hooksOff(git, root);
    const { refs, main } = await originRefs(git, root, off);
    if (refs.size) {
      // By name with nowhere to store them, so no branch or tag here changes.
      await git(
        root,
        [
          "fetch",
          "--quiet",
          "--no-tags",
          "--no-write-fetch-head",
          "origin",
          "--stdin",
        ],
        [...refs.keys()].map((r) => `${r}\n`).join(""),
        { network: true, hooksOff: off },
      );
    }
    // What is on a public repo's default branch is public already.
    const isPublic = opts.repoVisibility === "public";
    const tips = [
      ...new Set([
        ...(head ? [head] : []),
        ...(isPublic ? [] : refs.values()),
      ]),
    ];
    const history: History = {
      head,
      dirty: status,
      files: [],
      messages: [],
      people: [],
      commits: 0,
      notRead: [],
    };
    if (!tips.length) return history;
    const range = [...tips, ...(isPublic && main ? [`^${main}`] : [])]
      .map((t) => `${t}\n`).join("");

    const log = await text(root, [
      "log",
      "--stdin",
      "--encoding=UTF-8",
      "--no-show-signature",
      "--format=%x1e%H%x1f%h%x1f%an <%ae>%x1f%cn <%ce>%x1f%(trailers:only,unfold)%x1f%B",
    ], range);
    // --no-abbrev, below, would give the full id for %h too.
    const short = new Map<string, string>();
    for (const entry of log.split("\x1e").slice(1)) {
      const [id, sha, author, committer, trailers, body = ""] = entry.split(
        "\x1f",
      );
      short.set(id, sha);
      history.commits++;
      history.messages.push({ commit: sha, text: body.trim() });
      history.people.push({
        sha,
        author,
        committer,
        trailers: trailers.split("\n").map((t) => t.trim()).filter(Boolean),
      });
    }

    const versions = await fileVersions(git, root, range);
    const notRead = new Set<string>();
    const wanted = versions.filter((v) => {
      if (!opts.skip(v.path)) return true;
      notRead.add(`${v.path} (not shipped)`);
      return false;
    });
    const tags = isPublic
      ? []
      : [...refs].filter(([ref]) => ref.startsWith("refs/tags/"));
    const read = await objects(git, root, [
      ...new Set([...wanted.map((v) => v.id), ...tags.map(([, id]) => id)]),
    ]);
    for (const { commit, path, id } of wanted) {
      const bytes = read.get(id)?.bytes;
      if (!bytes) notRead.add(`${path} (over 512 KB)`);
      else if (bytes.includes(0)) notRead.add(`${path} (binary)`);
      else {
        history.files.push({
          commit: short.get(commit) ?? commit,
          path,
          text: decoder.decode(bytes),
        });
      }
    }
    for (const [ref, id] of tags) {
      const tag = read.get(id);
      // A lightweight tag is only a name for a commit, read above.
      if (tag?.type !== "tag" || !tag.bytes) continue;
      const name = ref.slice("refs/tags/".length);
      const raw = decoder.decode(tag.bytes);
      const blank = raw.indexOf("\n\n");
      const tagger = /^tagger (.*>)/m.exec(raw.slice(0, blank))?.[1] ?? "";
      history.messages.push({
        commit: `tag ${name}`,
        text: raw.slice(blank + 2).trim(),
      });
      history.people.push({
        sha: `tag ${name}`,
        author: tagger,
        committer: "",
        trailers: [],
      });
    }
    history.notRead = [...notRead].sort();
    return history;
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
};

/** The history check as Factory runs it. */
export const readHistory: HistoryReader = historyReader();
