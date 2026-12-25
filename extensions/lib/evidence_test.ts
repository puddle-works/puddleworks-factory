// Parsing what swamp and deno report, for readiness's evidence (#50).
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  parseJunit,
  parseQuality,
  realTests,
  testPermissions,
} from "./evidence.ts";
import type { SwampRun } from "./recipe_check.ts";

// Trimmed from `deno test --reporter=junit` with one failing test.
const JUNIT = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="deno test" tests="3" failures="1" errors="0" time="0.011">
    <testsuite name="./extensions/models/app_test.ts" tests="3" disabled="0" errors="0" failures="1">
        <testcase name="model type matches the app spec" classname="./extensions/models/app_test.ts" time="0.024" line="28" col="6">
            <failure message="Uncaught AssertionError: Values are not equal.">x</failure>
        </testcase>
        <testcase name="run handles &quot;quoted&quot; &amp; &lt;odd&gt; names" classname="./extensions/models/app_test.ts" time="0.000" line="32" col="6">
        </testcase>
        <testcase name="self closed" classname="x" time="0" line="1" col="1"/>
    </testsuite>
</testsuites>`;

Deno.test("parseJunit: a testcase with a failure did not pass, others did", () => {
  assertEquals(parseJunit(JUNIT), [
    { name: "model type matches the app spec", passed: false },
    { name: 'run handles "quoted" & <odd> names', passed: true },
    { name: "self closed", passed: true },
  ]);
});

Deno.test("parseQuality: reads the hash, points and what is missing", () => {
  const q = parseQuality(JSON.stringify({
    cacheHash: "9d7c".repeat(16),
    grade: "C",
    rubricVersion: 6,
    earnedPoints: 12,
    maxClientEarnablePoints: 14,
    gateFailures: [{ gate: "fmt-lint", message: "Extension has lint issues." }],
    factors: [
      { id: "has-readme", status: "missing" },
      { id: "dependency-trust", status: "partial" },
      { id: "repository-verified", status: "provisional" },
    ],
  }));
  assertEquals("error" in q ? q.error : q.missing, [
    "has-readme",
    "dependency-trust",
  ]);
  assertEquals("error" in q ? null : q.gateFailures, [
    "Extension has lint issues.",
  ]);
});

Deno.test("parseQuality: output with no content hash can't be used", () => {
  assertEquals("error" in parseQuality("{}"), true);
  assertEquals("error" in parseQuality("not json"), true);
});

// The app's CI test command, as render writes it into ci.yml (the
// publish job's `tests:` input), with the permissions the app's tests need.
const CI = `jobs:
  test:
    steps:
      - run: deno test --allow-read --allow-write --allow-run=git extensions/models/
  publish:
    with:
      visibility: private # must equal visibility: in manifest.yaml
      tests: deno test --allow-read --allow-write --allow-run=git extensions/models/ # as CI runs them
`;

/** The flags testPermissions takes from ci.yml, or the error it gives. */
const flagsOf = (ciYml: string | null) => {
  const got = testPermissions(ciYml);
  return "flags" in got ? got.flags : got;
};

/** A ci.yml whose publish job's tests input is command, quoted for YAML. */
const testsIs = (command: string) =>
  `jobs:\n  publish:\n    with:\n      tests: ${JSON.stringify(command)}\n`;

Deno.test("testPermissions: the permission flags of ci.yml's tests command, nothing else", () => {
  assertEquals(flagsOf(CI), [
    "--allow-read",
    "--allow-write",
    "--allow-run=git",
  ]);
  const withTests = (value: string) =>
    `jobs:\n  publish:\n    with:\n      tests: ${value}\n      dry-run: true\n`;
  assertEquals(
    flagsOf(
      withTests(
        "deno test -A --reporter=dot --config x.json --deny-net=a.example --ignore-env=X extensions/models/",
      ),
    ),
    ["-A", "--deny-net=a.example", "--ignore-env=X"],
  );
  assertEquals(flagsOf(withTests("deno test extensions/models/")), []);
  assertEquals(flagsOf("jobs: {}\n"), []);
  assertEquals(flagsOf(null), []);
});

Deno.test("testPermissions: reads the publish job's tests input however ci.yml writes it", () => {
  const ci = (value: string) =>
    `jobs:
  tests:
    runs-on: ubuntu-24.04
    steps:
      - run: deno test extensions/models/
  publish:
    with:
      tests: ${value}
      dry-run: true
