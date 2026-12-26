/**
 * Tests for the readiness gate (request 312): real git repos on this disk,
 * and stand-ins for swamp, gh and the clock.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/gate_test.ts
 *
 * @module
 */
import {
  assert,
  assertEquals,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import {
  answerLines,
  checkGate,
  type GateArgs,
  type GateRecord,
  GateRecordSchema,
  type GateTools,
} from "./gate.ts";
import { mainReader } from "./history.ts";
import { checkoutGit } from "./git.ts";
import {
  gitCheckout,
  gitIn,
  NO_GLOBAL_GIT,
  withOrigin,
} from "./target_testing.ts";
import { FAKE_HASH, reviewPathFor } from "./evidence_testing.ts";

const REPO = "https://github.com/example/widgets";
const PKG = "@example/widgets";
const PR = `${REPO}/pull/7`;
const HASH = "a".repeat(64);
const OTHER = "b".repeat(64);
const RECORDS = "/Users/someone/records";
const REVIEW = reviewPathFor(PKG);

type Json = Record<string, unknown>;
type Out = { code: number; stdout: string; stderr: string };
const out = (value: unknown, code = 0): Out => ({
  code,
  stdout: JSON.stringify(value),
  stderr: "",
});

/** What the stand-ins answer; each test changes what it is about. */
interface World {
  dir: string;
  origin: string;
  /** The approved commit: the checkout's HEAD, one ahead of origin's main. */
  commit: string;
  /** Factory's records by data name, in the records repo. */
  store: Map<string, Json>;
  capture: Json | null;
  prHead: string;
  visibility: Json;
  readiness: Json;
  /** Called with each command first; what it returns or throws wins. */
  before: (
    key: string,
    args: string[],
  ) => Promise<Out | void> | Out | void;
  /** Each command as `before` got it, and its arguments. */
  calls: Array<{ key: string; args: string[]; cwd: string }>;
  clock: number;
  tools: GateTools;
}

/** The value given for `--input name=`. */
const input = (args: string[], name: string) =>
  args.find((a, i) => args[i - 1] === "--input" && a.startsWith(`${name}=`))
    ?.slice(name.length + 1);

const DRAFT = (dir: string): Json => ({
  name: "widgets",
  targetDir: dir,
  repository: REPO,
  source: { url: "http://127.0.0.1/requests/1", version: 2, specHash: HASH },
});

async function withWorld(fn: (w: World) => Promise<void>): Promise<void> {
  const { dir, commit } = await gitCheckout(REPO, "gate-app-");
  const origin = await withOrigin(dir, REPO);
  try {
    await commit("first");
    await gitIn(dir, "push", "-q", "origin", "main");
    await Deno.mkdir(`${dir}/swamp-extension-review`);
    await Deno.writeTextFile(`${dir}/${REVIEW}`, "{}\n");
    const w: World = {
      dir,
      origin,
      commit: await commit("the build"),
      store: new Map([
        ["widgets", DRAFT(dir)],
        ["visibility-widgets", {
          decision: "public",
          namesFile: "/lists/names.txt",
        }],
      ]),
      capture: { status: "building", version: 2, specHash: HASH },
      prHead: "",
      visibility: {},
      readiness: {},
      before: () => {},
      calls: [],
      clock: Date.parse("2026-12-26T12:00:00Z"),
      tools: null as unknown as GateTools,
    };
    w.prHead = w.commit;
    const answer = async (
      key: string,
      args: string[],
      cwd: string,
      fallback: () => Out,
    ): Promise<Out> => {
      w.calls.push({ key, args, cwd });
      return await w.before(key, args) ?? fallback();
    };
    const at = () => new Date(++w.clock).toISOString();
    w.tools = {
      now: () => new Date(++w.clock),
      home: "/Users/someone",
      git: checkoutGit,
      main: mainReader({ env: NO_GLOBAL_GIT }),
      gh: (args) =>
        answer(
          `gh ${args[0]}`,
          args,
          "",
          () =>
            args[0] === "pr"
              ? out({ headRefOid: w.prHead })
              : out({ visibility: "PUBLIC" }),
        ),
      swamp: (args, cwd) => {
        const key = args[0] === "workflow"
          ? args[2].replace("@puddleworks/puddleworks-factory-", "")
          : args[0] === "data"
          ? `query ${/name == "([^"]+)"/.exec(args[2])?.[1]}`
          : args[0] === "extension"
          ? "quality"
          : args[0] === "behavior"
          ? "capture-spec"
          : args.join(" ");
        return answer(key, args, cwd, () => {
          if (key.startsWith("query ")) {
            const held = w.store.get(key.slice(6));
            return out({ results: held ? [held] : [] });
          }
          if (key === "quality") {
            return out({
              cacheHash: FAKE_HASH,
              percentage: 87,
              ifProvisionalEarned: { percentage: 100 },
            });
          }
          if (key === "capture-spec") {
            return out({
              status: "succeeded",
              dataArtifacts: [{
                name: "result",
                attributes: {
                  items: w.capture ? [{ kind: "agreement", ...w.capture }] : [],
                },
              }],
            });
          }
          const targetDir = input(args, "targetDir");
          const later = w.store.get("requests-widgets")?.building;
          const record = later ? `${key}-widgets.${later}` : `${key}-widgets`;
          if (key === "visibility") {
            const decision = input(args, "decision");
            w.store.set(record, {
              targetDir,
              decision,
              recommendation: "public",
              canBePublic: true,
              problems: [],
              checks: [],
              ...(decision === "public" ? { commit: w.commit } : {}),
              assessedAt: at(),
              ...w.visibility,
            });
            return out({ status: "succeeded", jobs: [] });
          }
          if (key === "readiness") {
            w.store.set(record, {
              targetDir,
              commit: input(args, "commit"),
              ready: true,
              blockers: [],
              package: PKG,
              version: "2026.12.26.1",
              assessedAt: at(),
              ...w.readiness,
            });
            return out({ status: "succeeded", jobs: [] });
          }
          throw new Error(`not faked: ${key}`);
        });
      },
    };
    await fn(w);
  } finally {
    await Deno.remove(dir, { recursive: true });
    await Deno.remove(origin, { recursive: true });
  }
}

const check = async (
  w: World,
  args: Partial<GateArgs> = {},
): Promise<GateRecord> =>
  GateRecordSchema.parse(
    await checkGate(
      { app: "widgets", commit: w.commit, ...args },
      {
        factoryRepo: RECORDS,
        ownRepo: "/Users/someone/desk",
        captureSpec: "capture-spec-model",
      },
      w.tools,
    ),
  );

const status = (r: GateRecord) =>
  Object.fromEntries(r.checks.map((c) => [c.id, c.status]));
const all = (r: GateRecord) => r.blockers.join("\n");
const FULL = { pullRequest: PR, captureNumber: 1 };

function assertBlocked(r: GateRecord, ...texts: string[]) {
  assertEquals(r.ready, false, all(r));
  for (const text of texts) assertStringIncludes(all(r), text);
}

Deno.test("gate AC1: a commit that passes everything is ready, with that commit, for a public decision", () =>
  withWorld(async (w) => {
    const r = await check(w, FULL);
    assertEquals(r.blockers, []);
    assertEquals(r.ready, true);
    assertEquals(r.commit, w.commit);
    assertEquals(r.recommendation, "public");
    assertEquals(r.decision, "public");
    assertEquals(status(r), {
      git: "passed",
      pullRequest: "passed",
      capture: "passed",
      visibility: "passed",
      readiness: "passed",
    });
    const visibility = w.calls.find((c) => c.key === "visibility")!;
    assertEquals(visibility.cwd, RECORDS);
    assertEquals(input(visibility.args, "quality"), "87");
    assertEquals(input(visibility.args, "provisionalQuality"), "100");
    assertEquals(input(visibility.args, "repoVisibility"), "public");
    assertEquals(input(visibility.args, "namesFile"), "/lists/names.txt");
    const readiness = w.calls.find((c) => c.key === "readiness")!;
    assertEquals(input(readiness.args, "review"), REVIEW);
    assertEquals(input(readiness.args, "commit"), w.commit);
    assertEquals(input(readiness.args, "pullRequest"), PR);
  }));

Deno.test("gate AC1: a private decision is ready though its visibility record names no commit", () =>
  withWorld(async (w) => {
    w.store.set("visibility-widgets", {
      decision: "private",
      privateReason: { reason: "r", until: "u", publicWhen: "p" },
    });
    const r = await check(w);
    assertEquals(r.blockers, []);
    assertEquals(r.ready, true);
    const { args } = w.calls.find((c) => c.key === "visibility")!;
    assertEquals(input(args, "decision"), "private");
    assertEquals(input(args, "privateReason"), "r");
    assertEquals(input(args, "privateUntil"), "u");
    assertEquals(input(args, "publicWhen"), "p");
  }));

Deno.test("gate: readiness's own blockers, and failed required checks, block and are listed", () =>
  withWorld(async (w) => {
    w.readiness = { ready: false, blockers: ["AC9 has no test."] };
    w.visibility = {
      canBePublic: false,
      problems: ["No names list."],
      checks: [
        { id: "emails", role: "required", ok: false },
        { id: "audience", role: "signal", ok: false },
      ],
    };
    const r = await check(w);
    assertBlocked(r, "AC9 has no test.", "emails", "No names list.");
    assert(!all(r).includes("audience"));
    assertEquals(status(r).readiness, "blocked");
    assertEquals(status(r).visibility, "blocked");
  }));

Deno.test("gate: readiness that isn't ready blocks even when it lists nothing", () =>
  withWorld(async (w) => {
    w.readiness = { ready: false, blockers: [] };
    assertBlocked(await check(w), "not ready");
  }));

Deno.test("gate AC3: an unclean checkout is blocked, and says so", () =>
  withWorld(async (w) => {
    await Deno.writeTextFile(`${w.dir}/new.txt`, "x");
    assertBlocked(await check(w), "isn't clean", "new.txt");
  }));

for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
  Deno.test(`gate AC3: an edit hidden by ${flag} is blocked`, () =>
    withWorld(async (w) => {
      await gitIn(w.dir, "update-index", flag, REVIEW);
      await Deno.writeTextFile(`${w.dir}/${REVIEW}`, "changed\n");
      assertBlocked(await check(w), "told not to check", REVIEW);
    }));
}

