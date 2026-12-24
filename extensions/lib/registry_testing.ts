/**
 * Test support: a fake swamp registry for `result`'s check that a published
 * version was pushed (#161, ADR 0022). It answers the anonymous versions list
 * through a stub of `io.fetch` and `swamp extension version` as a `runSwamp`,
 * so no test asks the real registry.
 *
 * @module
 */
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { io } from "../models/draft.ts";
import type { SwampRun } from "./recipe_check.ts";

/** What the fake registry holds, and what it was asked. */
export interface FakeRegistry {
  /** A public package's versions, as anyone not signed in sees them. */
  public: Record<string, string[]>;
  /** A private package's latest version, as its own collective sees it. */
  private: Record<string, string | null>;
  /** Any other package's latest version, for tests about something else. */
  latest?: string;
  /** Every request answers as if the registry can't be reached. */
  down?: boolean;
  /** Versions on one page of the list; the real API gives 20. */
  perPage?: number;
  /** Each URL fetched and each swamp call, in order. */
  asked: string[];
}

export function fakeRegistry(
  over: Partial<Omit<FakeRegistry, "asked">> = {},
): FakeRegistry {
  return { public: {}, private: {}, ...over, asked: [] };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const LIST =
  /^https:\/\/swamp-club\.com\/api\/v1\/extensions\/(@[^/]+\/[^/?]+)\/versions\?page=(\d+)$/;

/**
 * Stub `io.fetch` with the registry's anonymous versions list until the
 * result is disposed. Any other URL fails the test.
 */
export function stubRegistry(reg: FakeRegistry): Disposable {
  return stub(io, "fetch", (url: string) => {
    reg.asked.push(String(url));
    if (reg.down) return Promise.reject(new TypeError("network is down"));
    const m = LIST.exec(String(url));
    if (!m) throw new Error(`unexpected fetch in a test: ${url}`);
    const versions = reg.public[m[1]];
    if (!versions) return Promise.resolve(json(404, { error: "not found" }));
    const per = reg.perPage ?? 20;
    const page = Number(m[2]);
    return Promise.resolve(json(200, {
      versions: versions.slice((page - 1) * per, page * per).map((v) => ({
        version: v,
      })),
      meta: { total: versions.length, page, perPage: per },
    }));
  });
}

/**
 * A `runSwamp` that answers `swamp extension version <pkg> --json` from the
 * registry, and passes every other call to `inner`, or fails the test.
 */
export function registrySwamp(reg: FakeRegistry, inner?: SwampRun): SwampRun {
  return (args, cwd, timeoutMs) => {
    if (args[0] === "extension" && args[1] === "version") {
      reg.asked.push(`swamp ${args.join(" ")}`);
      if (reg.down) {
        return Promise.resolve({
          code: 1,
          stdout: "",
          stderr: "Error: could not reach swamp-club.com",
        });
      }
      const latest = reg.private[args[2]] ?? reg.public[args[2]]?.[0] ??
        reg.latest ?? null;
      return Promise.resolve({
        code: 0,
        stdout: JSON.stringify({
          extensionName: args[2],
          currentPublished: latest,
          publishedAt: null,
          nextVersion: "2099.1.1.1",
        }),
        stderr: "",
      });
    }
    if (inner) return inner(args, cwd, timeoutMs);
    throw new Error(`unexpected swamp call in a test: ${args.join(" ")}`);
  };
}