`;
  // A job named tests above it is not the tests command.
  assertEquals(
    flagsOf(ci("deno test --allow-read --allow-run=git extensions/")),
    ["--allow-read", "--allow-run=git"],
  );
  // Deno 2's short flags, with and without a value.
  assertEquals(
    flagsOf(
      ci("deno test -R -W=. -N=a.example -E -S -I --allow-run=git -q"),
    ),
    ["-R", "-W=.", "-N=a.example", "-E", "-S", "-I", "--allow-run=git"],
  );
  // A quoted value keeps its last flag, and a folded one is one command.
  assertEquals(
    flagsOf(ci('"deno test --allow-read --allow-write"')),
    ["--allow-read", "--allow-write"],
  );
  assertEquals(
    flagsOf(
      ci(
        ">-\n        deno test --allow-read\n        --allow-write extensions/",
      ),
    ),
    ["--allow-read", "--allow-write"],
  );
  // An empty value gives none, not the next line's words.
  assertEquals(flagsOf(ci("")), []);
});

// puddleworks-factory#197: a repo Factory didn't build may give no job a
// tests input and run its tests in a step, as @puddleworks/capture does.
Deno.test("testPermissions: with no tests input, the flags of the step that tests extensions/models", () => {
  const steps = (...items: string[]) =>
    `jobs:\n  test:\n    steps:\n${
      items.map((i) => `      - ${i}\n`).join("")
    }`;
  const own =
    "run: deno test --frozen --allow-read --allow-net=127.0.0.1 extensions/models/ web/ tests/";
  const flags = ["--allow-read", "--allow-net=127.0.0.1"];
  assertEquals(flagsOf(steps("uses: actions/checkout@v7", own)), flags);
  // Not a step that tests something else, runs elsewhere or only checks.
  assertEquals(
    flagsOf(steps(
      "run: deno test -A tests/app_test.ts",
      "run: deno check extensions/models/",
      `{ run: deno test -A extensions/models/, working-directory: app }`,
      own,
    )),
    flags,
  );
  assertEquals(flagsOf(steps("run: deno test -A tests/")), []);
  // The tests input still wins: it is what gates the release.
  assertEquals(
    flagsOf(
      `${
        steps(own)
      }  publish:\n    with:\n      tests: deno test -R extensions/\n`,
    ),
    ["-R"],
  );
  // A step it can't read as the shell would is an error, not a guess.
  assertEquals(
    "error" in testPermissions(
      steps("run: deno test $FLAGS extensions/models/"),
    ),
    true,
  );
});

// The step is used only if CI runs it as readiness does: from the repo root,
// in bash or sh. A step that runs elsewhere, never runs or in another shell is
// passed over, and readiness says so when no step is left.
Deno.test("testPermissions: a step that runs elsewhere, never or in another shell is passed over, and said", () => {
  const own = "run: deno test --allow-read=. extensions/models/";
  const other = "run: deno test -R extensions/models/ tests/";
  const job = (name: string, head: string, ...items: string[]) =>
    `  ${name}:\n${head}    steps:\n${
      items.map((i) => `      - ${i}\n`).join("")
    }`;
  /** A step with `field` set as well as run, in block style. */
  const st = (field: string, run = own) => `${field}\n        ${run}`;
  const wf = (top: string, ...jobs: string[]) =>
    `${top}jobs:\n${jobs.join("")}`;
  const passedOver = (yml: string, why: string) => {
    const got = testPermissions(yml);
    assertEquals("flags" in got && got.flags, []);
    const note = "note" in got ? got.note ?? "" : "";
    assertStringIncludes(note, "passed over");
    assertStringIncludes(note, why);
    assertStringIncludes(note, "no permissions");
  };
  // Job defaults: that job's steps run elsewhere; the next job's still count.
  const wd = "    defaults:\n      run:\n        working-directory: app\n";
  assertEquals(
    flagsOf(wf("", job("a", wd, own), job("b", "", other))),
    ["-R"],
  );
  passedOver(wf("", job("a", wd, own)), "working-directory");
  // Workflow defaults: every step runs elsewhere.
  passedOver(
    wf("defaults:\n  run:\n    working-directory: app\n", job("a", "", own)),
    "working-directory",
  );
  // A step or job that never runs.
  for (const never of ["false", "${{ false }}", "'false'"]) {
    passedOver(
      wf("", job("a", "", st(`if: ${never}`))),
      "never runs",
    );
    passedOver(wf("", job("a", `    if: ${never}\n`, own)), "never runs");
  }
  // A condition that can hold still runs.
  assertEquals(
    flagsOf(wf("", job("a", "", st("if: github.ref == 'refs/heads/main'")))),
    ["--allow-read=."],
  );
  // Another shell, from the step, the job or the workflow, or Windows' pwsh.
  passedOver(wf("", job("a", "", st("shell: pwsh"))), "pwsh");
  passedOver(
    wf("", job("a", "    defaults:\n      run:\n        shell: python\n", own)),
    "python",
  );
  passedOver(
    wf("defaults:\n  run:\n    shell: cmd\n", job("a", "", own)),
    "cmd",
  );
  passedOver(wf("", job("a", "    runs-on: windows-latest\n", own)), "pwsh");
  passedOver(
    wf("", job("a", "    runs-on: [self-hosted, windows]\n", own)),
    "pwsh",
  );
  // A step's own bash wins over its job's pwsh.
  assertEquals(
    flagsOf(wf(
      "",
      job(
        "a",
        "    defaults:\n      run:\n        shell: pwsh\n",
        st("shell: bash"),
      ),
    )),
    ["--allow-read=."],
  );
  // bash and sh are read as readiness reads them, a step's own shell too.
  assertEquals(
    flagsOf(wf(
      "defaults:\n  run:\n    shell: pwsh\n",
      job("a", "    runs-on: windows-latest\n", st("shell: bash")),
    )),
    ["--allow-read=."],
  );
  assertEquals(
    flagsOf(wf("", job("a", "", st('shell: "sh -e {0}"')))),
    ["--allow-read=."],
  );
  // A tests input is used as it is: these are only the fallback's limits.
  assertEquals(
    flagsOf(
      "defaults:\n  run:\n    working-directory: app\njobs:\n  publish:\n    with:\n      tests: deno test -R extensions/\n",
    ),
    ["-R"],
  );
  // A step that can't be read says it is the step, not the tests input.
  const bad = testPermissions(
    wf("", job("a", "", "run: deno test $FLAGS extensions/models/")),
  );
  assertEquals("error" in bad, true);
  assertStringIncludes(
    "error" in bad ? bad.error : "",
    "ci.yml's step that runs deno test",
  );
  const badInput = testPermissions(
    "jobs:\n  publish:\n    with:\n      tests: deno test $FLAGS x/\n",
  );
  assertStringIncludes(
    "error" in badInput ? badInput.error : "",
    "ci.yml's tests command",
  );
});

Deno.test("testPermissions: only the deno test command's own flags, in every form deno takes (#147)", () => {
  const ci = (value: string) =>
    `jobs:\n  publish:\n    with:\n      tests: ${value}\n`;
  // Combined short flags and permission sets, passed on as written.
  assertEquals(flagsOf(ci("deno test -RW extensions/")), ["-RW"]);
  assertEquals(flagsOf(ci("deno test -RWN=a.example -E=HOME x/")), [
    "-RWN=a.example",
    "-E=HOME",
  ]);
  assertEquals(flagsOf(ci("deno test -P extensions/")), ["-P"]);
  assertEquals(
    flagsOf(ci("deno test -P=ci --permission-set=ci --permission-set")),
    ["-P=ci", "--permission-set=ci", "--permission-set"],
  );
  // Other commands' flags are not deno's, whatever joins them.
  assertEquals(
    flagsOf(
      ci("grep -R -E foo . && ls -S && deno test -R extensions/"),
    ),
    ["-R"],
  );
  assertEquals(
    flagsOf(
      ci(
        "deno fmt --check; deno lint -q | tee lint.log || cp -R a b & deno test --allow-read=. extensions/models/ && sed -E s/a/b/ x",
      ),
    ),
    ["--allow-read=."],
  );
  // Variables set for it, and arguments after -- that go to the tests.
  assertEquals(
    flagsOf(
      ci("NO_COLOR=1 deno test -N extensions/ -- -A --allow-all"),
    ),
    ["-N"],
  );
  // A literal block: commands on separate lines, a continuation, a comment.
  assertEquals(
    flagsOf(
      ci(
        "|\n        deno check -I extensions/\n        deno test -R \\\n          --allow-run=git extensions/models/ # not -A\n",
      ),
    ),
    ["-R", "--allow-run=git"],
  );
  // No deno test command, no permissions, and a note that says so.
  for (const command of ["deno task test -A", "echo deno test -A"]) {
    const got = testPermissions(ci(command));
    assertEquals("flags" in got && got.flags, []);
    assertStringIncludes("note" in got ? got.note ?? "" : "", "no deno test");
    assertStringIncludes("note" in got ? got.note ?? "" : "", command);
  }
  assertEquals(testPermissions(ci("")), { flags: [], config: [] });
});

Deno.test("testPermissions: a permission set only from a single plain deno test command", () => {
  const ci = (value: string) =>
    `jobs:\n  publish:\n    with:\n      tests: ${JSON.stringify(value)}\n`;
  // One plain command: its flags, as before.
  for (
    const [command, flags] of [
      ["deno test -P extensions/", ["-P"]],
      ["deno test -RP=ci --filter x extensions/", ["-RP=ci"]],
      ["deno test --permission-set=ci -N x/ -- -A", [
        "--permission-set=ci",
        "-N",
      ]],
      ["deno test \\\n  -P \\\n  extensions/ # -A\n", ["-P"]],
      ["deno test -P --junit-path=j\r-A extensions/", ["-P"]],
    ] as const
  ) assertEquals(flagsOf(ci(command)), [...flags], command);
  // Anything else, however harmless, is refused (rounds 1 to 3 of the
  // 2026.11.23.1 review found each of these, or its like).
  for (
    const command of [
      "{ cd sub; } && deno test -P extensions/",
      "if true; then cd sub; fi; deno test -P extensions/",
      "command cd sub && deno test -P extensions/",
      "eval cd sub; deno test -P extensions/",
      "! cd sub; deno test -P extensions/",
      "cd sub & deno test -P extensions/",
      "true && deno test -P extensions/",
      "deno test -P extensions/ || true",
      "deno test -P extensions/ | tee log",
      "deno test -P extensions/ 2>&1",
      "deno test -P extensions/ > log",
      "deno check x\ndeno test -P extensions/",
      "DENO_DIR=x deno test -P extensions/",
      "deno test -P extensions/ &",
    ]
  ) {
    const got = testPermissions(ci(command));
    assertEquals(
      // A cd is also refused on its own, with or without a permission set.
      "error" in got &&
        /single plain deno test|changes directory/.test(got.error) &&
        got.error.endsWith(command),
      true,
      `${command}: ${JSON.stringify(got)}`,
    );
  }
  // The checks on the command itself still apply.
  for (
    const command of [
      "deno test --no-config=true -P extensions/",
      "deno test -P --no-config extensions/",
      "deno test --config ci.json -P extensions/",
      "deno test -R extensions/ &>/dev/null -P",
    ]
  ) assertEquals("error" in testPermissions(ci(command)), true, command);
});

Deno.test("testPermissions: reads quotes, escapes and redirections as the shell does", () => {
  for (
    const [command, flags] of [
      // A quoted value is one word: its spaces, separators and #s are
      // literal, and an option's value is never a permission.
      ['deno test -R --filter "x" extensions/', ["-R"]],
      ['deno test --filter "a -A b" extensions/', []],
      ["deno test --filter 'a -A b' --reporter -A extensions/", []],
      ["deno test --filter -A -qL -A extensions/", []],
      // A config option's value is a file, never a permission (#147).
      ["deno test -c -A extensions/", []],
      ["deno test --config -A extensions/", []],
      ['deno test -R --filter "a && b; c | d # e" x/ # -A', ["-R"]],
      ["deno test -R=a#b x/", ["-R=a#b"]],
      // Quoted and escaped permission values, passed as the shell would.
      [
        `deno test --allow-read="a b" -W='c d' -E="\\$HOME" -N=a.example`,
        ["--allow-read=a b", "-W=c d", "-E=$HOME", "-N=a.example"],
      ],
      ["deno test \\-A x/", ["-A"]],
      ["deno test -R'W' x/", ["-RW"]],
      // Quotes and separators in other commands.
      [
        `echo "it's && deno test -A" && grep -E 'a|b' x; deno test -E extensions/`,
        ["-E"],
      ],
      [`printf '%s' "deno test -A" > notes; deno test -S x/`, ["-S"]],
      // A cd after deno test doesn't change where it ran.
      ["deno test -R x/ && cd docs && ls", ["-R"]],
      // A comment line, continuations and quotes over several lines.
      [
        `# "deno test -A"\ndeno test -R \\\n  --filter 'x y' \\\n  extensions/ # -A\n`,
        ["-R"],
      ],
      // Redirections and their targets are not arguments.
      ["deno test -R x/ 2>&1 > out.log < /dev/null | tee x", ["-R"]],
      ["deno test -R x/ >-A >>log 2>-W", ["-R"]],
    ] as const
  ) assertEquals(flagsOf(testsIs(command)), [...flags], command);
});