Deno.test("gate AC3: a checkout at another commit is blocked, naming both", () =>
  withWorld(async (w) => {
    const approved = w.commit;
    await gitIn(w.dir, "commit", "-q", "--allow-empty", "-m", "later");
    const head = (await gitIn(w.dir, "rev-parse", "HEAD")).trim();
    assertBlocked(await check(w, { commit: approved }), approved, head);
  }));

Deno.test("gate AC3: a PR head that differs is blocked, naming both", () =>
  withWorld(async (w) => {
    w.prHead = "c".repeat(40);
    const r = await check(w, FULL);
    assertBlocked(r, w.prHead, w.commit);
    assertEquals(status(r).pullRequest, "blocked");
  }));

Deno.test("gate AC3: a PR in another repo is blocked, and not looked up", () =>
  withWorld(async (w) => {
    const r = await check(w, {
      pullRequest: "https://github.com/example/other/pull/7",
    });
    assertBlocked(r, "example/other");
    assertEquals(w.calls.some((c) => c.key === "gh pr"), false);
  }));

/** Move origin's main on to a commit this checkout doesn't have. */
async function moveMain(w: World): Promise<string> {
  const other = await Deno.makeTempDir({ prefix: "gate-other-" });
  try {
    await gitIn(other, "clone", "-q", w.origin, "c");
    const c = `${other}/c`;
    await gitIn(c, "config", "user.email", "test@example.com");
    await gitIn(c, "config", "user.name", "Test");
    await gitIn(c, "commit", "-q", "--allow-empty", "-m", "someone else's");
    await gitIn(c, "push", "-q", "origin", "HEAD:main");
    return (await gitIn(c, "rev-parse", "HEAD")).trim();
  } finally {
    await Deno.remove(other, { recursive: true });
  }
}

