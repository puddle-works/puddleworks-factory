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
 * (`readiness-<name>.<key>`), which no app name can hold. Nothing here does
 * I/O.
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
const MAX_KEY = 120;

/**
 * A request's id as one plain folder name, and as the end of a record's name.
 * An id of letters, digits, hyphens and underscores is its own key. Any other
 * character is written as `~` and its UTF-8 bytes in hex, so no id can leave
 * the folder, and two ids never share a key.
 */
export function requestKey(id: string): string {
  if (id === "") {
    throw new Error(
      "The outcome spec's request.id is empty, so its files and records " +
        "can't be told from another request's. Export it again from where " +
        "it was agreed.",
    );
  }
  const key = id.replace(
    /[^A-Za-z0-9_-]/gu,
    (c) =>
      Array.from(
        new TextEncoder().encode(c),
        (b) => `~${b.toString(16).padStart(2, "0")}`,
      ).join(""),
  );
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

/**
 * The folder that holds the files of the request a check is for, among the
 * checkout's files. `request` is the id of the later request being built, or
 * null for the request the app was built for. `first` is that first request's
 * id when it is recorded, null when the app is recorded as built from an app
 * spec alone, and left out when nothing is recorded.
 *
 * The first request's folder is the recorded one; with nothing recorded, the
 * one folder under `spec/requests/` that `spec/app-spec.json` does not list
 * as a later request. With no such folder its files are in `spec/` itself,
 * as in an app built before requests had folders. Several such folders is a
 * problem, since nothing says which request the app was built for.
 */
export function specDirOf(
  files: ReadonlyArray<{ path: string; text: string }>,
  request: string | null,
  first?: string | null,
): { dir: string } | { problem: string } {
  if (request !== null) return { dir: requestDir(request) };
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
      "and nothing here records which one the app was built for: run " +
      "@puddleworks/puddleworks-factory-extend or " +
      "@puddleworks/puddleworks-factory-revise on this model for the request " +
      "being built, so its files can be told from the others'.",
  };
}