Deno.test("testPermissions: a tests command it can't read as the shell would is an error, not a guess (#147)", () => {
  for (
    const [command, why] of [
      ["deno test $(cat perms) extensions/", "substitutes"],
      ['deno test --allow-read="$HOME" x/', "substitutes"],
      ["deno test -R `cat perms` x/", "substitutes"],
      ["echo $PERMS; deno test -R x/", "substitutes"],
      ['deno test -R --filter "x', "unmatched quote"],
      ["deno test -R --filter 'x", "unmatched quote"],
      ["(cd x && deno test -A)", "subshell"],
      ["deno test -R <<EOF", "here-document"],
      [
        "deno test --allow-read={a,b} x/",
        "expand into flags (--allow-read={a,b})",
      ],
      ["deno test -R=~/x x/", "expand into flags"],
      ["deno test * x/", "expand into flags (*)"],
      ["deno test -R extensions/a/ && deno test -A extensions/b/", "once"],
      ["deno test -qR extensions/", "(-qR)"],
      ["deno test --config ci.json -P extensions/", "config file"],
      ["deno test -c=ci.json -RP extensions/", "config file"],
      ["deno test --no-config -P extensions/", "config option"],
      ["deno test -P --no-config extensions/", "config option"],
      ["deno test --no-config=true -P extensions/", "config option"],
      ["cd sub && deno test -P extensions/", "changes directory"],
      ["cd sub; deno test --allow-read=. extensions/", "changes directory"],
      ["deno test -R extensions/ &>/dev/null -W; true", "&>"],
    ]
  ) {
    const got = testPermissions(testsIs(command));
    assertEquals(
      "error" in got && got.error.includes(why) &&
        got.error.endsWith(command),
      true,
      `${command}: ${JSON.stringify(got)}`,
    );
  }
});