Deno.test("gate AC3: a commit that doesn't fast-forward main is blocked, naming both, and no ref moves", () =>
  withWorld(async (w) => {
    const refs = await gitIn(w.dir, "for-each-ref");
    const main = await moveMain(w);
    const r = await check(w);
    assertBlocked(r, "fast-forward", w.commit, main);
    assertEquals(r.mainCommit, main);
    assertEquals(await gitIn(w.dir, "for-each-ref"), refs);
  }));

Deno.test("gate: a commit that is main already is ready", () =>
  withWorld(async (w) => {
    await gitIn(w.dir, "push", "-q", "origin", "HEAD:main");
    assertEquals((await check(w)).blockers, []);
  }));

Deno.test("gate AC4: another hash or version in Capture is blocked, naming both versions", () =>
  withWorld(async (w) => {
    w.capture = { status: "building", version: 3, specHash: OTHER };
    const r = await check(w, FULL);
    assertBlocked(r, "version 2", "version 3", HASH, OTHER);
    assertEquals(status(r).capture, "blocked");
    w.capture = { status: "building", version: 2, specHash: OTHER };
    assertBlocked(await check(w, FULL), HASH, OTHER);
  }));

for (
  const state of ["discussing", "ready_for_agreement", "closed", undefined]
) {
  Deno.test(`gate AC4: a request that is ${state ?? "in no state"} is blocked, though its last agreed spec matches`, () =>
    withWorld(async (w) => {
      w.capture = { status: state, version: 2, specHash: HASH };
      assertBlocked(await check(w, FULL), "Capture");
    }));
}

