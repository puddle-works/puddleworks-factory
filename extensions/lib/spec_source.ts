/**
 * Read a spec from wherever it is, so Factory can build from an exported
 * outcome spec, an app spec a person wrote by hand, or one another tool
 * published.
 *
 * | `source` starts with | Read as                          |
 * | -------------------- | -------------------------------- |
 * | `{`                  | inline JSON                      |
 * | `https://`           | fetched; JSON or YAML            |
 * | any other `scheme://`| refused                          |
 * | anything else        | a file path; JSON or YAML        |
 *
 * The scheme is read whatever its case, after leading space. A URL is
 * stored, logged and shown without its login or query, where a token may be,
 * and so is the spec's own link back to where it was agreed.
 * The method arguments are not marked sensitive: swamp would then write `***`
 * over every copy of the value in the Factory's records, and it still keeps
 * workflow inputs as given.
 *
 * @module
 */
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import {
  APP_SPEC_V1,
  type AppSpec,
  parseAppSpec,
} from "../contracts/app_spec_v1.ts";
import {
  OUTCOME_SPEC_V1,
  type OutcomeSpec,
  parseOutcomeSpec,
} from "../contracts/outcome_spec_v1.ts";
import { safeText, shownUrl } from "./redact.ts";

/** The file system and network, passed in so tests need neither. */
export interface SpecIo {
  readTextFile: (path: string) => Promise<string>;
  /**
   * What is at a path, following symlinks, so a folder or a named pipe is
   * refused before it is read (#238). Without it, a path is read as it is.
   */
  stat?: (path: string) => Promise<Deno.FileInfo>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
}

const FETCH_SECONDS = 30;
const MAX_BYTES = 1_000_000;
const MAX_REDIRECTS = 5;

const timedOut = (source: string) =>
  new Error(`${source} did not answer within ${FETCH_SECONDS} seconds.`);

const httpsOnly = (source: string, to: string) =>
  new Error(
    `Refusing ${source}: it redirected to ${to}, and specs are only fetched over https.`,
  );

/**
 * Fetch over https only, following redirects here rather than in fetch, so a
 * hop to http is refused before anything is sent to it. `source` is the URL
 * as it may be shown.
 */
async function fetchHttps(
  start: string,
  source: string,
  io: SpecIo,
  signal: AbortSignal,
): Promise<Response> {
  let url = start;
  for (let hop = 0;; hop++) {
    let res: Response;
    try {
      res = await io.fetch(url, { redirect: "manual", signal });
    } catch (e) {
      if ((e as Error).name === "TimeoutError") throw timedOut(source);
      throw new Error(
        `Could not fetch ${source}: ${safeText((e as Error).message)}`,
      );
    }
    const location = res.headers.get("location");
    if (res.status < 300 || res.status > 399 || location === null) return res;
    await res.body?.cancel();
    if (hop === MAX_REDIRECTS) {
      throw new Error(
        `${source} redirected more than ${MAX_REDIRECTS} times.`,
      );
    }
    let next: string;
    try {
      next = new URL(location, url).href;
    } catch {
      throw new Error(
        `${source} redirected to a Location that is not a URL.`,
      );
    }
    if (!next.startsWith("https://")) {
      throw httpsOnly(source, shownUrl(next));
    }
    url = next;
  }
}

/** The body as text, refusing it once it passes MAX_BYTES. */
async function cappedText(res: Response, source: string): Promise<string> {
  const tooBig = () => new Error(`${source} is over 1 MB, too big for a spec.`);
  if (Number(res.headers.get("content-length")) > MAX_BYTES) {
    await res.body?.cancel();
    throw tooBig();
  }
  if (!res.body) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > MAX_BYTES) throw tooBig();
    chunks.push(chunk);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.length;
  }
  return new TextDecoder().decode(all);
}

export interface LoadedSpec {
  spec: AppSpec;
  /** `inline`, or the path or URL the spec was read from, without the URL's login or query. */
  source: string;
  /** SHA-256 of the spec's text as read (for a file, what `sha256sum` prints), in hex. */
  digest: string;
}

/** Where a spec is read from, as it may be logged: never the inline spec itself. */
export const sourceLabel = (source: string) =>
  source.trimStart().startsWith("{") ? "inline JSON" : safeText(source.trim());