// #147: sh keeps a no-break space or a byte-order mark as part of a word, so
// only space, tab and newline are trimmed from the command.
Deno.test("testPermissions: a no-break space or byte-order mark stays in its word, as sh keeps it", () => {
  // CI passes -E=HOME\u00a0, which leaves env HOME at prompt.
  assertEquals(flagsOf(testsIs("deno test -P=ci -E=HOME\u00a0")), [
    "-P=ci",
    "-E=HOME\u00a0",
  ]);
  // deno reads -P\u00a0 as a permission set named by the no-break space,
  // finds none and stops; readiness grants no permission set.
  assertEquals(flagsOf(testsIs("deno test -P\u00a0")), []);
  assertEquals(flagsOf(testsIs("deno test -R extensions/ -W\u00a0")), ["-R"]);
  // \ufeffdeno is another command, so no deno test is read.
  const bom = testPermissions(testsIs("\ufeffdeno test -A extensions/"));
  assertEquals("flags" in bom && bom.flags, []);
  assertStringIncludes(
    "note" in bom ? bom.note ?? "" : "",
    "runs no deno test",
  );
  // A step's run is read the same way.
  assertEquals(
    flagsOf(
      `jobs:\n  t:\n    steps:\n      - run: ${
        JSON.stringify("deno test -R extensions/models/ -E=HOME\u00a0")
      }\n`,
    ),
    ["-R", "-E=HOME\u00a0"],
  );
  // Space, tab and newline around it are still trimmed.
  assertEquals(flagsOf(testsIs(" \tdeno test -R x/ \n")), ["-R"]);
});