Deno.test("gate AC4: a request Capture has no agreed spec for, and a build with no spec, are blocked", () =>
  withWorld(async (w) => {
    w.capture = null;
    assertBlocked(await check(w, FULL), "no agreed spec for #1");
    w.capture = { status: "building", version: 2, specHash: HASH };
    const { source: _none, ...draft } = DRAFT(w.dir);
    w.store.set("widgets", draft);
    assertBlocked(await check(w, FULL), "no agreed spec to compare");
  }));

Deno.test("gate: a later request being built is compared with its own spec, and its own records are read", () =>
  withWorld(async (w) => {
    w.store.set("requests-widgets", {
      building: "r2",
      requests: [{
        id: "r2",
        source: { url: "u", version: 1, specHash: OTHER },
        targetDir: w.dir,
      }],
    });
    w.store.set("visibility-widgets.r2", { decision: "public" });
    w.capture = { status: "building", version: 1, specHash: OTHER };
    const r = await check(w, { captureNumber: 1 });
    assertEquals(r.blockers, []);
    assertEquals(status(r).capture, "passed");
    assert(w.calls.some((c) => c.key === "query readiness-widgets.r2"));
  }));

Deno.test("gate: an app Factory has no record of is blocked", () =>
  withWorld(async (w) => {
    w.store.clear();
    const r = await check(w, FULL);
    assertBlocked(r, "no build of widgets");
    assertEquals(r.checks.some((c) => c.status === "passed"), false);
  }));

Deno.test("gate: with no visibility decision given or recorded, it is blocked and says what to give", () =>
  withWorld(async (w) => {
    w.store.delete("visibility-widgets");
    assertBlocked(await check(w), "decision");
    assertEquals(w.calls.some((c) => c.key === "visibility"), false);
    const r = await check(w, { decision: "public", namesFile: "/n.txt" });
    assertEquals(r.blockers, []);
  }));

Deno.test("gate: swamp's own error, on stderr as it gives it, is the blocker", () =>
  withWorld(async (w) => {
    w.before = (key) => {
      if (key === "readiness") {
        return {
          code: 1,
          stdout: "",
          stderr: JSON.stringify({ error: "Workflow not found" }, null, 2),
        };
      }
    };
    assertBlocked(await check(w), "Workflow not found");
  }));

Deno.test("gate: an input is passed to a workflow as text, never as a file or an expression", () =>
  withWorld(async (w) => {
    const why = { privateUntil: "u", publicWhen: "p" };
    await check(w, { ...why, decision: "private", privateReason: "@/etc/x" });
    const { args } = w.calls.find((c) => c.key === "visibility")!;
    assertEquals(input(args, "privateReason"), "\\@/etc/x");
    // workflow run has no such option; behavior run does.
    assertEquals(args.includes("--literal-inputs"), false);
    w.calls.length = 0;
    const r = await check(w, {
      ...why,
      decision: "private",
      privateReason: "${{ env.HOME }}",
    });
    assertBlocked(r, "privateReason", "expression");
    assertEquals(w.calls.some((c) => c.key === "visibility"), false);
  }));

