/**
 * Where each request's spec files and records live.
 *
 * An app is first built for one request, and a later request may change it
 * (the `extend` method). Each request's files are in a folder of their own in
 * the app's repo, `spec/requests/<request id>/`: `outcome-spec.vN.json`,
 * `acceptance.json` and `change-plan.vN.md`. An app built before requests had
 * folders keeps its first request's files in `spec/` itself, and is read
 * there until `extend` or `revise` moves them.
 *
 * The first request's records keep the app's own instance names
 * (`readiness-<name>`). A later request's add its key after a dot
 * (`readiness-<name>.<key>`), which no app name can hold. A key has no
 * upper-case letter, so two requests never share a folder or a record on a
 * disk that ignores case. Nothing here does I/O.
 *
 * @module
 */

/** The folder of an app's repo that holds one folder per request. */
export const REQUESTS_DIR = "spec/requests";

/** Where an app in the old layout keeps its first request's files. */
export const FLAT_DIR = "spec";

/** A file of the old layout that belongs to the request, by its name in spec/. */
export const FLAT_FILE =
  /^(outcome-spec\.[^/]*\.json|acceptance\.json|change-plan\.[^/]*\.md)$/;

/** The longest key a folder and a record name take. */
export const MAX_KEY = 120;

/**
 * A request's id as one plain folder name, and as the end of a record's name.
 * An id of lower-case letters, digits, hyphens and underscores is its own
 * key. Any other character, an upper-case letter included, is written as `~`
 * and its UTF-8 bytes in hex. So no id can leave the folder, and two ids
 * never share a key, not even on a disk that ignores case.
 */
const keyOf = (id: string) =>
  id.replace(
    /[^a-z0-9_-]/gu,
    (c) =>
      Array.from(
        new TextEncoder().encode(c),
        (b) => `~${b.toString(16).padStart(2, "0")}`,
      ).join(""),
  );

/**
 * How long an id is as a key, when that is past the limit: every character
 * a key writes as `~` and hex counts three for each of its bytes. Null for an
 * id short enough to name a folder.
 */
export function overLong(id: string): number | null {
  const length = keyOf(id).length;
  return length > MAX_KEY ? length : null;
}

export function requestKey(id: string): string {
  if (id === "") {
    throw new Error(
      "The outcome spec's request.id is empty, so its files and records " +
        "can't be told from another request's. Export it again from where " +
        "it was agreed.",
    );
  }
  const key = keyOf(id);
  if (key.length > MAX_KEY) {
    throw new Error(
      `The outcome spec's request.id is too long to name a folder (${key.length} ` +
        `characters as a name, ${MAX_KEY} at most).`,
    );
  }
  return key;
}

/** The folder, relative to the app's repo, that holds a request's files. */
export function requestDir(id: string): string {
  return `${REQUESTS_DIR}/${requestKey(id)}`;
}

/**
 * A record's instance name. `request` is the id of the later request being
 * built, or null for the request the app was built for, whose records keep
 * the names they have always had.
 */
export function recordName(
  prefix: string,
  name: string,
  request: string | null,
): string {
  return request === null
    ? `${prefix}${name}`
    : `${prefix}${name}.${requestKey(request)}`;
}

/** A record's name, less its prefix, as the app's name and the request's key. */
export function splitRecordName(
  rest: string,
): { name: string; key: string | null } {
  const dot = rest.indexOf(".");
  return dot < 0
    ? { name: rest, key: null }
    : { name: rest.slice(0, dot), key: rest.slice(dot + 1) };
}

const OUTCOME_IN_FOLDER = new RegExp(
  `^${REQUESTS_DIR}/([^/]+)/outcome-spec\\.[^/]*\\.json$`,
);

/** The ids an app spec's text lists under `requests`, as keys. */
function laterKeys(appSpec: string | undefined): Set<string> {
  const keys = new Set<string>();
  if (appSpec === undefined) return keys;
  let value: unknown;
  try {
    value = JSON.parse(appSpec);
  } catch {
    return keys;
  }
  const list = (value as { requests?: unknown } | null)?.requests;
  for (const r of Array.isArray(list) ? list : []) {
    const id = (r as { id?: unknown } | null)?.id;
    if (typeof id !== "string" || id === "") continue;
    try {
      keys.add(requestKey(id));
    } catch {
      // An id too long to be a key names no folder.
    }
  }
  return keys;
}

/** The files of a request that are in `spec/` itself, as the old layout has them. */
export function flatFiles(
  files: ReadonlyArray<{ path: string }>,
): string[] {
  return files.map((f) => f.path).filter((p) =>
    p.startsWith(`${FLAT_DIR}/`) &&
    FLAT_FILE.test(p.slice(FLAT_DIR.length + 1))
  );
}