// #147: a config option CI's deno test gives is passed on, so readiness's
// deno reads the config CI's does.
Deno.test("testPermissions: --no-config and --config are passed on as written", () => {
  const configOf = (command: string) => {
    const got = testPermissions(testsIs(command));
    if ("error" in got) throw new Error(got.error);
    return { flags: got.flags, config: got.config };
  };
  assertEquals(configOf("deno test -R extensions/"), {
    flags: ["-R"],
    config: [],
  });
  assertEquals(configOf("deno test --no-config extensions/"), {
    flags: [],
    config: ["--no-config"],
  });
  assertEquals(configOf("deno test --config ci.json -R x/").config, [
    "--config",
    "ci.json",
  ]);
  assertEquals(configOf("deno test --config=ci.json x/").config, [
    "--config=ci.json",
  ]);
  assertEquals(configOf("deno test -c ci.json x/").config, ["-c", "ci.json"]);
  assertEquals(configOf("deno test -c=ci.json x/").config, ["-c=ci.json"]);
  // Not a value deno takes as a config: --filter's value.
  assertEquals(configOf("deno test --filter --no-config x/").config, []);
  // A config option grouped with others, or a path the shell could expand,
  // is refused rather than guessed at.
  for (
    const [command, why] of [
      [
        "deno test -qc ci.json x/",
        "groups the config option with others (-qc)",
      ],
      ["deno test --config $CFG x/", "expands words"],
      ["deno test --config ci$N.json x/", "expands words"],
      ["deno test --config ~/ci.json x/", "config path the shell could expand"],
      ["deno test -c ci*.json x/", "config path the shell could expand"],
      ["deno test -c", "names no config file"],
      ["deno test -c -- x/", "names no config file"],
      ["deno test -cci.json x/", "joins the config file to -c (-cci.json)"],
    ]
  ) {
    const got = testPermissions(testsIs(command));
    assertStringIncludes("error" in got ? got.error : "", why, command);
  }
});