Deno.test("gate: a public decision keeps the reason its manifest is still private, and a given one replaces it", () =>
  withWorld(async (w) => {
    const last = {
      decision: "public",
      namesFile: "/lists/names.txt",
      privateReason: { reason: "r", until: "u", publicWhen: "p" },
    };
    w.store.set("visibility-widgets", last);
    await check(w);
    const { args } = w.calls.find((c) => c.key === "visibility")!;
    assertEquals(input(args, "privateReason"), "r");
    assertEquals(input(args, "privateUntil"), "u");
    assertEquals(input(args, "publicWhen"), "p");
    assertEquals(input(args, "namesFile"), "/lists/names.txt");
    w.calls.length = 0;
    await check(w, { privateReason: "other" });
    const given = w.calls.find((c) => c.key === "visibility")!;
    assertEquals(input(given.args, "privateReason"), "other");
    // Turning private needs a reason of its own, not the one of a public build.
    w.store.set("visibility-widgets", last);
    w.calls.length = 0;
    await check(w, { decision: "private" });
    const turned = w.calls.find((c) => c.key === "visibility")!;
    assertEquals(input(turned.args, "privateReason"), undefined);
  }));

Deno.test("gate AC3: a file git ignores where the package's code is blocks, and one elsewhere doesn't", () =>
  withWorld(async (w) => {
    await Deno.writeTextFile(
      `${w.dir}/.git/info/exclude`,
      "hidden.ts\n.env\n.DS_Store\n",
    );
    await Deno.mkdir(`${w.dir}/extensions/lib`, { recursive: true });
    await Deno.writeTextFile(`${w.dir}/.env`, "x");
    await Deno.writeTextFile(`${w.dir}/extensions/.DS_Store`, "x");
    assertEquals((await check(w)).blockers, []);
    await Deno.writeTextFile(`${w.dir}/extensions/lib/hidden.ts`, "x");
    assertBlocked(await check(w), "ignores", "extensions/lib/hidden.ts");
  }));

Deno.test("gate: a shallow checkout is blocked with what to run, not called behind main", () =>
  withWorld(async (w) => {
    await Deno.writeTextFile(`${w.dir}/.git/shallow`, `${w.commit}\n`);
    const r = await check(w);
    assertBlocked(r, "git fetch --unshallow");
    assertEquals(all(r).includes("fast-forward"), false);
  }));

// Every command, failing, timing out and answering nonsense in turn.
for (
  const key of [
    "query widgets",
    "query requests-widgets",
    "query visibility-widgets",
    "query readiness-widgets",
    "quality",
    "gh pr",
    "gh repo",
    "capture-spec",
    "visibility",
    "readiness",
  ]
) {
  for (const how of ["fails", "times out", "answers nonsense"] as const) {
    Deno.test(`gate: blocked when ${key} ${how}`, () =>
      withWorld(async (w) => {
        w.before = (k) => {
          if (k !== key) return;
          if (how === "times out") throw new Error("gave no answer in 60 s");
          if (how === "fails") return { code: 1, stdout: "", stderr: "broke" };
          return { code: 0, stdout: "not json", stderr: "" };
        };
        assertBlocked(await check(w, FULL));
      }));
  }
}

Deno.test("gate: blocked when git can't read the checkout, or main", () =>
  withWorld(async (w) => {
    const { git, main } = w.tools;
    w.tools.git = () => () => Promise.reject(new Error("git was given up on"));
    assertBlocked(await check(w), "git was given up on");
    w.tools.git = git;
    w.tools.main = () => Promise.resolve({ error: "no answer from origin" });
    assertBlocked(await check(w), "no answer from origin");
    w.tools.main = main;
    await gitIn(w.origin, "update-ref", "-d", "refs/heads/main");
    assertBlocked(await check(w), "main");
  }));

for (const which of ["visibility", "readiness"] as const) {
  Deno.test(`gate: a ${which} record that isn't this run's is never used`, () =>
    withWorld(async (w) => {
      w[which] = { assessedAt: "2026-12-26T11:59:59.000Z" };
      assertBlocked(await check(w), "before this check");
      w[which] = { targetDir: "/somewhere/else" };
      assertBlocked(await check(w), "another checkout");
      w[which] = { commit: "d".repeat(40) };
      assertBlocked(await check(w), "d".repeat(40));
    }));

  Deno.test(`gate: a ${which} run that says it failed is blocked, though it left a record`, () =>
    withWorld(async (w) => {
      w.before = (key) => {
        if (key !== which) return;
        return out({
          status: "failed",
          jobs: [{ steps: [{ status: "failed", error: "the reason" }] }],
        }, 1);
      };
      w.store.set(`${which}-widgets`, {
        decision: "public",
        targetDir: w.dir,
        canBePublic: true,
        ready: true,
        blockers: [],
        commit: w.commit,
        assessedAt: "2027-01-01T00:00:00.000Z",
      });
      assertBlocked(await check(w), "the reason");
    }));
}