/**
 * The folder that holds the files of the request a check is for, among the
 * checkout's files. `request` is the id of the later request being built, or
 * null for the request the app was built for. `first` is that first request's
 * id when it is recorded, null when the app is recorded as built from an app
 * spec alone, and left out when nothing is recorded.
 *
 * The first request's folder is as `firstDirOf` finds it. Files of a request
 * still in `spec/` beside that folder are a problem: a move from the old
 * layout stopped part way, and nothing would read them.
 */
export function specDirOf(
  files: ReadonlyArray<{ path: string; text: string }>,
  request: string | null,
  first?: string | null,
): { dir: string } | { problem: string } {
  if (request !== null) return { dir: requestDir(request) };
  const found = firstDirOf(files, first);
  if ("problem" in found) return found;
  const left = flatFiles(files).sort();
  if (!left.length) return found;
  const finish = "Move them into that folder (git mv), then run this again. " +
    "@puddleworks/puddleworks-factory-revise and " +
    "@puddleworks/puddleworks-factory-extend finish the move when they run.";
  const are = (paths: string[]) =>
    `${paths.join(", ")} ${paths.length === 1 ? "is" : "are"}`;
  if (found.dir !== FLAT_DIR) {
    return {
      problem: `${are(left)} still in ${FLAT_DIR}/, beside ${found.dir}, ` +
        "which holds the request's other files: a move into that folder " +
        `stopped part way, and nothing reads what is left behind. ${finish}`,
    };
  }
  // The move takes the acceptance map and the plans before the outcome
  // specs, so a folder that holds only those is where it stopped.
  const moved = first === null ? [] : movedAhead(files, first);
  if (!moved.length) return found;
  const dir = moved[0].slice(0, moved[0].lastIndexOf("/"));
  return {
    problem: `${are(moved)} already in ${dir}, and ${are(left)} still in ` +
      `${FLAT_DIR}/: a move into that folder stopped part way, so the ` +
      `request's files are in two places. ${finish}`,
  };
}

/**
 * The files of the first request that a move from the old layout has already
 * put in its folder, while its outcome spec is still in `spec/`: the files of
 * a folder under `spec/requests/` that holds a request's files but no outcome
 * spec. Not a later request's folder, and with `first` recorded, only that
 * request's.
 */
function movedAhead(
  files: ReadonlyArray<{ path: string; text: string }>,
  first: string | undefined,
): string[] {
  const later = laterKeys(
    files.find((f) => f.path === `${FLAT_DIR}/app-spec.json`)?.text,
  );
  const only = first === undefined ? undefined : requestKey(first);
  const folders = new Map<string, string[]>();
  for (const f of files) {
    const at = f.path.startsWith(`${REQUESTS_DIR}/`)
      ? f.path.slice(REQUESTS_DIR.length + 1).split("/")
      : [];
    if (at.length !== 2 || !FLAT_FILE.test(at[1])) continue;
    folders.set(at[0], [...(folders.get(at[0]) ?? []), f.path]);
  }
  for (const [key, paths] of [...folders].sort()) {
    if (later.has(key) || (only !== undefined && key !== only)) continue;
    if (paths.some((p) => OUTCOME_IN_FOLDER.test(p))) continue;
    return paths.sort();
  }
  return [];
}

/**
 * The folder of the request the app was built for, wherever its files are.
 * `first` is as for `specDirOf`.
 *
 * It is the recorded one; with nothing recorded, the one folder under
 * `spec/requests/` that `spec/app-spec.json` does not list as a later
 * request. With no such folder its files are in `spec/` itself, as in an app
 * built before requests had folders. Several such folders is a problem, since
 * nothing says which request the app was built for.
 */
export function firstDirOf(
  files: ReadonlyArray<{ path: string; text: string }>,
  first?: string | null,
): { dir: string } | { problem: string } {
  if (first === null) return { dir: FLAT_DIR };
  const folders = new Set<string>();
  for (const f of files) {
    const key = f.path.match(OUTCOME_IN_FOLDER)?.[1];
    if (key) folders.add(key);
  }
  if (first !== undefined) {
    const key = requestKey(first);
    return { dir: folders.has(key) ? `${REQUESTS_DIR}/${key}` : FLAT_DIR };
  }
  const later = laterKeys(
    files.find((f) => f.path === `${FLAT_DIR}/app-spec.json`)?.text,
  );
  const own = [...folders].filter((k) => !later.has(k));
  if (own.length === 0) return { dir: FLAT_DIR };
  if (own.length === 1) return { dir: `${REQUESTS_DIR}/${own[0]}` };
  return {
    problem:
      `${REQUESTS_DIR}/ holds ${own.length} requests (${
        own.sort().join(", ")
      }) ` +
      "and nothing here records which one the app was built for. List each " +
      "later request in spec/app-spec.json's requests, by its id, so the " +
      "first can be told from them.",
  };
}