Deno.test("realTests runs the app's tests with the permissions its ci.yml gives them", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/extensions/models`, { recursive: true });
    await Deno.mkdir(`${dir}/.github/workflows`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/extensions/models/app_test.ts`,
      `Deno.test("reads and writes a file", async () => {
  const f = await Deno.makeTempFile();
  await Deno.writeTextFile(f, "x");
  if (await Deno.readTextFile(f) !== "x") throw new Error("not read back");
  await Deno.remove(f);
});
`,
    );
    const swamp: SwampRun = () =>
      Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ denoPath: Deno.execPath() }),
        stderr: "",
      });
    // Without ci.yml the tests get no permissions, so this one fails.
    const bare = await realTests(swamp)(dir);
    assertEquals(bare.tests, [{
      name: "reads and writes a file",
      passed: false,
    }]);
    await Deno.writeTextFile(`${dir}/.github/workflows/ci.yml`, CI);
    const run = await realTests(swamp)(dir);
    assertEquals(run.tests, [{
      name: "reads and writes a file",
      passed: true,
    }]);
    // Combined short flags reach deno, and another command's do not.
    const publishTests = (tests: string) =>
      Deno.writeTextFile(
        `${dir}/.github/workflows/ci.yml`,
        `jobs:\n  publish:\n    with:\n      tests: ${tests}\n`,
      );
    await publishTests("deno test -RW extensions/models/");
    assertEquals((await realTests(swamp)(dir)).tests, [{
      name: "reads and writes a file",
      passed: true,
    }]);
    await publishTests("cp -R -W a b && deno test extensions/models/");
    assertEquals((await realTests(swamp)(dir)).tests, [{
      name: "reads and writes a file",
      passed: false,
    }]);
    // #147: with test.permissions in deno.json and no permission flag, CI's
    // --no-config or --config runs the tests as sh does; readiness too.
    await Deno.writeTextFile(
      `${dir}/deno.json`,
      JSON.stringify({ test: { permissions: { read: true } } }),
    );
    await Deno.writeTextFile(`${dir}/ci.json`, "{}");
    await Deno.writeTextFile(
      `${dir}/extensions/models/app_test.ts`,
      `Deno.test("needs nothing", () => {});\n`,
    );
    for (
      const tests of [
        "deno test --no-config extensions/models/",
        "deno test --config ci.json extensions/models/",
      ]
    ) {
      await publishTests(tests);
      const sh = await new Deno.Command("sh", {
        args: ["-c", tests.replace("deno", JSON.stringify(Deno.execPath()))],
        cwd: dir,
        stdout: "null",
        stderr: "null",
      }).output();
      assertEquals(sh.code, 0, tests);
      const run = await realTests(swamp)(dir);
      assertEquals(run.tests, [{ name: "needs nothing", passed: true }], tests);
      assertEquals(run.config, tests.split(" ").slice(2, -1), tests);
    }
    // Without them, deno stops on the config's test permissions.
    await publishTests("deno test extensions/models/");
    assertEquals((await realTests(swamp)(dir)).tests, null);
    await Deno.remove(`${dir}/deno.json`);
    await Deno.writeTextFile(
      `${dir}/extensions/models/app_test.ts`,
      `Deno.test("reads and writes a file", async () => {
  const f = await Deno.makeTempFile();
  await Deno.writeTextFile(f, "x");
  if (await Deno.readTextFile(f) !== "x") throw new Error("not read back");
  await Deno.remove(f);
});
`,
    );
    // A command it can't read is reported, and nothing runs.
    await publishTests("deno test -R a/ && deno test -A extensions/models/");
    const refused = await realTests(swamp)(dir);
    assertEquals(refused.tests, null);
    assertEquals(refused.error?.includes("more than once"), true);
    // A quoted filter is one word, as the shell passes it.
    await publishTests('deno test -RW --filter "reads and" extensions/models/');
    assertEquals((await realTests(swamp)(dir)).tests, [{
      name: "reads and writes a file",
      passed: true,
    }]);
    // No deno test command: the tests run with none, and the run says so.
    await publishTests("deno task test");
    const task = await realTests(swamp)(dir);
    assertEquals(task.tests, [{
      name: "reads and writes a file",
      passed: false,
    }]);
    assertStringIncludes(task.note ?? "", "runs no deno test");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

