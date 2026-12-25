/**
 * An app's builder profile, spec/factory.json (#232, ADR 0028): the starter
 * render and extend write for the builder to complete, and readiness's check that it parses as puddleworks.dev/factory-profile/v1, every path it
 * names is in the checkout and reached without a symlink, and every request
 * of the app is in some method's `serves`, which names no other.
 *
 * @module
 */
import {
  FACTORY_PROFILE_V1,
  type FactoryProfile,
  parseFactoryProfile,
} from "../contracts/factory_profile_v1.ts";
import type { AppSpec } from "../contracts/app_spec_v1.ts";

/** Where an app keeps its builder profile. */
export const PROFILE_FILE = "spec/factory.json";

const OUTCOME = /^spec\/(requests\/[^/]+\/)?outcome-spec\.[^/]*\.json$/;

function json(text: string | undefined): unknown {
  try {
    return text === undefined ? undefined : JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * The ids of the app's requests: each outcome spec's `request.id` in the
 * checkout's spec folders, and each later request's id in the app spec.
 * `unknown` lists the outcome specs whose request can't be told. Readiness
 * needs each in some method's `serves`, and the profile method's starter
 * serves them (#234, Y354).
 */
export function requestIds(
  files: Array<{ path: string; text: string }>,
): { ids: string[]; unknown: string[] } {
  const ids = new Set<string>();
  const unknown: string[] = [];
  for (const f of files) {
    if (!OUTCOME.test(f.path)) continue;
    const id = (json(f.text) as { request?: { id?: unknown } } | undefined)
      ?.request?.id;
    if (typeof id === "string" && id) ids.add(id);
    else unknown.push(f.path);
  }
  const app = json(files.find((f) => f.path === "spec/app-spec.json")?.text) as
    | { requests?: unknown }
    | undefined;
  if (Array.isArray(app?.requests)) {
    for (const r of app.requests) {
      if (typeof r?.id === "string" && r.id) ids.add(r.id);
    }
  }
  return { ids: [...ids], unknown };
}

/**
 * Why `path` is not usable in the checkout at `root`, or null when it is: a
 * folder (written with a trailing `/`) must be a folder, and no part of the
 * path may be a symlink.
 */
async function pathProblem(root: string, path: string): Promise<string | null> {
  const parts = path.split("/").filter((p) => p && p !== ".");
  let at = root;
  for (const [i, part] of parts.entries()) {
    at = `${at}/${part}`;
    let info: Deno.FileInfo;
    try {
      info = await Deno.lstat(at);
    } catch {
      return "which is not in the checkout";
    }
    if (info.isSymlink) {
      return "which goes through a symlink, so it may lead out of the repo";
    }
    const last = i === parts.length - 1;
    if (!last && !info.isDirectory) return "which is not in the checkout";
    if (last && path.endsWith("/") && !info.isDirectory) {
      return "which is not in the checkout as a folder";
    }
  }
  return null;
}

/**
 * What in the checkout's spec/factory.json stops readiness, and whether there
 * is none. A missing profile blocks only when `required`, for an app whose
 * draft wrote one (Y337); an older app's draft wrote none.
 */
export async function profileBlockers(
  root: string,
  files: Array<{ path: string; text: string }>,
  { required = false }: { required?: boolean } = {},
): Promise<{ blockers: string[]; missing: boolean }> {
  const text = files.find((f) => f.path === PROFILE_FILE)?.text;
  if (text === undefined) {
    // Only plain text files are read: one that is there but wasn't read
    // must not pass as no profile at all.
    let info: Deno.FileInfo;
    try {
      info = await Deno.lstat(`${root}/${PROFILE_FILE}`);
    } catch {
      return {
        blockers: required
          ? [
            `${PROFILE_FILE} is missing, but this app's draft wrote one: put ` +
            "it back, completed, as the Factory's " +
            "docs/contracts/factory-profile.md says.",
          ]
          : [],
        missing: true,
      };
    }
    if (info.isDirectory) {
      return {
        blockers: [
          `${PROFILE_FILE} is a folder: the profile must be a JSON file.`,
        ],
        missing: false,
      };
    }
    return {
      blockers: [
        `${PROFILE_FILE} is there but wasn't read (a symlink, binary or over 512 KB).`,
      ],
      missing: false,
    };
  }
  return { blockers: await checkProfile(root, files, text), missing: false };
}

/** What in a profile that was read stops readiness. */
async function checkProfile(
  root: string,
  files: Array<{ path: string; text: string }>,
  text: string,
): Promise<string[]> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return [`${PROFILE_FILE} is not JSON: ${(e as Error).message}.`];
  }
  const parsed = parseFactoryProfile(value);
  if (!parsed.ok) return parsed.problems.map((p) => `${PROFILE_FILE}: ${p}`);
  const profile = parsed.profile;
  const out: string[] = [];
  const paths: Array<[string, string]> = [];
  profile.methods.forEach((m, i) => {
    paths.push([`methods.${i}.model`, m.model]);
    if (m.workflow) paths.push([`methods.${i}.workflow`, m.workflow]);
    if (m.recipe) paths.push([`methods.${i}.recipe`, m.recipe]);
  });
  for (const k of ["model", "workflow", "tests"] as const) {
    paths.push([`newMethods.${k}`, profile.newMethods[k]]);
  }
  profile.reuse.forEach((r, i) => paths.push([`reuse.${i}.path`, r.path]));
  profile.fixtures.forEach((f, i) =>
    paths.push([`fixtures.${i}.path`, f.path])
  );
  for (const [where, path] of paths) {
    const problem = await pathProblem(root, path);
    if (problem) {
      out.push(`${PROFILE_FILE}: ${where} names ${path}, ${problem}.`);
    }
  }
  const { ids, unknown } = requestIds(files);
  for (const path of unknown) {
    out.push(`${PROFILE_FILE}: can't tell which request ${path} is.`);
  }
  const served = new Set(profile.methods.flatMap((m) => m.serves));
  for (const id of ids) {
    if (!served.has(id)) {
      out.push(
        `${PROFILE_FILE}: request ${id} is in no method's serves: add it to ` +
          "the method, or methods, that do what it asks.",
      );
    }
  }
  profile.methods.forEach((m, i) => {
    for (const id of m.serves) {
      if (!ids.includes(id)) {
        out.push(
          `${PROFILE_FILE}: methods.${i}.serves names request ${id}, which is ` +
            "not one of this app's requests (an outcome spec's request.id, " +
            "or an id in spec/app-spec.json's requests).",
        );
      }
    }
  });
  return out;
}

/** The line every app keeps, whatever a later request changes. */
const COMPATIBLE =
  "Existing methods, inputs, settings and workflows keep their names and behaviour";

/** An out-of-scope line as a "Never …" line, keeping an acronym's case. */
function never(line: string): string {
  const t = line.trim();
  if (/^never\b/i.test(t)) return t;
  const lower = /^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t;
  return `Never ${lower}`;
}

/**
 * The starter profile for a drafted app, which the builder completes: `home`
 * from the purpose and out-of-scope lines, its one method `run` with the
 * drafted files, read-only when it has a recipe (a recipe runs only a
 * read-only method), new methods beside it, nothing to reuse yet, and
 * invariants from out of scope, each secret setting, and compatibility.
 */
export function starterProfile(
  app: AppSpec,
  at: {
    extension: string;
    model: string;
    tests: string;
    workflow: string;
    recipe?: string;
  },
  serves: string[],
): FactoryProfile {
  const s = app.specification;
  const nevers = s.outOfScope.map(never);
  const secrets = (s.settings ?? []).filter((x) => x.sensitive).map((x) =>
    `${x.name} is a secret: it is never logged, recorded or written to a resource`
  );
  return {
    apiVersion: FACTORY_PROFILE_V1,
    kind: "FactoryProfile",
    extension: at.extension,
    home: { for: s.purpose, never: nevers },
    methods: [{
      name: "run",
      model: at.model,
      workflow: at.workflow,
      ...(at.recipe ? { recipe: at.recipe } : {}),
      readOnly: Boolean(at.recipe),
      serves,
    }],
    newMethods: { model: at.model, workflow: "workflows/", tests: at.tests },
    reuse: [],
    fixtures: [],
    invariants: [...nevers, ...secrets, COMPATIBLE].map((text, i) => ({
      id: `INV${i + 1}`,
      text,
    })),
  };
}