async function readText(
  given: string,
  io: SpecIo,
): Promise<{ text: string; from: string }> {
  const source = given.trim();
  if (source.startsWith("{")) return { text: given, from: "inline" };
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(source)?.[1].toLowerCase();
  if (scheme !== undefined && scheme !== "https") {
    throw new Error(
      `Refusing to fetch ${
        safeText(shownUrl(source))
      }: specs are only fetched over https.`,
    );
  }
  if (scheme === "https") {
    const shown = safeText(shownUrl(source));
    let start: string;
    try {
      start = new URL(source).href;
    } catch {
      throw new Error(`${shown} is not a URL.`);
    }
    const res = await fetchHttps(
      start,
      shown,
      io,
      AbortSignal.timeout(FETCH_SECONDS * 1000),
    );
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`${shown} returned ${res.status}.`);
    }
    try {
      return { text: await cappedText(res, shown), from: shown };
    } catch (e) {
      // The time limit also covers reading the body.
      if ((e as Error).name === "TimeoutError") throw timedOut(shown);
      throw e;
    }
  }
  const path = safeText(source);
  // A symlink loop isn't a regular file (#238). A missing file, or one stat
  // can't see otherwise, is left to the read to report. The type is checked
  // by path and the file is then read by path, so a named pipe swapped in
  // between could still make the read wait; Deno can't open a file without
  // waiting on a pipe, so reading through one handle wouldn't close that.
  const info = await io.stat?.(source).catch((e: unknown) =>
    e instanceof Deno.errors.FilesystemLoop
      ? { isFile: false, isDirectory: false }
      : undefined
  );
  if (info?.isDirectory) {
    throw new Error(
      `${path} is a folder, not a spec file. Pass the spec file's path, or ` +
        "the spec itself.",
    );
  }
  if (info && !info.isFile) {
    throw new Error(
      `${path} isn't a regular file, so it can't be read as a spec. Pass ` +
        "the spec file's path, or the spec itself.",
    );
  }
  try {
    return { text: await io.readTextFile(source), from: path };
  } catch (e) {
    throw new Error(
      `Could not read ${path}: ${safeText((e as Error).message)}`,
    );
  }
}

/** Read text as JSON or YAML, saying where it came from when it is neither. */
async function readValue(
  source: string,
  io: SpecIo,
): Promise<{ value: unknown; text: string; from: string; where: string }> {
  const { text, from } = await readText(source, io);
  const where = from === "inline" ? "The inline spec" : from;
  try {
    // YAML is a superset of JSON, so one parser reads both.
    return { value: parseYaml(text), text, from, where };
  } catch (e) {
    throw new Error(
      `${where} is not JSON or YAML: ${(e as Error).message.split("\n")[0]}`,
    );
  }
}

/** Read and check an app spec. Throws a plain-language error naming the source. */
export async function loadAppSpec(
  source: string,
  io: SpecIo,
): Promise<LoadedSpec> {
  const { value, text, from, where } = await readValue(source, io);
  const parsed = parseAppSpec(value);
  if (!parsed.ok) {
    throw new Error(
      `${where} is not a valid ${APP_SPEC_V1} spec:\n- ${
        parsed.problems.join("\n- ")
      }`,
    );
  }
  const { spec } = parsed;
  // The link back is copied into the app's README and the Factory's records.
  return {
    spec: spec.source
      ? { ...spec, source: { ...spec.source, url: shownUrl(spec.source.url) } }
      : spec,
    source: from,
    digest: await sha256Hex(text),
  };
}

async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(
    new Uint8Array(hash),
    (b) => b.toString(16).padStart(2, "0"),
  )
    .join("");
}

/** JSON with object keys sorted at every depth, as Capture writes it. */
function canonicalJson(value: unknown): string {
  const sorted = (v: unknown): unknown =>
    Array.isArray(v)
      ? v.map(sorted)
      : v !== null && typeof v === "object"
      ? Object.fromEntries(
        Object.keys(v).sort().map((k) => [
          k,
          sorted((v as Record<string, unknown>)[k]),
        ]),
      )
      : v;
  return JSON.stringify(sorted(value));
}

/**
 * Capture's specHash of an outcome spec as it was read, before parsing drops
 * any field Factory's copy of the contract doesn't know: the SHA-256 of the
 * canonical JSON of its specification, without the version and its
 * changeSummary, which Capture adds on export.
 */
export function outcomeSpecHash(value: unknown): Promise<string> {
  const { version: _v, changeSummary: _c, ...content } =
    (value as { specification: Record<string, unknown> }).specification;
  return sha256Hex(canonicalJson(content));
}

/**
 * Read and check an outcome spec, from the same places as an app spec. One
 * whose specification isn't the one its specHash says was agreed is refused.
 * `spec` is it as Factory's copy of the contract reads it; `raw` is it with
 * every field it had. Both show the request link without a login or query.
 */
export async function loadOutcomeSpec(
  source: string,
  io: SpecIo,
): Promise<{ spec: OutcomeSpec; raw: OutcomeSpec; source: string }> {
  const { value, from, where } = await readValue(source, io);
  const parsed = parseOutcomeSpec(value);
  if (!parsed.ok) {
    throw new Error(
      `${where} is not a valid ${OUTCOME_SPEC_V1} spec:\n- ${
        parsed.problems.join("\n- ")
      }`,
    );
  }
  const { spec } = parsed;
  const hash = await outcomeSpecHash(value);
  if (hash !== spec.agreement.specHash) {
    throw new Error(
      `${where} is not the specification agreed: its SHA-256 is ${hash}, ` +
        `not the agreed specHash ${spec.agreement.specHash}. Export it again ` +
        "from where it was agreed, rather than editing it.",
    );
  }
  const shown = <T extends OutcomeSpec>(s: T): T => ({
    ...s,
    request: { ...s.request, url: shownUrl(s.request.url) },
  });
  return {
    spec: shown(spec),
    // Every field as read, those Factory's copy of the contract drops
    // included, so a stored copy still matches its specHash.
    raw: shown(value as OutcomeSpec),
    source: from,
  };
}