const swampWithThisDeno: SwampRun = () =>
  Promise.resolve({
    code: 0,
    stdout: JSON.stringify({ denoPath: Deno.execPath() }),
    stderr: "",
  });

// #147: readiness says which flags it ran the tests with.
Deno.test("realTests reports the permission flags it ran the tests with", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/extensions/models`, { recursive: true });
    await Deno.mkdir(`${dir}/.github/workflows`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/extensions/models/app_test.ts`,
      'Deno.test("passes", () => {});\n',
    );
    await Deno.writeTextFile(
      `${dir}/.github/workflows/ci.yml`,
      "jobs:\n  publish:\n    with:\n      tests: deno test -R --allow-run=git extensions/models/\n",
    );
    const run = await realTests(swampWithThisDeno)(dir);
    assertEquals(run.tests, [{ name: "passes", passed: true }]);
    assertEquals(run.flags, ["-R", "--allow-run=git"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// #147: --allow-run lets the tests start processes. A timeout stops them
// too, not only deno, and says it timed out.
Deno.test("realTests stops a test's child processes when it times out", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/extensions/models`, { recursive: true });
    await Deno.mkdir(`${dir}/.github/workflows`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/extensions/models/app_test.ts`,
      `Deno.test("hangs", async () => {
  const child = new Deno.Command("sleep", { args: ["60"] }).spawn();
  await Deno.writeTextFile("child.pid", String(child.pid));
  await child.status;
});
`,
    );
    await Deno.writeTextFile(
      `${dir}/.github/workflows/ci.yml`,
      "jobs:\n  publish:\n    with:\n      tests: deno test -A extensions/models/\n",
    );
    const started = Date.now();
    const run = await realTests(swampWithThisDeno, { timeoutMs: 3_000 })(dir);
    assertEquals(run.tests, null);
    assertStringIncludes(run.error ?? "", "3 s");
    assertEquals(Date.now() - started < 20_000, true, "it gave up");
    const pid = Number(await Deno.readTextFile(`${dir}/child.pid`));
    let alive = true;
    for (let i = 0; i < 20 && alive; i++) {
      try {
        Deno.kill(pid, "SIGCONT");
        await new Promise((r) => setTimeout(r, 100));
      } catch {
        alive = false;
      }
    }
    assertEquals(alive, false, "the test's child was stopped");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// Review rev-pf-95b35d9 F1: deno itself exits on SIGTERM, and a child that
// ignores SIGTERM must still be stopped, by the SIGKILL that follows, before
// realTests returns.
Deno.test("realTests kills a test's child that ignores SIGTERM when it times out", async () => {
  const dir = await Deno.makeTempDir();
  let pid = 0;
  try {
    await Deno.mkdir(`${dir}/extensions/models`, { recursive: true });
    await Deno.mkdir(`${dir}/.github/workflows`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/extensions/models/app_test.ts`,
      `Deno.test("hangs", async () => {
  const child = new Deno.Command("sh", {
    args: ["-c", 'trap "" TERM; echo $$ > child.pid; while :; do sleep 0.2; done'],
  }).spawn();
  while (true) {
    try {
      if (Deno.readTextFileSync("child.pid").trim()) break;
    } catch { /* not yet */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  await child.status;
});
`,
    );
    await Deno.writeTextFile(
      `${dir}/.github/workflows/ci.yml`,
      "jobs:\n  publish:\n    with:\n      tests: deno test -A extensions/models/\n",
    );
    const run = await realTests(swampWithThisDeno, { timeoutMs: 3_000 })(dir);
    assertEquals(run.tests, null);
    pid = Number((await Deno.readTextFile(`${dir}/child.pid`)).trim());
    // Gone when realTests returns, give or take the kernel reaping it.
    let alive = true;
    for (let i = 0; i < 5 && alive; i++) {
      try {
        Deno.kill(pid, "SIGCONT");
        await new Promise((r) => setTimeout(r, 100));
      } catch {
        alive = false;
      }
    }
    assertEquals(alive, false, "the child that ignores SIGTERM was killed");
  } finally {
    if (pid) {
      try {
        Deno.kill(pid, "SIGKILL");
      } catch { /* gone */ }
    }
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("realTests uses the required local contract for a non-GitHub app", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/extensions/models`, { recursive: true });
    await Deno.writeTextFile(
      `${dir}/extensions/models/app_test.ts`,
      `Deno.test("reads cwd", () => { Array.from(Deno.readDirSync(".")); });\n`,
    );
    const swamp: SwampRun = () =>
      Promise.resolve({
        code: 0,
        stdout: JSON.stringify({ denoPath: Deno.execPath() }),
        stderr: "",
      });
    const run = realTests(swamp, { github: false });
    assertEquals((await run(dir)).tests, null);
    await Deno.writeTextFile(`${dir}/manifest.yaml`, "additionalFiles: []\n");
    await Deno.writeTextFile(
      `${dir}/factory-test.json`,
      '{"testPermissions":["--allow-read"]}',
    );
    assertStringIncludes((await run(dir)).error ?? "", "additionalFiles");
    await Deno.writeTextFile(
      `${dir}/manifest.yaml`,
      "additionalFiles:\n  - factory-test.json\n",
    );
    for (
      const invalid of [
        "not json",
        "{}",
        '{"testPermissions":["-A"],"acceptedWarnings":["deno-command"]}',
        '{"testPermissions":["--config=x"]}',
        '{"testPermissions":["-P"]}',
        '{"testPermissions":["--permission-set=tests"]}',
        '{"testPermissions":["--ignore=tests"]}',
      ]
    ) {
      await Deno.writeTextFile(`${dir}/factory-test.json`, invalid);
      assertEquals((await run(dir)).tests, null);
    }
    await Deno.writeTextFile(
      `${dir}/factory-test.json`,
      JSON.stringify({
        testPermissions: [],
      }),
    );
    assertEquals((await run(dir)).tests, [{
      name: "reads cwd",
      passed: false,
    }]);
    await Deno.writeTextFile(
      `${dir}/factory-test.json`,
      JSON.stringify({
        testPermissions: ["--allow-read"],
      }),
    );
    assertEquals((await run(dir)).tests, [{ name: "reads cwd", passed: true }]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// Prints the permissions deno gave it, for comparing two runs.
const PROBE = `Deno.test("probe -A x", () => {
  const q = (d: Deno.PermissionDescriptor) => Deno.permissions.querySync(d).state;
  console.log("PERMISSIONS " + JSON.stringify([
    q({ name: "read" }), q({ name: "read", path: "a b" }),
    q({ name: "write" }), q({ name: "write", path: ". x" }),
    q({ name: "env" }), q({ name: "env", variable: "HOME" }),
    q({ name: "env", variable: "PATH" }), q({ name: "net" }),
    q({ name: "net", host: "localhost" }), q({ name: "run" }),
    q({ name: "sys" }), q({ name: "ffi" }), q({ name: "import" }),
  ]));
});
`;

Deno.test("testPermissions: deno given its flags gets the permissions the shell gives the command", async () => {
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/bin`);
    await Deno.symlink(Deno.execPath(), `${dir}/bin/deno`);
    await Deno.writeTextFile(`${dir}/probe_test.ts`, PROBE);
    const permissions = async (cmd: string, args: string[]) => {
      const out = await new Deno.Command(cmd, {
        args,
        cwd: dir,
        env: { PATH: `${dir}/bin:${Deno.env.get("PATH")}`, NO_COLOR: "1" },
        stdin: "null",
        stdout: "piped",
        stderr: "piped",
      }).output();
      const text = new TextDecoder().decode(out.stdout);
      return text.match(/^PERMISSIONS (.*)$/m)?.[1] ??
        `no permissions printed: ${text}${
          new TextDecoder().decode(out.stderr)
        }`;
    };
    for (
      const [command, flags] of [
        [
          `echo "x && deno test -A" > /dev/null; NO_COLOR=1 deno test -R --filter "probe -A" --allow-write='. x' probe_test.ts # -A`,
          ["-R", "--allow-write=. x"],
        ],
        [
          `printf '%s\\n' 'a;b|c#' | grep -c b > /dev/null && deno test -RE=HOME --deny-env=PATH probe_test.ts 2>&1 | cat`,
          ["-RE=HOME", "--deny-env=PATH"],
        ],
        [
          `deno test \\\n  -N=localhost \\\n  --allow-read="a b" \\\n  probe_test.ts # --allow-all`,
          ["-N=localhost", "--allow-read=a b"],
        ],
        ["deno test --seed 7 \\-S probe_test.ts", ["-S"]],
        // A carriage return is part of a word to sh, not a space.
        ["deno test --junit-path=j\r-A probe_test.ts", []],
      ] as Array<[string, string[]]>
    ) {
      assertEquals(flagsOf(testsIs(command)), flags, command);
      // CI runs the tests command with sh (puddle-tooling's publish.sh).
      const shell = await permissions("sh", ["-c", command]);
      assertEquals(shell.startsWith("["), true, shell);
      assertEquals(
        await permissions(Deno.execPath(), ["test", ...flags, "probe_test.ts"]),
        shell,
        command,
      );
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});
