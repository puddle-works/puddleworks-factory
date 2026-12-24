/**
 * Test support: readiness's quality and test runs, faked so the model tests
 * run without swamp or a network.
 *
 * @module
 */
import type { SwampRun } from "./recipe_check.ts";
import type { TestRunner } from "./evidence.ts";
import { testNames } from "./readiness.ts";

/** The content hash the fake quality run reports. */
export const FAKE_HASH = "ab12".repeat(16);

/** The review report path push would name for `pkg` at FAKE_HASH. */
export const reviewPathFor = (pkg: string) =>
  `swamp-extension-review/${
    pkg.replaceAll("@", "_").replaceAll("/", "_")
  }-${FAKE_HASH}.json`;

/** A clean `swamp extension quality --json`, or undefined for other commands. */
export function fakeQuality(args: string[]) {
  if (args[0] !== "extension" || args[1] !== "quality") return undefined;
  return Promise.resolve({
    code: 0,
    stdout: JSON.stringify({
      cacheHash: FAKE_HASH,
      grade: "B",
      rubricVersion: 6,
      earnedPoints: 14,
      maxClientEarnablePoints: 14,
      gateFailures: [],
      factors: [{ id: "repository-verified", status: "provisional" }],
    }),
    stderr: "",
  });
}

/**
 * The type a checkout's app definition describes, as `behavior type describe`
 * would give it in a repo where `extension source add` named that checkout:
 * so a test that isn't about the app definition finds it matches.
 */
export async function fakeType(args: string[], dir: string) {
  const ok = (stdout = "{}") => ({ code: 0, stdout, stderr: "" });
  const at = args.slice(0, 3).join(" ");
  if (args.join(" ") === "repo init") return ok();
  if (at === "extension source add") {
    await Deno.writeTextFile(`${dir}/.fake-source`, args[3]);
    return ok();
  }
  if (at !== "behavior type describe") return undefined;
  const root = await Deno.readTextFile(`${dir}/.fake-source`);
  const app = args[3].split("/")[1];
  const { settings } = JSON.parse(
    await Deno.readTextFile(`${root}/${app}.app-definition.json`),
  ) as { settings: Array<{ name: string; sensitive: boolean }> };
  return ok(JSON.stringify({
    globalArguments: {
      properties: Object.fromEntries(
        settings.map((s) => [s.name, s.sensitive ? { sensitive: true } : {}]),
      ),
      required: settings.map((s) => s.name),
    },
  }));
}

/**
 * swamp, answering `extension quality`, and loading a type that matches the
 * checkout's app definition.
 */
export const fakeSwamp: SwampRun = async (args, dir) =>
  await fakeQuality(args) ?? await fakeType(args, dir) ??
    { code: 1, stdout: "", stderr: `not faked: ${args}` };

/** Every test in the checkout's *_test.ts files ran and passed. */
export const passingTests: TestRunner = async (dir) => {
  const tests: Array<{ name: string; passed: boolean }> = [];
  const walk = async (d: string) => {
    for await (const e of Deno.readDir(d)) {
      if (e.isDirectory) await walk(`${d}/${e.name}`);
      else if (e.name.endsWith("_test.ts")) {
        for (
          const name of testNames(await Deno.readTextFile(`${d}/${e.name}`))
        ) {
          tests.push({ name, passed: true });
        }
      }
    }
  };
  await walk(`${dir}/extensions`).catch(() => {});
  return { tests };
};

/**
 * A reviewRounds record holding round 1 of `version` at FAKE_HASH, for
 * tests of readiness that are not about rounds.
 */
export const roundRecord = (name: string, pkg: string, version: string) => {
  const round = {
    version,
    kind: "review",
    round: 1,
    contentHash: FAKE_HASH,
    commit: "0123456789abcdef",
    file: reviewPathFor(pkg),
    base: null,
    changed: [],
    granted: false,
    carriedFrom: null,
    startedAt: "2026-11-11T12:00:00.000Z",
  };
  return {
    name,
    targetDir: "/",
    rounds: [round],
    latest: { ...round, skeleton: null, previous: null },
  };
};

/**
 * Do to a rendered skeleton what every builder does, so readiness doesn't
 * block on it (#219): drop the sentence calling `run` a stub and its
 * TODO(draft), and give the result items a type.
 */
export async function finishSkeleton(dir: string): Promise<void> {
  const models = `${dir}/extensions/models`;
  for await (const e of Deno.readDir(models)) {
    if (!e.name.endsWith(".ts") || e.name.endsWith("_test.ts")) continue;
    const path = `${models}/${e.name}`;
    const text = await Deno.readTextFile(path);
    await Deno.writeTextFile(
      path,
      text
        .replace(
          /\. `run` is a stub: replace it with\n \* the real behaviour, keeping the argument names the workflow passes\./,
          ".",
        )
        .replace(
          /\n *\*\n *\* TODO\(draft\): implement\. Returns no items until then\./,
          "",
        )
        .replace("items: z.array(z.unknown())", "items: z.array(z.object({}))"),
    );
  }
}