Deno.test("gate: the checkout moving during the run is blocked", () =>
  withWorld(async (w) => {
    w.before = async (key) => {
      if (key === "readiness") {
        await Deno.writeTextFile(`${w.dir}/left-by-a-test.txt`, "x");
      }
    };
    assertBlocked(await check(w), "left-by-a-test.txt");
  }));

Deno.test("gate: main moving during the run is blocked", () =>
  withWorld(async (w) => {
    let main = "";
    w.before = async (key) => {
      if (key === "readiness") main = await moveMain(w);
    };
    assertBlocked(await check(w), "fast-forward", main);
  }));

Deno.test("gate: the PR head or Capture's spec moving during the run is blocked", () =>
  withWorld(async (w) => {
    w.before = (key) => {
      if (key === "readiness") w.prHead = "e".repeat(40);
    };
    const pr = await check(w, FULL);
    assertBlocked(pr, "e".repeat(40));
    assertEquals(status(pr).pullRequest, "blocked");
    w.prHead = w.commit;
    w.before = (key) => {
      if (key === "readiness") {
        w.capture = { status: "discussing", version: 2, specHash: HASH };
      }
    };
    const spec = await check(w, FULL);
    assertBlocked(spec, "discussing");
    assertEquals(status(spec).capture, "blocked");
  }));

Deno.test("gate: what blocks both times is said once", () =>
  withWorld(async (w) => {
    w.prHead = "c".repeat(40);
    const r = await check(w, FULL);
    assertEquals(r.blockers.length, 1, all(r));
  }));

Deno.test("gate: no path, email or secret from another program reaches the record", () =>
  withWorld(async (w) => {
    const secret = `ghp_${"a1B2".repeat(9)}`;
    w.readiness = {
      ready: false,
      blockers: [
        `The review report ${w.dir}/${REVIEW} is not for the content as it is now`,
        `ask someone.real@company.co about /Users/someone/x and /home/other/y`,
        `token ${secret}`,
        `see -Users-someone-dev and file:///Users/someone/z`,
      ],
    };
    w.before = (key) => {
      if (key === "visibility") {
        return out({
          status: "failed",
          jobs: [{
            steps: [{
              status: "failed",
              error:
                `${w.dir} does not look like an app repo checkout; ${RECORDS}/x`,
            }],
          }],
        }, 1);
      }
    };
    const r = await check(w);
    assertBlocked(r, "does not look like an app repo checkout");
    const text = JSON.stringify(r);
    for (
      const bad of [w.dir, "/Users/", "/home/", "-Users-", "company.co", secret]
    ) {
      assertEquals(text.includes(bad), false, `${bad} in ${text}`);
    }
  }));

Deno.test("gate: it only reads, and never pushes, publishes or merges", () =>
  withWorld(async (w) => {
    await check(w, FULL);
    for (const { key, args } of w.calls) {
      assertEquals(
        /\b(push|publish|merge|edit|--force)\b/.test(args.join(" ")),
        false,
        key,
      );
    }
  }));

Deno.test("gate AC5: the answer gives ready or blocked, the commit, each blocker, and what wasn't checked", () =>
  withWorld(async (w) => {
    const ready = answerLines(await check(w));
    assertStringIncludes(ready[0], "widgets is ready");
    assertStringIncludes(ready[0], w.commit);
    assertStringIncludes(
      ready.join("\n"),
      "Not asked for: pull request, agreed spec",
    );
    w.prHead = "c".repeat(40);
    w.readiness = { ready: false, blockers: ["AC9 has no test."] };
    const blocked = answerLines(await check(w, FULL));
    assertStringIncludes(blocked[0], "widgets is blocked");
    assertStringIncludes(blocked[0], w.commit);
    assert(blocked.some((l) => l.includes("AC9 has no test.")));
    assert(blocked.some((l) => l.includes("c".repeat(40))));
    assertEquals(blocked.join("\n").includes("Not asked for"), false);
  }));
