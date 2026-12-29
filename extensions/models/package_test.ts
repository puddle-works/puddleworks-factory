/**
 * The published package ships the README but not the rest of the repo, so
 * what the README points at must be shipped too, or be an absolute URL.
 */
import {
  parseOutcomeSpec,
  withoutPeople,
} from "../contracts/outcome_spec_v1.ts";
import {
  assertEquals,
  assertObjectMatch,
  assertStringIncludes,
} from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.12";
import { model as draftModel } from "./draft.ts";
import { model as webModel } from "./web.ts";
import { model as gateModel } from "./gate.ts";
import { loadAppSpec } from "../lib/spec_source.ts";
import { ROUND_LIMIT } from "../lib/rounds.ts";
import { NO_GLOBAL_GIT } from "../lib/target_testing.ts";

const ROOT = new URL("../../", import.meta.url);

// An instance only moves to a new behavior version through an upgrade entry,
// and swamp warns at publish about a behavior that has none. The entry may add
// a setting, but keeps every one the instance had.
Deno.test("package: each behavior is at the manifest's version, with an upgrade to it", async () => {
  const { version } = parse(
    await Deno.readTextFile(new URL("manifest.yaml", ROOT)),
  ) as { version: string };
  for (const model of [draftModel, webModel, gateModel]) {
    assertEquals(model.version, version, model.type);
    assertEquals(model.upgrades.at(-1)?.toVersion, version, model.type);
    const old = { draft: "kept" };
    assertObjectMatch(model.upgrades.at(-1)!.upgradeAttributes(old), old);
  }
});

async function exists(url: URL): Promise<boolean> {
  try {
    await Deno.stat(url);
    return true;
  } catch {
    return false;
  }
}

Deno.test("package: the README links and example inputs reach only shipped files or URLs", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const manifest = parse(
    await Deno.readTextFile(new URL("manifest.yaml", ROOT)),
  ) as { additionalFiles?: string[] };
  const shipped = new Set(manifest.additionalFiles ?? []);
  const targets = [
    ...[...readme.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]),
    ...[...readme.matchAll(/--input \w+=([^\s`]+)/g)].map((m) => m[1]),
  ];
  // Only a path to a file in this repo can be left behind by the package; a
  // value like true, or a path in the app's own checkout, is not one.
  const unshipped = [];
  for (const t of targets) {
    const path = t.split("#")[0];
    if (!path || /^[a-z]+:/.test(path) || shipped.has(path)) continue;
    if (await exists(new URL(path, ROOT))) unshipped.push(t);
  }
  assertEquals(unshipped, []);
});

Deno.test("package: the shipped workflows point at docs by URL, since docs/ is not shipped", async () => {
  const manifest = parse(
    await Deno.readTextFile(new URL("manifest.yaml", ROOT)),
  ) as { workflows?: string[] };
  const bare: string[] = [];
  for (const file of manifest.workflows ?? []) {
    const text = await Deno.readTextFile(new URL(`workflows/${file}`, ROOT));
    for (const m of text.matchAll(/(\S*)docs\/[\w./-]+/g)) {
      if (!m[1].startsWith("https://")) bare.push(`${file}: ${m[0]}`);
    }
  }
  assertEquals(bare, []);
});

Deno.test("package: shipped docs don't lean on Puddleworks' other tools", async () => {
  for (const file of ["README.md", "extensions/models/web.ts"]) {
    const text = await Deno.readTextFile(new URL(file, ROOT));
    assertEquals(/Capture/.test(text), false, `${file} mentions Capture`);
  }
});

Deno.test("package: the skill and README don't mention Orca, which Factory no longer uses", async () => {
  for (
    const file of [
      ".claude/skills/factory-build/SKILL.md",
      "README.md",
      "extensions/models/draft.ts",
      "extensions/models/web.ts",
      "manifest.yaml",
    ]
  ) {
    const text = await Deno.readTextFile(new URL(file, ROOT));
    assertEquals(/orca/i.test(text), false, `${file} mentions Orca`);
  }
});

Deno.test("package: a factory-build.json that still sets worktrees keeps working, the key ignored", async () => {
  for (
    const file of [
      '{"worktrees":"orca","org":"acme","template":"acme/app-template","collective":"@acme"}',
      '{"worktrees":"git","org":"acme","template":"acme/app-template","collective":"@acme"}',
      '{"worktrees":"banana","org":"acme","template":"acme/app-template","collective":"@acme"}',
      '{"worktrees":5,"org":"acme","template":"acme/app-template","collective":"@acme"}',
    ]
  ) {
    const got = await readSettings(file);
    assertEquals(got.code, 0, got.stderr);
    assertEquals(
      got.stdout,
      "acme|acme/app-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@acme",
    );
  }
});

const SKILL = new URL(".claude/skills/factory-build/SKILL.md", ROOT);
/** The public page with Capture's steps for a factory build. */
const CAPTURE_STEPS =
  "https://raw.githubusercontent.com/puddle-works/agent-exchange/main/docs/capture-steps.md";
const SETTINGS_KEYS = [
  "org",
  "template",
  "secrets",
  "collective",
  "engine",
  "reviewers",
];

/** The skill without its Settings section, the one place defaults may be written. */
async function skillOutsideSettings(): Promise<string> {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf("\n## Settings");
  const end = skill.indexOf("\n## ", at + 1);
  return at < 0 ? skill : skill.slice(0, at) + skill.slice(end);
}

Deno.test("package: the skill has no Puddleworks setup outside its Settings section", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const rest = await skillOutsideSettings();
  assertEquals(skill.includes("\n## Settings"), true, "no Settings section");
  // The one exception: the public page Capture's steps are on, wherever the
  // apps are built.
  const rest2 = rest.replaceAll(CAPTURE_STEPS, "");
  assertEquals(/puddle-works/.test(rest2), false, "a literal org or template");
  assertEquals(/Puddleworks' own/.test(skill), false, "the own-procedure line");
  assertEquals(rest.includes('--author="Claude Code'), false, "fixed author");
  assertEquals(/Co-Authored-By: Claude/.test(rest), false, "fixed trailer");
  assertEquals(skill.includes("sed -i ''"), false, "BSD-only sed -i ''");
});

Deno.test("package: the skill's Settings name each key with its default, and cover no secrets", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const settings = skill.slice(skill.indexOf("\n## Settings"));
  for (const key of SETTINGS_KEYS) {
    assertEquals(settings.includes(`"${key}"`), true, key);
  }
  for (const d of ["SWAMP_API_KEY", "SWAMP_SIGNIN_TOKEN"]) {
    assertEquals(settings.includes(d), true, `default ${d}`);
  }
  // No default is Puddleworks' organisation, template or collective (USERKEY).
  const block = await settingsBlock();
  for (const mine of ["puddle-works", "@puddleworks"]) {
    assertEquals(block.includes(mine), false, mine);
  }
  assertEquals(skill.includes("factory-build.json"), true);
  assertEquals(skill.includes("git worktree add"), true, "plain worktree");
  assertEquals(
    /\[ -n "\$SECRETS" \]/.test(skill),
    true,
    "secret grant is not guarded",
  );
});

/** The skill's block that reads its settings, as the builder runs it. */
async function settingsBlock(): Promise<string> {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf("```bash\nO='{}'");
  return skill.slice(at + "```bash\n".length, skill.indexOf("\n```", at));
}

async function readSettings(
  file: string | null,
  args = "{}",
  shell = ["bash"],
  print = "$ORG|$TEMPLATE|$SECRETS|$COLLECTIVE",
) {
  const dir = await Deno.makeTempDir({ prefix: "factory-settings-" });
  try {
    if (file !== null) {
      await Deno.writeTextFile(`${dir}/factory-build.json`, file);
    }
    const block = (await settingsBlock()).replace("O='{}'", `O='${args}'`);
    const script = `${block}
echo "${print}"`;
    const out = await new Deno.Command(shell[0], {
      args: [...shell.slice(1), "-c", script],
      cwd: dir,
      stdout: "piped",
      stderr: "piped",
    }).output();
    return {
      code: out.code,
      stdout: new TextDecoder().decode(out.stdout).trim(),
      stderr: new TextDecoder().decode(out.stderr),
    };
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

Deno.test("package: the skill's settings block uses a good factory-build.json and stops on a bad one", async () => {
  const none = await readSettings(
    '{"org":"acme","template":"acme/app-template","collective":"@acme"}',
  );
  assertEquals(none.code, 0, none.stderr);
  assertEquals(
    none.stdout,
    "acme|acme/app-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@acme",
  );
  const set = await readSettings(
    '{"org":"acme","template":"acme/app-template","secrets":["ONE"],"collective":"@acme"}',
  );
  assertEquals(set.code, 0, set.stderr);
  assertEquals(
    set.stdout,
    "acme|acme/app-template|ONE|@acme",
  );
  const noSecrets = await readSettings(
    '{"secrets":[],"org":"acme","template":"acme/app-template","collective":"@acme"}',
  );
  assertEquals(noSecrets.code, 0, noSecrets.stderr);
  assertEquals(
    noSecrets.stdout,
    "acme|acme/app-template||@acme",
  );
  for (
    const bad of ["{not json", '{"secrets":"ONE"}', "[1]", '"x"', "null", ""]
  ) {
    const got = await readSettings(bad);
    assertEquals(got.code === 0, false, `${bad}: ${got.stdout}`);
    assertEquals(got.stdout, "", bad);
    assertEquals(got.stderr.includes("factory-build.json"), true, bad);
  }
});

Deno.test("package: the settings block keeps the arguments of /factory-build over the file, and every call", async () => {
  const file =
    '{"org":"filed","template":"filed/app-template","collective":"@filed"}';
  const got = await readSettings(file, '{"org":"acme"}');
  assertEquals(got.code, 0, got.stderr);
  assertEquals(
    got.stdout,
    "acme|filed/app-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@filed",
  );
  const skill = await Deno.readTextFile(SKILL);
  assertEquals(skill.includes("O='{}'"), true, "the arguments line");
});

Deno.test("package: the approved Amp repository comes from this run, not settings", async () => {
  // A repository in the settings file is ignored: only this run approves one.
  const file =
    '{"org":"acme","template":"acme/app-template","collective":"@acme",' +
    '"repository":"https://ampcode.com/@acme/other"}';
  const args = '{"repository":"https://ampcode.com/@acme/approved"}';
  const approved = await readSettings(file, args, ["bash"], "$APPROVED_REPO");
  assertEquals(approved.code, 0, approved.stderr);
  assertEquals(approved.stdout, "https://ampcode.com/@acme/approved");
  const absent = await readSettings(file, "{}", ["bash"], "$APPROVED_REPO");
  assertEquals(absent.code, 0, absent.stderr);
  assertEquals(absent.stdout, "");
});

Deno.test("package: the settings block refuses a setting it can't use, and a file with two objects", async () => {
  for (
    const bad of [
      '{"org":null}',
      '{"org":""}',
      '{"template":5}',
      '{"engine":["steps"]}',
      '{"org":"a"}\n{"org":"b"}',
      // Text, but not a value the skill can use (issue #97).
      '{"collective":"acme"}',
      '{"collective":"@Acme"}',
      '{"engine":"banana"}',
      '{"org":"acme/apps"}',
      '{"template":"puddle-template"}',
      '{"secrets":["ONE TWO"]}',
      '{"secrets":[1]}',
    ]
  ) {
    const got = await readSettings(bad);
    assertEquals(got.code === 0, false, `${bad}: ${got.stdout}`);
    assertEquals(got.stdout, "", bad);
    assertEquals(got.stderr.includes("factory-build.json"), true, bad);
  }
  const bad = await readSettings("{}", '{"org":null}');
  assertEquals(bad.code === 0, false, bad.stdout);
  const good = await readSettings(
    '{"org":"Acme-2","template":"acme/app.template","collective":"@acme-2","engine":"stagecraft","secrets":["A_1"]}',
  );
  assertEquals(good.code, 0, good.stderr);
  assertEquals(good.stdout, "Acme-2|acme/app.template|A_1|@acme-2");
});

// USERKEY: org, template and collective have no default, in the file as
// without it, so no build is made in Puddleworks' organisation, from its
// template or under its collective unless its user says so.
Deno.test("package: a factory-build.json without org, template or collective stops, naming what to add", async () => {
  for (
    const [file, missing] of [
      ["{}", "collective"],
      ['{"org":"acme","template":"acme/app-template"}', "collective"],
      ['{"secrets":[]}', "collective"],
      ['{"collective":"@acme","template":"acme/app-template"}', "org"],
      ['{"collective":"@acme","org":"acme"}', "template"],
    ]
  ) {
    const got = await readSettings(file);
    assertEquals(got.code === 0, false, `${file}: ${got.stdout}`);
    assertEquals(got.stdout, "", file);
    assertStringIncludes(got.stderr, `factory-build.json has no ${missing}:`);
    assertStringIncludes(got.stderr, "There is no default");
    assertEquals(got.stderr.includes("puddle"), false, file);
  }
  const once = await readSettings(
    '{"org":"acme","template":"acme/app-template"}',
    '{"collective":"@acme"}',
  );
  assertEquals(once.code, 0, once.stderr);
  assertEquals(
    once.stdout,
    "acme|acme/app-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@acme",
  );
});

// puddleworks-factory#187: with no factory-build.json, a first build asks for
// the organisation and collective rather than taking Puddleworks'.
for (
  const shell of [["bash"], ...(await hasShell("zsh") ? [["zsh", "-f"]] : [])]
) {
  Deno.test(
    `package: with no factory-build.json, the settings block stops for the org and collective in ${
      shell[0]
    }`,
    async () => {
      for (const args of ["{}", '{"org":"acme"}', '{"collective":"@acme"}']) {
        const got = await readSettings(null, args, shell);
        assertEquals(got.code === 0, false, `${args}: ${got.stdout}`);
        assertEquals(got.stdout, "", args);
        assertStringIncludes(got.stderr, "no factory-build.json");
        assertStringIncludes(got.stderr, "organisation");
        assertStringIncludes(got.stderr, "collective");
        assertEquals(got.stderr.includes("using the defaults"), false, args);
      }
      const given = await readSettings(
        null,
        '{"org":"acme","template":"acme/app-template","collective":"@acme"}',
        shell,
      );
      assertEquals(given.code, 0, given.stderr);
      assertEquals(
        given.stdout,
        "acme|acme/app-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@acme",
      );
      const amp = await readSettings(
        null,
        '{"repository":"https://ampcode.com/@acme/app","collective":"@acme"}',
        shell,
        "$COLLECTIVE",
      );
      assertEquals(amp.code, 0, amp.stderr);
      assertEquals(amp.stdout, "@acme");
      for (
        const args of [
          '{"repository":"https://ampcode.com/@acme/app"}',
          '{"repository":"https://example.com/@acme/app","collective":"@acme"}',
        ]
      ) {
        const refused = await readSettings(null, args, shell);
        assertEquals(refused.code === 0, false, args);
        assertStringIncludes(refused.stderr, "approved Amp repository");
      }
    },
  );
}

// USERKEY: a model made before 2026.12.24.1 may hold typeScope @puddleworks,
// the old default, whatever factory-build.json now says.
Deno.test("package: step 1 stops when the model's typeScope isn't the collective", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf("```bash\nT=$(swamp model get puddleworks-factory");
  assertEquals(at > 0, true, "step 1 compares the model's typeScope");
  const check = skill.slice(
    at + "```bash\n".length,
    skill.indexOf("\n```", at),
  );
  const dir = await Deno.makeTempDir({ prefix: "factory-scope-" });
  try {
    await Deno.mkdir(`${dir}/bin`);
    for (
      const [saved, ok] of [
        ['{"typeScope":"@puddleworks"}', false],
        ["{}", false],
        ['{"typeScope":"@acme"}', true],
      ] as const
    ) {
      await Deno.writeTextFile(
        `${dir}/bin/swamp`,
        `#!/bin/sh\necho '{"globalArguments":${saved}}'\n`,
        { mode: 0o755 },
      );
      const out = await new Deno.Command("bash", {
        args: ["-c", `COLLECTIVE=@acme\n${check}\necho ok`],
        cwd: dir,
        env: { PATH: `${dir}/bin:${Deno.env.get("PATH")}` },
        stdout: "piped",
        stderr: "piped",
      }).output();
      const stdout = new TextDecoder().decode(out.stdout).trim();
      const stderr = new TextDecoder().decode(out.stderr);
      assertEquals(out.code === 0, ok, `${saved}: ${stderr}`);
      assertEquals(stdout, ok ? "ok" : "", saved);
      if (!ok) {
        assertStringIncludes(stderr, "swamp model edit puddleworks-factory");
        assertStringIncludes(stderr, "@acme");
      }
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

/** Step 1's check of what a first build needs, as the builder runs it. */
async function firstBuildCheck(): Promise<string> {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf('```bash\nM=""');
  assertEquals(at > 0, true, "step 1 has the check");
  return skill.slice(at + "```bash\n".length, skill.indexOf("\n```", at));
}

/**
 * Runs step 1's check after the settings block, with `swamp` and `hc` stubs:
 * the desk lists `extensions`, and `hc templates` prints `templates` (no hc
 * at all when null). `exchange` makes a git checkout at $AGENT_EXCHANGE.
 */
async function checkFirstBuild(
  shell: string[],
  opts: {
    reviewers: string;
    extensions: string[];
    templates: string | null;
    exchange: boolean;
  },
) {
  const dir = await Deno.makeTempDir({ prefix: "factory-first-" });
  try {
    await Deno.mkdir(`${dir}/bin`);
    await Deno.mkdir(`${dir}/desk`);
    await Deno.writeTextFile(
      `${dir}/factory-build.json`,
      JSON.stringify({
        org: "acme",
        template: "acme/app-template",
        collective: "@acme",
        reviewers: opts.reviewers,
      }),
    );
    const list = JSON.stringify({
      extensions: opts.extensions.map((name) => ({ name })),
    });
    await Deno.writeTextFile(
      `${dir}/bin/swamp`,
      `#!/bin/sh\n[ "$1 $2 $3 $4" = "extension list --repo-dir ${dir}/desk" ] || exit 1\necho '${list}'\n`,
    );
    if (opts.templates !== null) {
      await Deno.writeTextFile(
        `${dir}/bin/hc`,
        `#!/bin/sh\n[ "$1" = templates ] && printf '%s\\n' "${opts.templates}"\n`,
      );
    }
    for await (const f of Deno.readDir(`${dir}/bin`)) {
      await Deno.chmod(`${dir}/bin/${f.name}`, 0o755);
    }
    const exchange = `${dir}/exchange`;
    if (opts.exchange) {
      await Deno.mkdir(exchange);
      await new Deno.Command("git", {
        args: ["init", "-q", exchange],
        clearEnv: true,
        env: GIT_ENV,
      }).output();
    }
    const check = (await firstBuildCheck()).replaceAll("DESK", `${dir}/desk`);
    const out = await new Deno.Command(shell[0], {
      args: [...shell.slice(1), "-c", `${await settingsBlock()}\n${check}`],
      cwd: dir,
      clearEnv: true,
      env: {
        ...GIT_ENV,
        PATH: `${dir}/bin:/usr/bin:/bin`,
        HOME: dir,
        AGENT_EXCHANGE: exchange,
      },
      stdout: "piped",
      stderr: "piped",
    }).output();
    return { code: out.code, stderr: new TextDecoder().decode(out.stderr) };
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

for (
  const shell of [["bash"], ...(await hasShell("zsh") ? [["zsh", "-f"]] : [])]
) {
  Deno.test(
    `package: step 1 stops on what a first build is missing, and names each, in ${
      shell[0]
    }`,
    async () => {
      const ready: Parameters<typeof checkFirstBuild>[1] = {
        reviewers: "herdr",
        extensions: ["@puddleworks/recipes"],
        templates: "claude-reviewer\nclaude-worker",
        exchange: true,
      };
      const ok = await checkFirstBuild(shell, ready);
      assertEquals(ok.code, 0, ok.stderr);
      // A subagent reviewer needs none of Herdr.
      const subagent = await checkFirstBuild(shell, {
        ...ready,
        reviewers: "subagent",
        templates: null,
        exchange: false,
      });
      assertEquals(subagent.code, 0, subagent.stderr);
      const cases: Array<[Partial<typeof ready>, string]> = [
        [{ extensions: ["@webframp/github"] }, "@puddleworks/recipes"],
        [{ templates: null }, "hc"],
        [
          { templates: "claude-worker\nclaude-reviewer-old" },
          "claude-reviewer",
        ],
        [{ exchange: false }, "agent exchange"],
      ];
      for (const [change, named] of cases) {
        const got = await checkFirstBuild(shell, { ...ready, ...change });
        assertEquals(got.code === 0, false, JSON.stringify(change));
        assertStringIncludes(got.stderr, named);
      }
      // Everything missing is named at once.
      const none = await checkFirstBuild(shell, {
        reviewers: "herdr",
        extensions: [],
        templates: null,
        exchange: false,
      });
      for (const named of ["@puddleworks/recipes", "hc", "agent exchange"]) {
        assertStringIncludes(none.stderr, named);
      }
    },
  );
}

Deno.test("package: the README says what a first build needs before it starts", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const at = readme.indexOf("\n### Before your first build");
  assertEquals(at > 0, true, "no Before your first build section");
  const section = readme.slice(at, readme.indexOf("\n### ", at + 1))
    .replace(/\s+/g, " ");
  for (
    const named of [
      "factory-build.json",
      "desk",
      "@puddleworks/recipes",
      "`hc`",
      "`claude-reviewer`",
      "AGENT_EXCHANGE",
    ]
  ) {
    assertStringIncludes(section, named);
  }
});

/** What the skill's secret grant asks of gh in this shell, after its settings block. */
async function grantCalls(shell: string[], secrets: string[]) {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf('if [ -n "$SECRETS" ]; then');
  const grant = skill.slice(at, skill.indexOf("\nfi\n", at) + "\nfi".length);
  const dir = await Deno.makeTempDir({ prefix: "factory-grant-" });
  try {
    await Deno.writeTextFile(
      `${dir}/factory-build.json`,
      JSON.stringify({
        org: "acme",
        template: "acme/app-template",
        secrets,
        collective: "@acme",
      }),
    );
    await Deno.writeTextFile(
      `${dir}/gh`,
      `#!/bin/sh\n[ "$1" = api ] && [ "$2" = -X ] && echo "$# $3 $4" >>"${dir}/calls"\necho 123\n`,
    );
    await Deno.chmod(`${dir}/gh`, 0o755);
    const out = await new Deno.Command(shell[0], {
      args: [...shell.slice(1), "-c", `${await settingsBlock()}\n${grant}`],
      cwd: dir,
      env: { PATH: `${dir}:${Deno.env.get("PATH")}` },
      stdout: "piped",
      stderr: "piped",
    }).output();
    assertEquals(out.code, 0, new TextDecoder().decode(out.stderr));
    const calls = await Deno.readTextFile(`${dir}/calls`).catch(() => "");
    return calls.split("\n").filter(Boolean);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/** Whether this shell is installed. CI installs zsh; a machine may not have it. */
async function hasShell(name: string): Promise<boolean> {
  try {
    const command = new Deno.Command(name, {
      args: ["-c", "exit 0"],
      stdout: "null",
      stderr: "null",
    });
    return (await command.output()).success;
  } catch {
    return false;
  }
}

Deno.test("package: hasShell tells an installed shell from a missing one", async () => {
  assertEquals(await hasShell("no-such-shell"), false);
  assertEquals(await hasShell("bash"), true);
});

// The skill's shell blocks are tested in zsh too. Without zsh those variants
// can't run, and that fails here, by name, rather than passing quietly.
// FACTORY_SKIP_ZSH=1 skips them on purpose, and the run then lists this test
// as ignored: CI sets it only when installing zsh failed.
const ZSH_MISSING = !(await hasShell("zsh"));
Deno.test({
  name:
    "package: zsh is installed, so the skill's shell blocks are tested in it",
  ignore: ZSH_MISSING && Deno.env.get("FACTORY_SKIP_ZSH") === "1",
  fn() {
    if (ZSH_MISSING) {
      throw new Error(
        "zsh is not installed, so none of the skill's shell blocks were tested " +
          "in zsh. Install zsh, or set FACTORY_SKIP_ZSH=1 to skip those tests " +
          "on purpose.",
      );
    }
  },
});

for (
  const shell of [["bash"], ...(await hasShell("zsh") ? [["zsh", "-f"]] : [])]
) {
  Deno.test(`package: the skill grants each secret on its own in ${shell[0]}`, async () => {
    const put = (s: string) =>
      `4 PUT orgs/ORG/actions/secrets/${s}/repositories/123`;
    assertEquals(await grantCalls(shell, ["ONE", "TWO"]), [
      put("ONE"),
      put("TWO"),
    ]);
    assertEquals(await grantCalls(shell, ["ONE"]), [put("ONE")]);
    assertEquals(await grantCalls(shell, []), []);
  });
}

Deno.test("package: the skill doesn't loop over an unquoted $SECRETS, which zsh leaves whole", async () => {
  const skill = await Deno.readTextFile(SKILL);
  assertEquals(/\bin \$SECRETS\b/.test(skill), false);
});

Deno.test("package: the settings block says when it found no factory-build.json", async () => {
  const none = await readSettings(null);
  assertEquals(none.stderr.includes("no factory-build.json"), true);
  const there = await readSettings(
    '{"org":"acme","template":"acme/app-template","collective":"@acme"}',
  );
  assertEquals(there.stderr, "");
});

Deno.test("package: bad arguments with no factory-build.json blame the arguments only", async () => {
  const got = await readSettings(null, '{"engine":"banana"}');
  assertEquals(got.code === 0, false, got.stdout);
  assertStringIncludes(got.stderr, "the arguments (O=)");
  assertEquals(got.stderr.includes("factory-build.json"), false, got.stderr);
  assertEquals(got.stderr.includes("using the defaults"), false, got.stderr);
});

for (
  const shell of [["bash"], ...(await hasShell("zsh") ? [["zsh", "-f"]] : [])]
) {
  // zsh's echo turns \n in the file into a line break, which breaks its JSON.
  Deno.test(`package: the settings block reads the file as written in ${shell[0]}`, async () => {
    const got = await readSettings(
      '{"org":"acme","template":"acme/app-template","collective":"@acme","note":"one\\ntwo \\\\ three"}',
      "{}",
      shell,
    );
    assertEquals(got.code, 0, got.stderr);
    assertEquals(
      got.stdout,
      "acme|acme/app-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@acme",
    );
    const bad = await readSettings('{"engine":"banana"}', "{}", shell);
    assertEquals(bad.code === 0, false, bad.stdout);
    assertEquals(bad.stdout, "", shell[0]);
  });
}

Deno.test("package: the reviewers setting is subagent by default, or herdr, and nothing else", async () => {
  const read = (file: string | null, args = "{}") =>
    readSettings(file, args, ["bash"], "$ENGINE|$REVIEWERS");
  const none = await read(
    '{"org":"acme","template":"acme/app-template","collective":"@acme"}',
  );
  assertEquals(none.code, 0, none.stderr);
  assertEquals(none.stdout, "steps|subagent");
  for (const value of ["subagent", "herdr"]) {
    const got = await read(
      `{"reviewers":"${value}","org":"acme","template":"acme/app-template","collective":"@acme"}`,
    );
    assertEquals(got.code, 0, got.stderr);
    assertEquals(got.stdout, `steps|${value}`);
  }
  const arg = await read(
    '{"reviewers":"subagent","org":"acme","template":"acme/app-template","collective":"@acme"}',
    '{"reviewers":"herdr"}',
  );
  assertEquals(arg.stdout, "steps|herdr", "the argument wins");
  for (
    const bad of [
      '{"reviewers":"banana"}',
      '{"reviewers":"Herdr"}',
      '{"reviewers":["herdr"]}',
      '{"reviewers":null}',
    ]
  ) {
    const got = await read(bad);
    assertEquals(got.code === 0, false, `${bad}: ${got.stdout}`);
    assertEquals(got.stdout, "", bad);
    assertStringIncludes(got.stderr, "factory-build.json", bad);
    assertStringIncludes(got.stderr, "reviewers subagent or herdr", bad);
  }
  const skill = await Deno.readTextFile(SKILL);
  const settings = skill.slice(
    skill.indexOf("\n## Settings"),
    skill.indexOf("\n## Input"),
  );
  assertEquals(
    /^\| `reviewers` +\| `subagent` +\|.*`herdr`/m.test(settings),
    true,
    "a Settings row for reviewers",
  );
  assertStringIncludes(
    settings.replace(/\s+/g, " "),
    "`$ORG`, `$TEMPLATE`, `$SECRETS`, `$COLLECTIVE`, `$ENGINE`, `$REVIEWERS`, `$DELIVERY` or `$APPROVED_REPO`",
  );
});

// ADR 0036: an update is never refused. When assess can't take its extension,
// the skill asks the user rather than stop.
Deno.test("package: step 2 passes an update's extension to assess, and asks rather than stop when it can't", async () => {
  const flat = (await section("Step 2:")).replace(/\s+/g, " ");
  for (
    const want of [
      "`--input extend=EXT` when `EXT`'s scope is `$COLLECTIVE`",
      "don't stop the build: show the user assess's reason",
      "ask which extension the request changes",
    ]
  ) assertStringIncludes(flat, want);
});

/** One of the skill's sections, from its heading to the next ## heading. */
async function section(heading: string): Promise<string> {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf(`\n## ${heading}`);
  assertEquals(at >= 0, true, heading);
  const end = skill.indexOf("\n## ", at + 1);
  return skill.slice(at, end < 0 ? undefined : end);
}

for (
  const [heading, name] of [
    ["Step 6:", "NAME-plan-r$N"],
    ["Step 10:", "NAME-r$N"],
  ]
) {
  Deno.test(`package: ${heading} keeps the subagent reviewer and adds a herdr one`, async () => {
    const text = await section(heading);
    const flat = text.replace(/\s+/g, " ");
    for (
      const want of [
        // subagent, as today
        'subagent_type: "general-purpose"',
        // herdr: where, a fresh read-only reviewer, its reply, the verdict
        "`REVIEWERS` at `herdr`",
        "AGENT_EXCHANGE",
        "~/git/agent-exchange",
        "HC_TERMINAL_ID",
        `hc run --bg --name "${name}" --cwd W --label role=reviewer claude-reviewer`,
        "hc send",
        "hc wait --children any",
        '"first_message": {"sent": false',
        "hc read",
        `workspaces/factory/out/NAME/${name}-verdict.md`,
        `hc read ${name.replace("$N", "N")}`,
        `hc kill ${name.replace("$N", "N")}`,
        `hc rm ${name.replace("$N", "N")}`,
        "verdict: PASS",
        "verdict: FAIL",
        "hc kill",
        "hc rm",
      ]
    ) assertStringIncludes(flat, want, `${heading} ${want}`);
    assertEquals(/fresh/.test(flat), true, `${heading} a fresh reviewer`);
  });
}

// A second round must write a new verdict file and keep the first.
Deno.test("package: the herdr review text numbers its rounds instead of fixing round 1", async () => {
  for (const heading of ["Step 6:", "Step 10:"]) {
    const text = await section(heading);
    const herdr = text.slice(text.indexOf("With `REVIEWERS` at `herdr`"));
    assertEquals(
      /-r1\b|verdict 1\b/.test(herdr),
      false,
      `${heading} names a fixed round 1`,
    );
    assertEquals(/^N=/m.test(herdr), true, `${heading} sets N`);
    assertStringIncludes(herdr, 'verdict $N"', `${heading} commit message`);
    assertStringIncludes(herdr, '[ -e "$V" ]', `${heading} keeps a verdict`);
  }
  const step10 = await section("Step 10:");
  assertStringIncludes(step10, "N=$(jq -r .round SP/review.json)");
});

Deno.test("package: with herdr, step 10's reviewer replies with the files and the lead writes them", async () => {
  const flat = (await section("Step 10:")).replace(/\s+/g, " ");
  for (
    const want of [
      "W/RQ/acceptance.json",
      "in your reply",
      "round limit",
    ]
  ) assertStringIncludes(flat, want);
});

Deno.test("package: Driving Stagecraft sends its review prompts to the herdr reviewer too", async () => {
  const flat = (await section("Driving Stagecraft")).replace(/\s+/g, " ");
  assertStringIncludes(flat, "`REVIEWERS` at `herdr`");
  assertStringIncludes(flat, "`plan-review` and `code-review` prompts");
});

// puddleworks-factory#227: a Stagecraft plan review's reply is its findings
// JSON, so the Herdr lines must ask for a verdict line first, and the lead must
// take the verdict from that line, never choose one from the findings.
Deno.test("package: with herdr, a Stagecraft plan review's verdict comes from the reply's first line", async () => {
  const text = await section("Driving Stagecraft");
  assertStringIncludes(
    text.replace(/\s+/g, " "),
    "Start your reply with PASS or FAIL on a line of its own",
  );
  // The block that reads the first line also writes the verdict file, in the
  // same Bash call, so the lead never types the verdict (review F3).
  const parse = text.indexOf("R=$(head -n 1 SP/plan-review.txt");
  assertEquals(parse >= 0, true, "a block that reads the verdict line");
  const at = text.lastIndexOf("```bash\n", parse);
  const block = text.slice(at + "```bash\n".length, text.indexOf("\n```", at));
  assertEquals(/^R=(PASS|FAIL)/m.test(block), false, "no typed verdict");
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/SP`);
    // Without the user's or the system's git config (#241).
    const git = (cwd: string, ...args: string[]) =>
      new Deno.Command("git", { args, cwd, clearEnv: true, env: GIT_ENV })
        .output();
    let n = 0;
    const verdict = async (reply: string) => {
      const x = `${dir}/x${++n}`;
      await Deno.mkdir(x);
      await git(x, "init", "-q");
      await Deno.writeTextFile(`${dir}/SP/plan-review.txt`, reply);
      const out = await new Deno.Command("bash", {
        args: ["-c", block],
        cwd: dir,
        clearEnv: true,
        env: { ...GIT_ENV, AGENT_EXCHANGE: x },
      }).output();
      const file = `${x}/workspaces/factory/out/NAME/NAME-plan-r1-verdict.md`;
      const written = await Deno.readTextFile(file).catch(() => null);
      const log = new TextDecoder().decode(
        (await git(x, "log", "--oneline")).stdout,
      );
      return {
        code: out.code,
        stderr: new TextDecoder().decode(out.stderr),
        first: written?.split("\n")[0] ?? null,
        committed: log.trim().length > 0,
      };
    };
    const json = JSON.stringify({
      name: "plan-review",
      payload: { findings: [{ severity: "low", note: "a nit" }] },
    });
    for (
      const [reply, want] of [
        [`PASS\n${json}\n`, "verdict: PASS"],
        [`FAIL\r\n${json}\n`, "verdict: FAIL"],
        [`CONCERNS\n${json}\n`, "verdict: FAIL"],
      ]
    ) {
      const got = await verdict(reply);
      assertEquals(
        [got.code, got.first, got.committed],
        [0, want, true],
        reply,
      );
    }
    // No verdict line, or one that only looks like one: nothing is written,
    // and the lead is told not to choose one.
    for (
      const reply of [
        `${json}\n`,
        `${json}\nPASS\n`,
        `PASSED\n${json}\n`,
        ` PASS\n${json}\n`,
        `**PASS**\n${json}\n`,
      ]
    ) {
      const got = await verdict(reply);
      assertEquals([got.code === 0, got.first, got.committed], [
        false,
        null,
        false,
      ], JSON.stringify(reply));
      assertStringIncludes(got.stderr, "PASS or FAIL");
    }
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// puddleworks-factory#181: Claude runs up to eight review rounds itself, and
// the builder is asked only past them.
Deno.test("package: step 10 runs up to the round limit without asking, and asks only past it", async () => {
  const step10 = (await section("Step 10:")).replace(/\s+/g, " ");
  assertStringIncludes(
    step10,
    `**Up to ${ROUND_LIMIT} rounds, publish included.**`,
  );
  assertStringIncludes(step10, "without asking the user");
  assertStringIncludes(step10, "You decide when the work is ready");
  assertStringIncludes(step10, `Round ${ROUND_LIMIT + 1} would pass the limit`);
  assertEquals(/two rounds|third round|Round 3 /i.test(step10), false, step10);
  assertEquals(step10.includes("repo's hook"), false, "the hook is gone");
  const glance = (await Deno.readTextFile(SKILL)).split("\n")
    .find((l) => l.startsWith("| 10 "))!;
  assertStringIncludes(glance, `${ROUND_LIMIT} rounds at most`);
});

Deno.test("package: no hook asks before a review round", async () => {
  const settings = await Deno.readTextFile(
    new URL(".claude/settings.json", ROOT),
  );
  assertEquals(/adversarial reviewer/i.test(settings), false);
  JSON.parse(settings);
});

Deno.test("package: the Stagecraft definition's review limit is the round workflow's", async () => {
  const definition = parse(
    await Deno.readTextFile(
      new URL("docs/stagecraft/factory-build.yaml", ROOT),
    ),
  ) as {
    definition: { stages: Array<{ id: string; maxCycles?: number }> };
  };
  const stage = (id: string) =>
    definition.definition.stages.find((s) => s.id === id)!;
  assertEquals(stage("code-review").maxCycles, ROUND_LIMIT);
  const gates = JSON.stringify(stage("round"));
  assertStringIncludes(gates, `payload.round <= ${ROUND_LIMIT}`);
});

interface Stage {
  id: string;
  description: string;
  work: { systemPrompt: string };
  evidence: Array<
    {
      name: string;
      schema: { properties: Record<string, { description?: string }> };
    }
  >;
}

/** The definition's text, and its stages by id. */
async function stagecraft() {
  const text = await Deno.readTextFile(
    new URL("docs/stagecraft/factory-build.yaml", ROOT),
  );
  const { definition } = parse(text) as { definition: { stages: Stage[] } };
  const stage = (id: string) => definition.stages.find((s) => s.id === id)!;
  const prompt = (id: string) =>
    stage(id).work.systemPrompt.replace(/\s+/g, " ");
  return { text, stage, prompt };
}

// puddleworks-factory#246: Stagecraft refuses a definition that declares one
// artifact name in two stages ("artifact names are unique across the
// definition"). Signed out, this applies the same rule to the shipped file.
Deno.test("package: each artifact name is declared by one stage only", async () => {
  const { definition } = parse(
    await Deno.readTextFile(
      new URL("docs/stagecraft/factory-build.yaml", ROOT),
    ),
  ) as {
    definition: {
      stages: Array<{ id: string; artifacts?: Array<{ name: string }> }>;
    };
  };
  const owners = new Map<string, string[]>();
  for (const s of definition.stages) {
    for (const a of s.artifacts ?? []) {
      owners.set(a.name, [...(owners.get(a.name) ?? []), s.id]);
    }
  }
  assertEquals(owners.size > 0, true, "the definition declares artifacts");
  assertEquals(
    [...owners].filter(([, ids]) => ids.length > 1),
    [],
  );
});

// puddleworks-factory#174: a field named matchesChoice was read as "does the
// manifest say the choice", though a failed required check also makes it false.
Deno.test("package: the visibility stage's yes/no is named and explained for both things it says", async () => {
  const { text, stage, prompt } = await stagecraft();
  const flat = (await section("Driving Stagecraft")).replace(/\s+/g, " ");
  assertEquals(text.includes("matchesChoice"), false);
  assertEquals(flat.includes("matchesChoice"), false);
  const field = stage("visibility").evidence
    .find((e) => e.name === "manifest-visibility")!
    .schema.properties.readyToProceed;
  assertStringIncludes(field.description!, "every required check passes");
  assertStringIncludes(prompt("visibility"), "readyToProceed: true only when");
  for (
    const want of [
      "`readyToProceed`",
      "`false` when either fails, even when the manifest says the choice",
    ]
  ) assertStringIncludes(flat, want);
});

// puddleworks-factory#158: a recipes pack is public from the start, which the
// gate requires, so the prompt must not ask for a private one.
Deno.test("package: create-repo makes a recipes pack public and any other repo private", async () => {
  const { stage, prompt } = await stagecraft();
  for (
    const said of [prompt("create-repo"), stage("create-repo").description]
  ) {
    assertStringIncludes(
      said.replace(/\s+/g, " "),
      "public for a new recipes pack, otherwise private",
    );
  }
});

// puddleworks-factory#158: a review once read the app's main checkout, not the
// build's worktree, and so stale files.
Deno.test("package: the review is of the build's worktree, at the commit it names", async () => {
  const { prompt } = await stagecraft();
  assertStringIncludes(
    prompt("target"),
    "the absolute path of the worktree that has the branch checked out",
  );
  assertStringIncludes(
    prompt("code-review"),
    "git -C {{checkout}} rev-parse HEAD must print {{commit}}",
  );
});

Deno.test("package: as an hc lead, the skill may hand separate work to a claude-worker", async () => {
  const flat = (await Deno.readTextFile(SKILL)).replace(/\s+/g, " ");
  assertStringIncludes(flat, "hc run --bg");
  assertStringIncludes(flat, "--label role=worker claude-worker");
  assertStringIncludes(flat, "one output each");
});

Deno.test("package: the skill says its settings don't last between Bash calls", async () => {
  const skill = await Deno.readTextFile(SKILL);
  assertEquals(skill.replace(/\s+/g, " ").includes("every Bash call"), true);
});

// puddleworks-factory#180: a work item keeps the definition it started on, so
// after a Factory update one that needs a new stage or route must be reset
// onto the new definition, on the person's word.
Deno.test("package: Driving Stagecraft says how to move a work item onto a newer definition", async () => {
  const flat = (await section("Driving Stagecraft")).replace(/\s+/g, " ");
  for (
    const want of [
      "--input confirm=reset --input repin=true",
      "the user's word",
      "starts again at `intake`",
    ]
  ) assertStringIncludes(flat, want);
});

Deno.test("package: the docs follow the settings, not Puddleworks' own values", async () => {
  const rest = await skillOutsideSettings();
  assertEquals(rest.includes("@puddleworks/NAME"), false, "SKILL.md");
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const flatReadme = readme.replace(/\s+/g, " ");
  assertEquals(
    flatReadme.includes("from `puddle-works/puddle-template`"),
    false,
    "README: from the template",
  );
  assertEquals(
    flatReadme.includes("made from `puddle-works/puddle-template`"),
    false,
    "README: made from the template",
  );
});

Deno.test("package: the README documents each factory-build setting", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  assertEquals(readme.includes("factory-build.json"), true);
  for (const key of SETTINGS_KEYS) {
    assertEquals(readme.includes(`\`${key}\``), true, key);
  }
  assertEquals(/Puddleworks' own build procedure/.test(readme), false);
});

/** A settings table's rows, by key: [default, what it sets]. */
function settingsRows(text: string): Map<string, string[]> {
  const rows = new Map<string, string[]>();
  for (const line of text.split("\n")) {
    const m = /^\| `(\w+)` +\|(.*)\|(.*)\|$/.exec(line);
    if (m) rows.set(m[1], [m[2].trim(), m[3].trim()]);
  }
  return rows;
}

Deno.test("package: the README's settings table lists engine and reviewers as the skill does", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const from = readme.indexOf("### From an outcome spec");
  const table = settingsRows(readme.slice(from, readme.indexOf("```", from)));
  const skill = settingsRows(
    (await section("Settings")).replace(/\s+\|$/gm, " |"),
  );
  for (const key of ["engine", "reviewers"]) {
    assertEquals(table.has(key), true, `README row for ${key}`);
    assertEquals(table.get(key)![0], skill.get(key)![0], `${key} default`);
  }
  assertEquals(table.get("reviewers")![1], skill.get("reviewers")![1]);
  assertStringIncludes(
    table.get("engine")![1],
    "`stagecraft` drives a Stagecraft work item",
  );
});

// What the draft writes, and what the docs say it writes, must not drift apart.
Deno.test("package: the README and skill describe GitHub and local test contracts", async () => {
  const flat = async (path: string) =>
    (await Deno.readTextFile(new URL(path, ROOT))).replace(/\s+/g, " ");
  const readme = await flat("README.md");
  const skill = await flat(".claude/skills/factory-build/SKILL.md");
  for (const text of [readme, skill]) {
    assertStringIncludes(
      text,
      "GitHub drafts include `.github/workflows/ci.yml`",
    );
    assertStringIncludes(text, "non-GitHub drafts include `factory-test.json`");
  }
  assertStringIncludes(
    readme,
    "An existing `LICENSE`, `.github/workflows/ci.yml`, `factory-test.json` or `spec/factory.json` is kept",
  );
  assertStringIncludes(
    skill,
    "An existing `LICENSE`, `.github/workflows/ci.yml` or `factory-test.json` is kept",
  );
});

Deno.test("package: the README's commands find deno through swamp, not a fixed path", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  assertEquals(readme.includes("~/.swamp/deno/deno"), false);
  assertEquals(
    readme.includes("$(swamp doctor extensions --json | jq -r .denoPath) fmt"),
    true,
  );
});

// The visibility check reads the skills the manifest ships; only the others
// are skipped.
Deno.test("package: the skill says the check reads shipped skills, and a Makefile may be absent", async () => {
  const skill = (await Deno.readTextFile(
    new URL(".claude/skills/factory-build/SKILL.md", ROOT),
  )).replace(/\s+/g, " ");
  assertEquals(
    skill.includes("(not `.git`, `.swamp`, `.claude/skills`, `node_modules`)"),
    false,
    "still says no skill is read",
  );
  assertEquals(
    skill.includes("skills the manifest doesn't ship"),
    true,
    "says which skills are skipped",
  );
  assertEquals(
    skill.includes("the `test` target of `W/Makefile` if it has one"),
    true,
  );
});

/** A line that creates Factory's draft behavior, in either spelling. */
const DRAFT_CREATE =
  /swamp (?:behavior|model) create @puddleworks\/puddleworks-factory\/draft(?![\w-])/;

/** The lines of text that create the draft behavior, with `\`-continued lines joined. */
const draftCreates = (text: string): string[] =>
  text.replace(/[ \t]*\\\n\s*/g, " ").split("\n").filter((l) =>
    DRAFT_CREATE.test(l)
  );

/**
 * A literal collective passed quoted, so the shell keeps the backslash that
 * stops swamp reading `@name` as a file.
 */
const QUOTED_SCOPE =
  /--global-arg (?:'typeScope=\\@[a-z0-9-]+'|"typeScope=\\@[a-z0-9-]+")/;

// The matchers both typeScope guards share (Y248 G1, F1).
Deno.test("package: the draft-create and typeScope matchers read lines as the shell does", () => {
  const D = "@puddleworks/puddleworks-factory/draft";
  // Both spellings create the draft behavior; another type, or a mention, doesn't.
  assertEquals(
    draftCreates(
      [
        `swamp model create ${D} a --json`,
        `swamp behavior create ${D} b \\`,
        `  --global-arg 'typeScope=\\@puddleworks' --json`,
        "swamp behavior create @puddleworks/puddleworks-factory/web v",
        "swamp behavior create @puddleworks/puddleworks-factory/drafts x",
        "swamp behavior create @puddleworks/puddleworks-factory/draft-old y",
        "the draft behavior",
      ].join("\n"),
    ),
    [
      `swamp model create ${D} a --json`,
      `swamp behavior create ${D} b --global-arg 'typeScope=\\@puddleworks' --json`,
    ],
  );
  // The backslash survives the shell only inside quotes: unquoted, swamp
  // gets @x and reads it as a file.
  for (
    const [arg, ok] of [
      ["--global-arg 'typeScope=\\@acme'", true],
      ['--global-arg "typeScope=\\@acme"', true],
      ["--global-arg typeScope=\\@acme", false],
      ["--global-arg 'typeScope=@acme'", false],
      ["--global-arg typeScope=@acme", false],
      ["--global-arg 'typeScope=\\@acme\"", false],
      ["--global-arg 'typeScope=\\@Acme'", false],
      ["--input 'typeScope=\\@acme'", false],
    ] as const
  ) {
    assertEquals(
      QUOTED_SCOPE.test(`swamp behavior create ${D} x ${arg}`),
      ok,
      arg,
    );
  }
});

Deno.test("package: every draft create sets typeScope, since it names the app's collective", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const skill = await Deno.readTextFile(
    new URL(".claude/skills/factory-build/SKILL.md", ROOT),
  );
  // Either spelling: model create or behavior create.
  const creates = draftCreates;
  const readmeCreates = creates(readme);
  assertEquals(readmeCreates.length > 0, true);
  for (const line of readmeCreates) {
    assertEquals(
      line.includes("--global-arg 'typeScope=\\@YOUR-COLLECTIVE'"),
      true,
      `README: ${line}`,
    );
  }
  assertEquals(
    readme.includes("collective") && readme.includes("has no default"),
    true,
    "README says what typeScope is and that it has no default",
  );
  const skillCreates = creates(skill);
  assertEquals(skillCreates.length > 0, true);
  for (const line of skillCreates) {
    assertEquals(
      line.includes('--global-arg "typeScope=\\\\$COLLECTIVE"'),
      true,
      `SKILL.md: ${line}`,
    );
  }
});

// CI's own scripts create the draft behavior too, with `behavior create`;
// without typeScope every method refuses, so the sandbox dry run and the
// Stagecraft drive failed on render (Y248).
Deno.test("package: CI's scripts create the draft behavior with a typeScope", async () => {
  const scripts: string[] = [];
  for await (const e of Deno.readDir(new URL(".github/scripts/", ROOT))) {
    if (e.name.endsWith(".sh")) scripts.push(e.name);
  }
  let seen = 0;
  for (const name of scripts) {
    const text = await Deno.readTextFile(
      new URL(`.github/scripts/${name}`, ROOT),
    );
    for (const line of draftCreates(text)) {
      seen++;
      assertEquals(QUOTED_SCOPE.test(line), true, `${name}: ${line}`);
    }
  }
  assertEquals(seen >= 2, true, "both CI scripts create the draft behavior");
});

Deno.test("package: the README links ADR-001, and no ADR reference points at a missing file", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  assertEquals(
    readme.includes("docs/adr/ADR-001-three-separate-apps.md"),
    true,
    "README does not link ADR-001",
  );
  const adrs: string[] = [];
  for await (const e of Deno.readDir(new URL("docs/adr/", ROOT))) {
    adrs.push(e.name);
  }
  const texts = [
    readme,
    await Deno.readTextFile(SKILL),
    ...(await Promise.all(
      adrs.map((n) => Deno.readTextFile(new URL(`docs/adr/${n}`, ROOT))),
    )),
  ];
  const cited = new Set(
    texts.flatMap((t) => [...t.matchAll(/\bADR-(\d{3})\b/g)].map((m) => m[1])),
  );
  for (const id of cited) {
    assertEquals(
      adrs.some((n) => n.startsWith(`ADR-${id}-`)),
      true,
      `ADR-${id} is cited but docs/adr has no such file`,
    );
  }
});

// swamp reads a value that starts with @ as a file to load, so a collective
// must be escaped or the command stops with "Input file not found".
Deno.test("package: no command passes swamp an unescaped @ value", async () => {
  const unescaped = (line: string) =>
    /--(global-arg|input)\s+['"]?\w+=@/.test(line);
  for (
    const line of [
      "--global-arg typeScope=@acme",
      "--global-arg 'typeScope=@acme'",
      '--input spec="$X" --input ref=@acme/app',
    ]
  ) assertEquals(unescaped(line), true, line);
  for (
    const line of [
      "--global-arg 'typeScope=\\@acme'",
      '--global-arg "typeScope=\\\\$COLLECTIVE"',
      "swamp model create @acme/draft name --json",
      "--input ref=https://x.example/@acme",
      "--input name=app",
    ]
  ) assertEquals(unescaped(line), false, line);
  for (
    const file of [
      "README.md",
      ".claude/skills/factory-build/SKILL.md",
      "docs/contracts/build-result.md",
    ]
  ) {
    const text = await Deno.readTextFile(new URL(file, ROOT));
    assertEquals(text.split("\n").filter(unescaped), [], file);
  }
});

Deno.test("package: the docs say the draft writes a recipe and readiness checks it", async () => {
  const flat = async (path: string) =>
    (await Deno.readTextFile(new URL(path, ROOT))).replace(/\s+/g, " ");
  const readme = await flat("README.md");
  const skill = await flat(".claude/skills/factory-build/SKILL.md");
  const result = await flat("docs/contracts/build-result.md");
  const appSpec = await flat("docs/contracts/app-spec.md");
  for (const [name, text] of [["README", readme], ["SKILL.md", skill]]) {
    assertEquals(text.includes("-recipe.yaml"), true, name);
    assertEquals(text.includes("each.line"), true, name);
    assertEquals(text.includes("puddlerouter-recipe"), true, name);
    assertEquals(text.includes("in a throwaway"), true, name);
  }
  assertEquals(appSpec.includes("`specification.recipe`"), true);
  assertEquals(result.includes("from the latest readiness check"), true);
  assertEquals(result.includes("runs the app only if"), true);
  for (const [name, text] of [["README", readme], ["SKILL.md", skill]]) {
    assertEquals(text.includes("effects-read"), true, name);
    assertEquals(text.includes("latest stored result"), true, name);
    assertEquals(text.includes("10 s"), true, name);
  }
  assertEquals(skill.includes("give each piece an input"), true);
  assertEquals(skill.includes("the engine refuses it"), false, "SKILL.md");
  assertEquals(appSpec.includes("the recipe's tag"), true, "app-spec.md");
});

// A row pasted into the wrong place once left the assess workflow out of
// the table and broke the How it works list.
Deno.test("package: the README's package table has a row for each shipped workflow", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const rows = readme.split("\n").filter((l) => l.startsWith("| Workflow |"));
  const named = rows.map((l) => l.match(/`(@[^`]+)`/)?.[1]);
  const manifest = parse(
    await Deno.readTextFile(new URL("manifest.yaml", ROOT)),
  ) as { workflows: string[] };
  const shipped = [];
  for (const file of manifest.workflows) {
    const wf = parse(
      await Deno.readTextFile(new URL(`workflows/${file}`, ROOT)),
    ) as { name: string };
    shipped.push(wf.name);
  }
  assertEquals(named.toSorted(), shipped.toSorted());
  const howItWorks = readme.slice(
    readme.indexOf("## How it works"),
    readme.indexOf("## What is in the package"),
  );
  assertEquals(howItWorks.includes("| Workflow |"), false, "a row in the list");
});

Deno.test("package: the skill's steps are numbered 1 to N in the order they run", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const steps = [...skill.matchAll(/^## Step (\S+?):/gm)].map((m) => m[1]);
  assertEquals(steps, steps.map((_, i) => String(i + 1)));
  const glance = [...skill.matchAll(/^\| (\d+) +\|/gm)].map((m) => m[1]);
  assertEquals(glance, steps, "the run at a glance");
  // builder-workbench's QUICKSTART.md tells a new enough skill by this heading.
  assertEquals(/^## Step 13: Report$/m.test(skill), true, "## Step 13");
});

Deno.test("package: the skill takes Capture's commands from a public page, and stops when it can't read it", async () => {
  const skill = await Deno.readTextFile(SKILL);
  assertEquals(skill.includes(CAPTURE_STEPS), true, "links the public page");
  // A team that installs Factory from the registry can't read a private file.
  for (const gone of ["QUICKSTART", "quick start"]) {
    assertEquals(skill.includes(gone), false, gone);
  }
  const input = skill.slice(
    skill.indexOf("\n## Input"),
    skill.indexOf("\n## Step 1:"),
  );
  assertEquals(
    input.includes(`curl -fsSL ${CAPTURE_STEPS}`),
    true,
    "reads the page",
  );
  assertEquals(/stop/i.test(input), true, "stops when it can't");
});

/** What sh prints for a command run in a folder holding spec.json. */
async function shIn(dir: string, script: string): Promise<string> {
  const out = await new Deno.Command("sh", {
    args: ["-c", script],
    cwd: dir,
    stdout: "piped",
    stderr: "piped",
  }).output();
  assertEquals(out.code, 0, new TextDecoder().decode(out.stderr));
  return new TextDecoder().decode(out.stdout);
}

Deno.test("package: the README's DIGEST for the inline spec is what render checks", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const block = readme.slice(readme.indexOf("`DIGEST` stands for it:"));
  const code = block.slice(block.indexOf("```bash"), block.indexOf("```\n", 8));
  const inline = code.split("\n").find((l) =>
    l.startsWith("S=$(cat $HOME/specs/spec.json)")
  );
  assertEquals(
    typeof inline,
    "string",
    "the README gives no DIGEST for the inline spec",
  );
  assertStringIncludes(code, '--input "spec=$S"');
  const dir = await Deno.makeTempDir({ prefix: "factory-digest-" });
  try {
    await Deno.mkdir(`${dir}/specs`);
    await Deno.copyFile(
      new URL("docs/contracts/app-spec.v1.example.json", ROOT),
      `${dir}/specs/spec.json`,
    );
    // The text swamp gets from --input "spec=$S".
    const given = await shIn(
      dir,
      `HOME="${dir}"; ${inline!.split(";")[0]}; printf %s "$S"`,
    );
    const { digest } = await loadAppSpec(given, {
      readTextFile: () => Promise.reject(new Error("not a file")),
      fetch: () => Promise.reject(new Error("not a URL")),
    });
    assertEquals((await shIn(dir, `HOME="${dir}"; ${inline!}`)).trim(), digest);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("package: the skill takes an app spec's DIGEST only from a file", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf("Skip this for an app spec, except its last part");
  const said = skill.slice(at, skill.indexOf("\n\n", at));
  assertStringIncludes(said, "SP/app-spec.json");
});

Deno.test("package: the docs say how a check after publishing is mapped and run", async () => {
  const flat = async (path: string) =>
    (await Deno.readTextFile(new URL(path, ROOT))).replace(/\s+/g, " ");
  const readme = await flat("README.md");
  const skill = await flat(".claude/skills/factory-build/SKILL.md");
  for (const [name, text] of [["README", readme], ["SKILL.md", skill]]) {
    assertEquals(text.includes('"after": "publish"'), true, name);
  }
  assertEquals(readme.includes("afterPublish"), true, "README");
  // Step 10's prompt tells the reviewer; step 12 says what to do when the
  // result waits for one.
  const review = skill.slice(
    skill.indexOf("## Step 10"),
    skill.indexOf("## Step 11"),
  );
  assertEquals(review.includes('"after": "publish"'), true, "step 10");
  assertEquals(review.includes("under your home with ~"), true, "step 10");
  const publish = skill.slice(
    skill.indexOf("## Step 12"),
    skill.indexOf("## Step 13"),
  );
  assertEquals(publish.includes("After publishing:"), true, "step 12");
  assertEquals(
    publish.includes("a fresh agent that didn't build it"),
    true,
    "step 12",
  );
  assertEquals(publish.includes("fixing it is a new version"), true, "step 12");
  // The refusal's names show, home paths stay out of the map, and the map is
  // committed once the result is written.
  assertEquals(publish.includes('select(.status=="failed")'), true, "step 12");
  assertEquals(publish.includes("under your home with ~"), true, "step 12");
  assertEquals(
    publish.includes("commit RQ/acceptance.json on draft/NAME"),
    true,
    "step 12",
  );
  // What the result checks: the ids readiness listed, with check and by.
  assertEquals(readme.includes("each one readiness listed"), true, "README");
  // A pass is for one version.
  assertEquals(
    publish.includes('`"version"` the version published'),
    true,
    "step 12",
  );
  assertEquals(
    readme.includes('`"version"` the version published'),
    true,
    "README",
  );
});

// Each request's spec files are in a folder of the app's repo (RQ in the
// skill), and a request that changes an app another request built has a path
// of its own, beside revising.
Deno.test("package: the skill keeps each request's files in its folder, and never in spec/ itself", async () => {
  const skill = await Deno.readTextFile(SKILL);
  assertStringIncludes(skill, "`RQ` is the request's folder");
  assertStringIncludes(skill, "spec/requests/ID");
  // Only the old layout, named as such, keeps them in spec/ itself.
  for (const flat of ["W/spec/outcome-spec", "W/spec/acceptance.json"]) {
    assertEquals(skill.includes(flat), false, flat);
  }
  const step3 = await section("Step 3:");
  assertStringIncludes(step3, "mkdir -p W/RQ");
  assertStringIncludes(step3, "`requests-`");
});

Deno.test("package: the skill has a path for a request that changes an app another request built", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const step2 = (await section("Step 2:")).replace(/\s+/g, " ");
  assertStringIncludes(step2, "--input extend=");
  assertStringIncludes(step2, "`extend-our-extension`");
  assertStringIncludes(step2, "**Changing an app for another request**");
  // Beside revising, and after it.
  const revising = skill.indexOf("\n## Revising an app that is already built");
  const changing = skill.indexOf("\n## Changing an app for another request");
  assertEquals(revising > 0 && changing > revising, true, "the section");
  const flat = (await section("Changing an app for another request"))
    .replace(/\s+/g, " ");
  for (
    const want of [
      "@puddleworks/puddleworks-factory-extend",
      "W/RQ/change-plan.vN.md",
      "review-rounds-NAME.ID",
      "readiness-NAME.ID",
      "build-result-NAME.ID",
      "puddleworks-factory-revise",
      "no code, tests, manifest or docs",
    ]
  ) assertStringIncludes(flat, want);
  assertStringIncludes(
    skill.slice(0, skill.indexOf("\n## Settings")),
    "**Changing an app for another request**",
    "the run at a glance",
  );
});

// Which request is being built is a pointer on the model. The skill says
// what the Factory refuses on its own and what the builder has to check.
Deno.test("package: the skill says what guards the request being built, and what the builder checks", async () => {
  const flat = (await section("Changing an app for another request"))
    .replace(/\s+/g, " ");
  for (
    const want of [
      "One request is built at a time",
      "review round",
      "has no outcome spec of it",
      "has not been published",
      "The Factory can't tell",
      "must print this branch's request",
      "is filed under the request last built",
      // An open build is refused with or without a review round, and the
      // builder may leave one that will not be published.
      "no published build result",
      "drafted or revised",
      "`--input leave=true`",
      "the user's yes",
      "`left`",
      // Turning with revise is held to the same rule.
      "The revise workflow refuses the same way",
      "can't be built in this checkout",
    ]
  ) assertStringIncludes(flat, want);
  // Only the checkout refusals point at revise; extend's says its own two.
  assertEquals(
    flat.includes("Each message says how to turn to the right request"),
    false,
  );
  assertEquals(flat.includes("had no review round yet"), false);
  // What assess records for the verdict, as lib/assess.ts sets it.
  const step2 = (await section("Step 2:")).replace(/\s+/g, " ");
  // #168: a home candidate gives the closest method; extend alone gives none.
  assertStringIncludes(step2, "`chosen.method` is the closest home method");
  assertStringIncludes(
    step2,
    "or null when the verdict came from `extend` alone",
  );
  assertStringIncludes(
    step2,
    "`chosen.type` is then that extension's type when one of the candidates",
  );
  assertStringIncludes(step2, "fewest failed checks, then the first listed");
  // The stop for what the app rules out is in the extend path.
  const extendPath = (await section("Changing an app for another request"))
    .replace(/\s+/g, " ");
  assertStringIncludes(extendPath, "needsOutOfScope");
  assertStringIncludes(extendPath, "--input assessment=A");
  assertStringIncludes(
    extendPath,
    "Readiness checks the phrases of every request",
  );
  // A key is safe on a disk that ignores case.
  const input = (await section("Input")).replace(/\s+/g, " ");
  assertStringIncludes(input, "lower-case letter, digit, hyphen or underscore");
  for (const doc of ["README.md", "docs/contracts/app-spec.md"]) {
    assertStringIncludes(
      (await Deno.readTextFile(new URL(doc, ROOT))).replace(/\s+/g, " "),
      "lower-case letter",
      doc,
    );
  }
});

Deno.test("package: Driving Stagecraft covers the extend route, and counts the definition's scenarios", async () => {
  const flat = (await section("Driving Stagecraft")).replace(/\s+/g, " ");
  for (const want of ["`extend-approval`", "`existing-extend`", "`extended`"]) {
    assertStringIncludes(flat, want);
  }
  const definition = parse(
    await Deno.readTextFile(
      new URL("docs/stagecraft/factory-build.yaml", ROOT),
    ),
  ) as { definition: { stages: unknown[] }; scenarios: unknown[] };
  assertStringIncludes(
    flat,
    `${definition.definition.stages.length} stages (…), 1 warning(s), ` +
      `${definition.scenarios.length} saved scenario(s) passed`,
  );
});

// puddleworks-factory#226: after a mid-build revision the work item's spec
// follows the revised app spec, so the publish gate and the reviewers see it.
// #246 (Y409 a): implement records it as revised-spec, since Stagecraft
// refuses a second stage declaring spec, and the readers prefer it.
Deno.test("package: implement can record the spec again after a revision, and the publish gate checks it", async () => {
  type Stage = {
    id: string;
    artifacts?: Array<{ name: string; schema: unknown }>;
  };
  type Step = Record<string, unknown>;
  const definition = parse(
    await Deno.readTextFile(
      new URL("docs/stagecraft/factory-build.yaml", ROOT),
    ),
  ) as {
    definition: { stages: Stage[] };
    scenarios: Array<{ scenario: string; steps: Step[] }>;
  };
  const declared = (id: string, name: string) =>
    definition.definition.stages.find((s) => s.id === id)?.artifacts?.find(
      (a) => a.name === name,
    );
  assertEquals(declared("implement", "spec"), undefined);
  assertEquals(
    declared("implement", "revised-spec")?.schema,
    declared("intake", "spec")?.schema,
  );
  // A scenario records the spec at intake and revised-spec after the plan is
  // approved, and refuses a publish request that names the first.
  const artifact = (st: Step) =>
    (st.record as { artifact?: string } | undefined)?.artifact;
  const revised = definition.scenarios.find((s) => {
    const first = s.steps.findIndex((st) => artifact(st) === "spec");
    const again = s.steps.findIndex((st) => artifact(st) === "revised-spec");
    const approve = s.steps.findIndex((st) => st.move === "approve");
    return first >= 0 && approve > first && again > approve;
  });
  assertEquals(revised !== undefined, true, "a scenario revises the spec");
  const steps = revised!.steps;
  const digest = (st: Step) => (st.payload as { digest: string }).digest;
  const specs = [
    steps.find((st) => artifact(st) === "spec")!,
    steps.find((st) => artifact(st) === "revised-spec")!,
  ];
  assertEquals(digest(specs[0]) !== digest(specs[1]), true);
  const requests = steps.flatMap((st, i) =>
    (st.record as { artifact?: string } | undefined)?.artifact ===
        "publish-request"
      ? [i]
      : []
  );
  const first = steps[requests[0]].payload as { specDigest: string };
  assertEquals(first.specDigest, digest(specs[0]), "first names version 1");
  assertEquals(steps[requests[0] + 1], {
    move: "approved",
    expect: { refused: "approved spec" },
  });
  const last = steps[requests.at(-1)!].payload as { specDigest: string };
  assertEquals(last.specDigest, digest(specs[1]));
  assertEquals(steps.at(-1), { expect: { stage: "pre-publish" } });

  const flat = (await section("Driving Stagecraft")).replace(/\s+/g, " ");
  assertStringIncludes(
    flat,
    "record `revised-spec` at `implement`, with the revised app spec's absolute path and its `sha256sum`",
  );
  // The readers prefer the revised spec, and fall back to intake's.
  const text = await Deno.readTextFile(
    new URL("docs/stagecraft/factory-build.yaml", ROOT),
  );
  const flatDef = text.replace(/\s+/g, " ");
  assertStringIncludes(
    flatDef,
    `"revised-spec" in artifacts ? artifacts["revised-spec"].payload.source : "spec" in artifacts ? artifacts["spec"].payload.source :`,
  );
  assertStringIncludes(
    flatDef,
    `("revised-spec" in artifacts ? artifacts["revised-spec"].payload.digest : "spec" in artifacts ? artifacts["spec"].payload.digest : null)`,
  );
});

// #246 review L3: the reviewer is given the revised spec when there is one,
// and its absence doesn't stop the dispatch.
Deno.test("package: code-review injects revised-spec, as an optional artifact", async () => {
  const { definition } = parse(
    await Deno.readTextFile(
      new URL("docs/stagecraft/factory-build.yaml", ROOT),
    ),
  ) as {
    definition: {
      stages: Array<{
        id: string;
        work: { context?: { inject?: string[]; optional?: string[] } };
      }>;
    };
  };
  const context = definition.stages.find((s) => s.id === "code-review")!
    .work.context!;
  assertEquals(context.inject?.includes("revised-spec"), true, "inject");
  assertEquals(context.optional?.includes("revised-spec"), true, "optional");
});

// Review F5, F6 (#228): the pr stage's push branch is walked by saved
// scenarios, not only named in the text, and a push URL must be of its head.
Deno.test("package: saved scenarios deliver by push, and refuse a PR and a push together", async () => {
  type Step = Record<string, unknown>;
  const definition = parse(
    await Deno.readTextFile(
      new URL("docs/stagecraft/factory-build.yaml", ROOT),
    ),
  ) as { scenarios: Array<{ scenario: string; steps: Step[] }> };
  const records = (s: { steps: Step[] }, what: string) =>
    s.steps.filter((st) =>
      (st.record as { evidence?: string } | undefined)?.evidence === what
    );
  const pushed = definition.scenarios.find((s) =>
    records(s, "push").length > 0 && records(s, "pull-request").length === 0
  );
  assertEquals(pushed !== undefined, true, "a scenario delivers by push");
  const steps = pushed!.steps;
  // A push whose URL is another commit's is refused, then the right one goes
  // on through publication to the build result.
  assertEquals(
    steps.some((st) =>
      st.move === "approved" &&
      (st.expect as { refused?: string } | undefined)?.refused ===
        "push URL must be of the head"
    ),
    true,
  );
  const requests = steps.filter((st) =>
    (st.record as { artifact?: string } | undefined)?.artifact ===
      "publish-request"
  ).map((st) => st.payload as Record<string, unknown>);
  assertEquals(requests.some((r) => "pullRequest" in r), false);
  assertEquals(requests.every((r) => typeof r.pushedCommit === "string"), true);
  for (const move of ["approved", "checked", "make-public", "published"]) {
    assertEquals(
      steps.some((st) => st.move === move && !("expect" in st)),
      true,
      move,
    );
  }
  const both = definition.scenarios.find((s) =>
    records(s, "push").length > 0 && records(s, "pull-request").length > 0
  );
  assertEquals(both !== undefined, true, "a scenario records both");
  assertEquals(
    both!.steps.some((st) =>
      st.move === "approved" &&
      String((st.expect as { refused?: string } | undefined)?.refused)
        .includes("not both")
    ),
    true,
  );
  assertEquals(both!.steps.at(-1), { expect: { stage: "pr" } });
});

// A push doesn't say who can see the package. The build
// result's published.visibility is who can see the package once the build is
// done, which Capture reads: written after the publication step, by both
// engines.
Deno.test("package: the build result is written after publication, with the visibility the package then has", async () => {
  const skill = await Deno.readTextFile(
    new URL(".claude/skills/factory-build/SKILL.md", ROOT),
  );
  // No step records private for a package whatever it then is.
  assertEquals(skill.includes("publishedVisibility=private"), false);
  const publish = skill.slice(
    skill.indexOf("## Step 12"),
    skill.indexOf("## Step 13"),
  );
  const order = [
    "make publish VISIBILITY=MV",
    "puddleworks-factory-publication --input name=NAME",
    "jq -r '.results[0].after'",
    "puddleworks-factory-result --input name=NAME",
    "--input publishedVisibility=$V",
  ].map((text) => publish.indexOf(text));
  assertEquals(order.includes(-1), false, String(order));
  assertEquals(order, [...order].sort((a, b) => a - b));
  const flat = publish.replace(/\s+/g, " ");
  for (
    const want of [
      "who can see the package now, not how it was pushed",
      "never record `private` for a package that is public",
      // What a failed publication leaves, and the folder it runs in.
      "run the workflow again, which is safe",
      "--input targetDir=",
    ]
  ) assertStringIncludes(flat, want);
  // The table of steps, the Stagecraft record stage and a revision agree.
  assertStringIncludes(
    (await section("The run at a glance")).replace(/\s+/g, " "),
    "publish it, check it from outside, and write the build result with who can see it",
  );
  const stagecraft = (await section("Driving Stagecraft")).replace(/\s+/g, " ");
  assertStringIncludes(stagecraft, "**Record.**");
  assertStringIncludes(
    stagecraft,
    "rather than record `private` for a package that is public",
  );
  assertStringIncludes(
    (await section("Revising an app that is already built")).replace(
      /\s+/g,
      " ",
    ),
    "the build result records `public`",
  );
  for (
    const [doc, want] of [
      ["README.md", "who can see the package once the publication step"],
      [
        "docs/contracts/build-result.md",
        "who can see the package once the publication step",
      ],
    ]
  ) {
    assertStringIncludes(
      (await Deno.readTextFile(new URL(doc, ROOT))).replace(/\s+/g, " "),
      want,
      doc,
    );
  }
});

Deno.test("package: the docs say which collectives are ours, and what publication and revise refuse", async () => {
  const skill = (await Deno.readTextFile(
    new URL(".claude/skills/factory-build/SKILL.md", ROOT),
  )).replace(/\s+/g, " ");
  const readme = (await Deno.readTextFile(new URL("README.md", ROOT)))
    .replace(/\s+/g, " ");
  assertStringIncludes(
    skill,
    "(`$COLLECTIVE` and any the model's `ourCollectives` lists)",
  );
  assertStringIncludes(
    readme,
    "the model's `typeScope` or one the model's `ourCollectives` lists",
  );
  assertStringIncludes(readme, "a version below the one on record");
  assertStringIncludes(readme, "`targetDir`, any folder that exists");
  assertStringIncludes(readme, "30 seconds");
});

// ADR 0008: public is the normal outcome, on one yes given before the first
// push. The manifest's visibility is part of the content hash the review is
// bound to, so it is settled before the review rounds.
Deno.test("package: the skill settles public before the review, and asks only about private", async () => {
  const skill = await Deno.readTextFile(SKILL);
  // The push follows the manifest, never a fixed visibility.
  assertEquals(/VISIBILITY=(private|public)/.test(skill), false);
  for (
    const old of [
      "The first push is always",
      "pushed private first",
      "Always ask, every build",
      "released-public",
      "public-approval",
    ]
  ) assertEquals(skill.replace(/\s+/g, " ").includes(old), false, old);
  const decide = (await section("Step 9:")).replace(/\s+/g, " ");
  for (
    const want of [
      "Public is the normal outcome",
      "don't ask",
      "asked once, in step 12",
      // The three things a private question must say.
      "why this extension",
      "how long it stays private",
      "what would make it public",
      "--input privateReason=",
      "--input privateUntil=",
      "--input publicWhen=",
      "swamp extension visibility $COLLECTIVE/NAME --json",
      "`PV`",
      "Private is not on offer",
      "before step 10",
      "part of the content hash",
      "`MV`",
      // The names list never goes into the repo.
      "SP/names.txt",
      "--input namesFile=",
      "`history`",
      "`names`",
      "`history-to-see`",
      // Builds begun under the old rule.
      "Begun when every first push was private",
      "puddle-tooling",
    ]
  ) assertStringIncludes(decide, want);
  for (const heading of ["Step 10:", "Step 11:", "Step 12:"]) {
    assertStringIncludes(
      await section(heading),
      "make publish VISIBILITY=MV",
      heading,
    );
  }
});

Deno.test("package: the checks run on the commit before it is pushed, and one question names it", async () => {
  const pr = await section("Step 11:");
  const pushed = [
    "commit -q -m",
    "visibility workflow",
    "push -u origin",
    "gh pr create",
  ].map((t) => pr.indexOf(t));
  assertEquals(pushed.includes(-1), false, String(pushed));
  assertEquals(pushed, [...pushed].sort((a, b) => a - b));
  const publish = await section("Step 12:");
  const order = [
    "puddleworks-factory-readiness --input name=NAME",
    "**Ask one question.**",
    "gh repo edit ORG/NAME --visibility public",
    "make publish VISIBILITY=MV)",
    "puddleworks-factory-publication --input name=NAME",
  ].map((t) => publish.indexOf(t));
  assertEquals(order.includes(-1), false, String(order));
  assertEquals(order, [...order].sort((a, b) => a - b));
  // Once, and never for the same thing again.
  assertEquals(publish.includes("ask again with"), false);
  const flat = publish.replace(/\s+/g, " ");
  for (
    const want of [
      "whole history",
      "can't be undone",
      "the full commit ID",
      "There is no second question",
      "--input commit=",
      '--input approvedBy="PERSON"',
      "The yes is to that commit",
      "push nothing more to the public repo",
    ]
  ) assertStringIncludes(flat, want);
});

Deno.test("package: Driving Stagecraft, reuse, revise and the docs follow the one yes", async () => {
  const flat = async (h: string) => (await section(h)).replace(/\s+/g, " ");
  const stagecraft = await flat("Driving Stagecraft");
  for (
    const want of [
      "`package-visibility`",
      "`private-approval`",
      "`visibility-check`",
      "`public-go-ahead`",
      "`make-public`",
      // An item begun under the old definition keeps its second question.
      "A work item started before this rule",
      "--input visibility=private",
    ]
  ) assertStringIncludes(stagecraft, want);
  const reuse = await flat("Reusing an existing extension");
  for (const want of ["`history` and `names`", "visibility workflow again"]) {
    assertStringIncludes(reuse, want);
  }
  // Readiness runs there too, and says what doesn't apply (#197).
  assertStringIncludes(reuse, "`Not applicable`");
  assertEquals(reuse.includes("checked by hand"), false);
  assertStringIncludes(
    await flat("Revising an app that is already built"),
    "Step 9 reads it",
  );
  for (
    const [doc, wants] of [
      ["README.md", [
        "A later version of a package that is already public",
        "0008-public-on-one-yes.md",
        "before the review",
        "one yes",
        "namesFile",
      ]],
      ["docs/adr/0004-private-first-publish-and-app-definition.md", [
        "0008-public-on-one-yes.md",
        "## Amendment",
        "already public",
        "not seen on a real push",
      ]],
      ["docs/adr/0008-public-on-one-yes.md", [
        "replaces decision 4",
        "## Consequences",
      ]],
    ] as const
  ) {
    const text = (await Deno.readTextFile(new URL(doc, ROOT))).replace(
      /\s+/g,
      " ",
    );
    for (const want of wants) assertStringIncludes(text, want, doc);
  }
  const contract = await Deno.readTextFile(
    new URL("docs/contracts/build-result.md", ROOT),
  );
  assertEquals(contract.includes("private first"), false);
});

// puddleworks-factory#185: Capture releases an app on its outcome owner's
// acceptance test and refuses a router test of one.
Deno.test("package: step 13 reads the outcome spec's kind, and says how each kind is released", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf("\n## Step 13:");
  const step13 = skill.slice(at, skill.indexOf("\n## ", at + 1))
    .replace(/\s+/g, " ");
  assertEquals(
    step13.includes(`jq -r '.specification.kind // "recipe"' OUTCOME`),
    true,
    "step 13 reads the kind",
  );
  for (const method of ["record_router_test", "record_acceptance_test"]) {
    assertEquals(step13.includes(method), true, method);
  }
  assertEquals(
    step13.includes("each agreed acceptance criterion"),
    true,
    "an app is tried against each acceptance criterion",
  );
  const finished = skill.slice(skill.indexOf("**Finished**"))
    .split("\n\n")[0].replace(/\s+/g, " ");
  assertEquals(finished.includes("acceptance test"), true, finished);
});

/** Git with no user or system config, so a signing or hook setting can't change a test. */
const GIT_ENV = {
  ...NO_GLOBAL_GIT,
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

/** Run a git command in dir, failing the test if it fails. */
async function git(dir: string, ...args: string[]): Promise<string> {
  const out = await new Deno.Command("git", {
    args: ["-C", dir, ...args],
    stdout: "piped",
    stderr: "piped",
    clearEnv: true,
    env: GIT_ENV,
  }).output();
  const err = new TextDecoder().decode(out.stderr);
  assertEquals(out.code, 0, `git ${args.join(" ")}: ${err}`);
  return new TextDecoder().decode(out.stdout).trim();
}

const SHELLS = [["bash"], ...(await hasShell("zsh") ? [["zsh", "-f"]] : [])];

/**
 * Step 4's block that finds or makes the draft branch's worktree, run in an
 * app checkout ("my app", app name widget) cloned from an origin that main
 * and, if asked, draft/widget are on. `before` runs first, given the clone,
 * the folder it is in and the origin, and may return more environment for the
 * block. Returns the block's exit code and last line, and the clone.
 */
async function draftWorktree(
  shell: string[],
  remoteDraft: boolean,
  before: (
    app: string,
    base: string,
    origin: string,
  ) => Promise<void | Record<string, string>> = async () => {},
) {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf("```bash\ngit -C APP fetch origin --quiet");
  assertEquals(at >= 0, true, "step 4's worktree block");
  const base = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "factory-worktree-" }),
  );
  const app = `${base}/my app`;
  const origin = `${base}/origin`;
  const block = skill.slice(at + "```bash\n".length, skill.indexOf("\n```", at))
    .replace(/\bAPP\b/g, `"${app}"`).replace(/\bNAME\b/g, "widget");
  await git(base, "init", "-q", "-b", "main", "origin");
  await git(origin, "commit", "-q", "--allow-empty", "-m", "first");
  if (remoteDraft) {
    await git(origin, "branch", "draft/widget");
    await git(origin, "checkout", "-q", "draft/widget");
    await git(origin, "commit", "-q", "--allow-empty", "-m", "draft");
    await git(origin, "checkout", "-q", "main");
  }
  await git(base, "clone", "-q", origin, "my app");
  const env = await before(app, base, origin);
  const out = await new Deno.Command(shell[0], {
    args: [...shell.slice(1), "-c", block],
    cwd: "/",
    stdout: "piped",
    stderr: "piped",
    clearEnv: true,
    env: { ...GIT_ENV, ...(env ?? {}) },
  }).output();
  const lines = new TextDecoder().decode(out.stdout).trim().split("\n");
  return {
    code: out.code,
    stderr: new TextDecoder().decode(out.stderr),
    last: lines[lines.length - 1],
    base,
    app,
    origin,
  };
}

for (const shell of SHELLS) {
  const run = (
    name: string,
    remoteDraft: boolean,
    before: Parameters<typeof draftWorktree>[2],
    check: (
      got: Awaited<ReturnType<typeof draftWorktree>>,
    ) => void | Promise<void>,
  ) =>
    Deno.test(`package: step 4 ${name}, in ${shell[0]}`, async () => {
      const got = await draftWorktree(shell, remoteDraft, before);
      try {
        await check(got);
      } finally {
        await Deno.remove(got.base, { recursive: true });
      }
    });
  const ok = (got: { code: number; stderr: string }) =>
    assertEquals(got.code, 0, got.stderr);

  run(
    "makes a new draft branch from origin/main when there is none",
    false,
    undefined,
    async (got) => {
      ok(got);
      assertEquals(got.last, `new ${got.base}/widget-draft`);
      assertEquals(
        await git(
          `${got.base}/widget-draft`,
          "rev-parse",
          "--abbrev-ref",
          "HEAD",
        ),
        "draft/widget",
      );
      assertEquals(
        await git(got.app, "rev-parse", "draft/widget"),
        await git(got.app, "rev-parse", "origin/main"),
      );
    },
  );

  run(
    "re-drafts on the draft branch already on origin, in a fresh clone",
    true,
    undefined,
    async (got) => {
      ok(got);
      assertEquals(got.last, `re-draft ${got.base}/widget-draft`);
      assertEquals(
        await git(got.app, "rev-parse", "draft/widget"),
        await git(got.app, "rev-parse", "origin/draft/widget"),
      );
    },
  );

  run(
    "re-drafts on a local draft branch whose worktree was removed",
    false,
    async (app) => {
      await git(app, "branch", "draft/widget");
    },
    async (got) => {
      ok(got);
      assertEquals(got.last, `re-draft ${got.base}/widget-draft`);
      assertEquals(
        await git(
          `${got.base}/widget-draft`,
          "rev-parse",
          "--abbrev-ref",
          "HEAD",
        ),
        "draft/widget",
      );
    },
  );

  run(
    "reuses the worktree a re-draft already has, wherever it is",
    true,
    async (app, base) => {
      await git(
        app,
        "worktree",
        "add",
        "-q",
        `${base}/else where`,
        "draft/widget",
      );
    },
    async (got) => {
      ok(got);
      assertEquals(got.last, `re-draft ${got.base}/else where`);
      const list = await git(got.app, "worktree", "list", "--porcelain");
      assertEquals(list.includes("widget-draft"), false, list);
    },
  );

  run(
    "makes the worktree again when its folder was deleted by hand",
    true,
    async (app, base) => {
      await git(app, "worktree", "add", "-q", `${base}/gone`, "draft/widget");
      await Deno.remove(`${base}/gone`, { recursive: true });
    },
    async (got) => {
      ok(got);
      assertEquals(got.last, `re-draft ${got.base}/widget-draft`);
      await Deno.stat(`${got.base}/widget-draft/.git`);
    },
  );

  run(
    "brings a local draft branch that is behind origin up to date",
    true,
    async (app, _base, origin) => {
      await git(app, "branch", "draft/widget", "origin/draft/widget");
      await git(origin, "checkout", "-q", "draft/widget");
      await git(origin, "commit", "-q", "--allow-empty", "-m", "later");
      await git(origin, "checkout", "-q", "main");
    },
    async (got) => {
      ok(got);
      assertEquals(got.last, `re-draft ${got.base}/widget-draft`);
      assertEquals(
        await git(got.app, "rev-parse", "draft/widget"),
        await git(got.origin, "rev-parse", "draft/widget"),
      );
    },
  );

  run(
    "stops when the local and origin draft branches have both moved on",
    true,
    async (app, _base, origin) => {
      await git(app, "branch", "draft/widget", "origin/draft/widget");
      await git(
        app,
        "worktree",
        "add",
        "-q",
        "../widget-draft",
        "draft/widget",
      );
      await git(
        `${app}/../widget-draft`,
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "here",
      );
      await git(origin, "checkout", "-q", "draft/widget");
      await git(origin, "commit", "-q", "--allow-empty", "-m", "there");
      await git(origin, "checkout", "-q", "main");
    },
    (got) => {
      assertEquals(got.code === 0, false, got.last);
      assertStringIncludes(got.stderr, "tell the user");
      assertStringIncludes(got.stderr, "could not fast-forward draft/widget");
      assertEquals(/^(new|re-draft) /.test(got.last), false, got.last);
    },
  );

  // #182: git worktree add can succeed without a worktree on draft/NAME; the
  // guard after it stops, rather than going on with no checkout.
  run(
    "stops when worktree add succeeds but no worktree is on the draft branch",
    false,
    async (_app, base) => {
      const real = (await new Deno.Command("sh", {
        args: ["-c", "command -v git"],
        stdout: "piped",
      }).output()).stdout;
      const gitPath = new TextDecoder().decode(real).trim();
      await Deno.mkdir(`${base}/bin`);
      await Deno.writeTextFile(
        `${base}/bin/git`,
        `#!/bin/sh
for a in "$@"; do [ "$a" = add ] && seen_add=1; [ "$a" = worktree ] && seen_wt=1; done
if [ -n "$seen_wt" ] && [ -n "$seen_add" ]; then exit 0; fi
exec "${gitPath}" "$@"
`,
      );
      await Deno.chmod(`${base}/bin/git`, 0o755);
      return { PATH: `${base}/bin:${Deno.env.get("PATH") ?? ""}` };
    },
    (got) => {
      assertEquals(got.code === 0, false, got.last);
      assertStringIncludes(got.stderr, "no worktree is on draft/widget");
      assertStringIncludes(got.stderr, "tell the user");
      assertEquals(/^(new|re-draft) /.test(got.last ?? ""), false, got.last);
    },
  );

  run(
    "starts afresh when origin deleted the draft branch after a fetch",
    true,
    async (app, _base, origin) => {
      await git(app, "fetch", "-q", "origin");
      await git(origin, "branch", "-q", "-D", "draft/widget");
    },
    (got) => {
      ok(got);
      assertEquals(got.last, `new ${got.base}/widget-draft`);
    },
  );
}

Deno.test("package: step 4 says what a re-draft keeps and what it skips", async () => {
  const skill = (await Deno.readTextFile(SKILL)).replace(/\s+/g, " ");
  for (
    const rule of [
      "Reuse it as `W`",
      "skip the clean-up below",
      "pass `overwrite=true` in step 5 only if the user agrees to replace the files",
    ]
  ) assertEquals(skill.includes(rule), true, rule);
});

// Step 3 copies the outcome spec into the app repo, which may be public one
// day (#145). An approver may be written as an email, so that goes too.
Deno.test("package: step 3's copy of the outcome spec names nobody and holds no email, approvers included", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const filter = /\njq '([^']*\(email hidden\)[^']*)' OUTCOME/.exec(
    skill,
  )
    ?.[1];
  assertEquals(typeof filter, "string", "step 3's jq copy");
  const spec = {
    agreement: { agreedBy: { name: "Priya Shah", email: "priya@acme.co.uk" } },
    participants: [
      { role: "outcome_owner", name: "Priya Shah", email: "priya@acme.co.uk" },
      { role: "team_lead", name: "Tom Reyes", email: "tom@acme.co.uk" },
    ],
    request: { initialDescription: "Ask jo@acme.co.uk first." },
    specification: {
      approvers: [
        "Priya Shah",
        "tom.reyes@acme-stores.co.uk",
        "Ann <ann@x.io>",
        "ann@x.io, bob@y.io",
      ],
      environment: "Head office; ask ops@acme.co.uk",
      constraints: [
        "Uses npm:zod@3.22.4, react@18.x, node@v18.x and @swamp/git@2026.1.1",
      ],
      operationalExpectations: ["Failures go to oncall@acme.co.uk"],
      recipe: { phrase: "stock for Priya Shah" },
    },
  };
  const out = await new Deno.Command("jq", {
    args: ["-c", filter!],
    stdin: "piped",
    stdout: "piped",
  }).spawn();
  const w = out.stdin.getWriter();
  await w.write(new TextEncoder().encode(JSON.stringify(spec)));
  await w.close();
  const text = new TextDecoder().decode((await out.output()).stdout);
  for (const domain of ["acme.co.uk", "acme-stores.co.uk", "x.io", "y.io"]) {
    assertEquals(text.includes(domain), false, text);
  }
  const copy = JSON.parse(text);
  assertEquals(copy.agreement.agreedBy, { name: "Owner", email: "" });
  assertEquals(copy.participants, [
    { role: "outcome_owner", name: "Owner", email: "" },
    { role: "team_lead", name: "Team lead", email: "" },
  ]);
  assertEquals(copy.specification.recipe, { phrase: "stock for Priya Shah" });
  // A version pin is not an email.
  assertEquals(JSON.parse(text).specification.constraints, [
    "Uses npm:zod@3.22.4, react@18.x, node@v18.x and @swamp/git@2026.1.1",
  ]);
  // #233 (ADR 0030): the request's own words stay on its page.
  assertEquals(
    JSON.parse(text).request.initialDescription,
    "(on the request's page)",
  );
  assertEquals(JSON.parse(text).specification.approvers, [
    "Owner",
    "(email hidden)",
    "Ann <(email hidden)>",
    "(email hidden), (email hidden)",
  ]);
  // A spec with no approvers is copied without one being added.
  const none = new Deno.Command("jq", {
    args: ["-c", filter!],
    stdin: "piped",
    stdout: "piped",
  }).spawn();
  const w2 = none.stdin.getWriter();
  await w2.write(
    new TextEncoder().encode(
      JSON.stringify({ ...spec, specification: { purpose: "x" } }),
    ),
  );
  await w2.close();
  assertEquals(
    JSON.parse(new TextDecoder().decode((await none.output()).stdout))
      .specification,
    { purpose: "x" },
  );
});

// Each refusal the builder can meet has a row saying what unblocks it.
Deno.test("package: the skill's error tables cover the agreed-spec and digest refusals", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const rows = skill.split("\n").filter((l) => l.startsWith("| `"));
  // Step 3 and revise say it in a sentence; step 5 has a table.
  assertEquals(
    skill.split("`is not the specification agreed`").length - 1,
    2,
    "step 3 and revise each name the agreed-spec refusal",
  );
  for (
    const message of [
      "has changed since it was approved",
      "specDigest must be",
    ]
  ) {
    assertEquals(
      rows.some((r) => r.includes(message)),
      true,
      `no error-table row for "${message}"`,
    );
  }
  // A URL spec is saved to a file first, and $(cat) drops the last newline.
  assertStringIncludes(skill, "curl -fsSL URL -o");
  assertEquals(skill.includes('"spec=$(cat spec.json)"'), false);
});

Deno.test("package: the README takes an inline spec's digest from the text it passes", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  assertEquals(readme.includes('"spec=$(cat spec.json)"'), false);
  assertStringIncludes(readme, 'printf %s "$S" | sha256sum');
  // macOS's interactive zsh doesn't take "# ..." after a command, and the
  // digest must be of the file the build reads.
  for (const line of readme.split("\n")) {
    if (line.includes("sha256sum")) {
      assertEquals(/\S\s+#/.test(line), false, line);
    }
  }
  assertStringIncludes(readme, "sha256sum $HOME/specs/spec.json");
  assertStringIncludes(readme, "S=$(cat $HOME/specs/spec.json)");
});

// The app spec keeps agreed text as it is (purpose, title, out of scope,
// recipe phrases and answers), and step 5 pushes it before step 9 looks, so
// the skill checks it for an email before anything is committed.
Deno.test("package: the app spec is checked for an email before it is committed", async () => {
  const raw = await Deno.readTextFile(SKILL);
  const skill = raw.replace(/\s+/g, " ");
  for (const field of ["purpose", "title", "recipe answers"]) {
    assertStringIncludes(skill, field);
  }
  const scan = /\njq -r '(\[\.\. \| strings[^']*)' SP\/app-spec\.json/.exec(raw)
    ?.[1];
  assertEquals(typeof scan, "string", "step 3's email scan");
  assertStringIncludes(raw, `jq -r '${scan}' W/spec/app-spec.json`);
  const out = await new Deno.Command("jq", {
    args: ["-r", scan!],
    stdin: "piped",
    stdout: "piped",
  }).spawn();
  const w = out.stdin.getWriter();
  await w.write(new TextEncoder().encode(JSON.stringify({
    title: "Stock count",
    specification: {
      purpose: "Send the list to ops@acme.co.uk",
      outOfScope: ["Uses npm:zod@3.22.4 and react@18.x"],
      recipe: { examples: [{ phrase: "x", answer: "Ask jo@acme.co.uk" }] },
    },
  })));
  await w.close();
  const lines = new TextDecoder().decode((await out.output()).stdout).trim()
    .split("\n");
  assertEquals(lines, ["Ask jo@acme.co.uk", "Send the list to ops@acme.co.uk"]);
});

// The copy in the app repo has its emails hidden, so a proposal made from it
// would send "(email hidden)" back as the agreed text.
Deno.test("package: a revision is proposed from the export, not the app repo's copy", async () => {
  const skill = (await Deno.readTextFile(SKILL)).replace(/\s+/g, " ");
  const at = skill.indexOf("### Proposing a revision from the build side");
  const rest = skill.slice(at + 4);
  const end = rest.search(/ #{2,3} /);
  const section = end < 0 ? rest : rest.slice(0, end);
  assertEquals(section.includes("edit `W/spec/outcome-spec.vN.json`"), false);
  assertStringIncludes(section, "SP/outcome-spec.latest.json");
  assertStringIncludes(section, "(email hidden)");
});

// The operator merges the PRs the Factory opens once their CI passes: the
// builder merges the app's PR after the release, never before it.
Deno.test("package: the skill merges the PR once its CI passes, after the release", async () => {
  const skill = (await Deno.readTextFile(SKILL)).replace(/\s+/g, " ");
  assertEquals(skill.includes("Never merge the PR; the user does."), false);
  assertEquals(skill.includes("the PR is open for the user to merge"), false);
  assertEquals(skill.includes("and never merge the PR."), false);
  const report = (await section("Step 13: Report")).replace(/\s+/g, " ");
  for (
    const want of [
      "gh pr merge",
      "--match-head-commit",
      "once its CI passes",
      "publish on merge",
    ]
  ) assertStringIncludes(report, want);
  const definition = (await Deno.readTextFile(
    new URL("docs/stagecraft/factory-build.yaml", ROOT),
  )).replace(/\s+/g, " ");
  assertEquals(definition.includes("the person merges the PR"), false);
});

// The skill's jq and the methods that write the same copy must agree, or a
// revision would show a change nobody made.
Deno.test("package: step 3's copy is the one revise and extend write, and names nobody the example does", async () => {
  const filter = /\njq '([^']*\(email hidden\)[^']*)' OUTCOME/.exec(
    await Deno.readTextFile(SKILL),
  )![1];
  const example = new URL(
    "docs/contracts/outcome-spec.v1.example.json",
    ROOT,
  );
  const spec = JSON.parse(await Deno.readTextFile(example));
  spec.specification.approvers = ["Priya Shah", "ann@x.io"];
  spec.request.initialDescription = "Tom Reyes asked";
  spec.request.currentProcess = "Rose counts the shelves by hand";
  // #233: an open question's asker is named by role in both.
  spec.openQuestions = ["Tom Reyes", "Priya Shah", "Sam Okafor"].map((
    askedBy,
  ) => ({ question: "Which day?", askedBy, askedAt: "2026-10-07T08:45:00Z" }));
  const file = await Deno.makeTempFile({ suffix: ".json" });
  try {
    await Deno.writeTextFile(file, JSON.stringify(spec));
    const out = await new Deno.Command("jq", { args: [filter, file] }).output();
    const copy = JSON.parse(new TextDecoder().decode(out.stdout));
    assertEquals(copy, withoutPeople(spec));
    assertEquals(
      copy.openQuestions.map((q: { askedBy: string }) => q.askedBy),
      ["Builder", "Owner", "Participant"],
    );
    assertEquals(
      [copy.request.initialDescription, copy.request.currentProcess],
      ["(on the request's page)", "(on the request's page)"],
    );
    assertEquals(parseOutcomeSpec(copy).ok, true);
    assertEquals(
      /Priya|Shah|Tom|Reyes|Sam|Okafor|@/.test(JSON.stringify(copy)),
      false,
    );
  } finally {
    await Deno.remove(file);
  }
});

// #233 review F2, F3: step 3's jq and withoutPeople name each asker the same
// way at the edges: an agreeing person who isn't a participant, padding on
// either name, one name listed twice, whitespace jq and JavaScript each trim
// differently, and an asker with no name.
Deno.test("package: step 3's copy and withoutPeople name each open question's asker alike", async () => {
  const filter = /\njq '([^']*\(email hidden\)[^']*)' OUTCOME/.exec(
    await Deno.readTextFile(SKILL),
  )![1];
  const example = JSON.parse(
    await Deno.readTextFile(
      new URL("docs/contracts/outcome-spec.v1.example.json", ROOT),
    ),
  );
  const asked = (names: unknown[]) =>
    names.map((askedBy) => ({ question: "Which day?", askedBy, askedAt: "t" }));
  const cases: Array<{
    why: string;
    edit: (s: typeof example) => void;
    roles: string[];
    problem?: string;
  }> = [{
    why: "the agreeing person isn't a participant",
    edit: (s) => {
      s.agreement.agreedBy = { name: "Dana Lee", email: "" };
      s.openQuestions = asked(["Dana Lee", "Priya Shah"]);
    },
    roles: ["Owner", "Owner"],
  }, {
    why: "the asker's name is padded",
    edit: (s) => {
      s.openQuestions = asked([" Tom Reyes\t", "\u00a0Priya Shah"]);
    },
    roles: ["Builder", "Owner"],
  }, {
    why: "a participant's name is padded",
    edit: (s) => {
      s.participants.push({
        role: "team_lead",
        name: "  Sam Okafor ",
        email: "",
      });
      s.openQuestions = asked(["Sam Okafor"]);
    },
    roles: ["Team lead"],
  }, {
    why: "one name is listed twice, with different roles",
    edit: (s) => {
      s.participants.push({ role: "reviewer", name: "Tom Reyes", email: "" });
      s.openQuestions = asked(["Tom Reyes"]);
    },
    roles: ["Builder"],
  }, {
    // Participants come first, in listed order, then the agreeing person.
    why: "a participant shares the agreeing person's name",
    edit: (s) => {
      s.agreement.agreedBy = { name: "Dana Lee", email: "" };
      s.participants.push({ role: "reviewer", name: "Dana Lee", email: "" });
      s.openQuestions = asked(["Dana Lee"]);
    },
    roles: ["Reviewer"],
  }, {
    // jq's \s takes U+0085 and not U+FEFF, where JavaScript's trim does
    // the opposite.
    why: "whitespace only one of jq and JavaScript trims",
    edit: (s) => {
      s.openQuestions = asked(["\ufeffTom Reyes", "Tom Reyes\u0085"]);
    },
    roles: ["Participant", "Builder"],
  }, {
    why: "an asker with no name, outside the contract",
    edit: (s) => {
      s.openQuestions = [
        { question: "Which day?", askedAt: "t" },
        ...asked([null]),
      ];
    },
    roles: ["Participant", "Participant"],
  }, {
    // #233 review G1: each such character at both ends of the name.
    why: "U+0085 and U+00A0 at both ends of an asker's name, and U+FEFF",
    edit: (s) => {
      s.openQuestions = asked([
        "\u0085\u00a0Tom Reyes\u00a0\u0085",
        "\ufeffTom Reyes\ufeff",
      ]);
    },
    roles: ["Builder", "Participant"],
  }, {
    // A participant's full name in text is trimmed the same way before it is
    // replaced: U+0085 is trimmed and the name replaced, and U+FEFF is kept,
    // so the name as written in text doesn't match.
    why: "a participant's name padded with whitespace only one side trims",
    edit: (s) => {
      s.participants.push(
        { role: "team_lead", name: "\u0085Sam Okafor\u0085", email: "" },
        { role: "reviewer", name: "\ufeffAnn Other", email: "" },
      );
      s.specification.problemStatement = "Sam Okafor and Ann Other count.";
    },
    roles: [],
    problem: "Team lead and Ann Other count.",
  }, {
    // A name is a full name when jq's \s finds whitespace in it.
    why: "a participant's name with U+0085 between its words",
    edit: (s) => {
      s.participants.push(
        { role: "team_lead", name: "Sam\u0085Okafor", email: "" },
      );
      s.specification.problemStatement = "Sam\u0085Okafor counts.";
    },
    roles: [],
    problem: "Team lead counts.",
  }];
  const file = await Deno.makeTempFile({ suffix: ".json" });
  try {
    for (const c of cases) {
      const spec = structuredClone(example);
      c.edit(spec);
      await Deno.writeTextFile(file, JSON.stringify(spec));
      const out = await new Deno.Command("jq", { args: [filter, file] })
        .output();
      assertEquals(out.success, true, c.why);
      const copy = JSON.parse(new TextDecoder().decode(out.stdout));
      assertEquals(
        copy.openQuestions.map((q: { askedBy: string }) => q.askedBy),
        c.roles,
        c.why,
      );
      if (c.problem !== undefined) {
        assertEquals(copy.specification.problemStatement, c.problem, c.why);
      }
      assertEquals(withoutPeople(spec), copy, c.why);
    }
  } finally {
    await Deno.remove(file);
  }
});

Deno.test("package: names are searched for before the first push, and a pushed branch can be cleaned", async () => {
  const five = await section("Step 5:");
  const order = ["SP/names.txt", "grep -rniE", "push -u origin draft/NAME"]
    .map((t) => five.indexOf(t));
  assertEquals(order.includes(-1), false, String(order));
  assertEquals(order, [...order].sort((a, b) => a - b));
  const nine = (await section("Step 9:")).replace(/\s+/g, " ");
  for (
    const want of [
      "### Rewriting a pushed branch",
      "Ask first",
      "--force-with-lease",
      "Never do this to `main`",
      "No new version or review round is needed for that",
      "':!spec'",
      // A force-push replaces the branch, not what GitHub may keep of it.
      "GitHub may still show the replaced commits",
      "a repo made afresh",
      // A detached checkout has no branch to push.
      "stay on the build's branch",
    ]
  ) assertStringIncludes(nine, want);
});

Deno.test("package: step 5's search finds a listed name however its words are joined", async () => {
  const five = await section("Step 5:");
  const script = five.match(/```bash\n((?:command )?grep -vE [\s\S]*?)```/)
    ?.[1];
  if (!script) throw new Error("step 5 has no search");
  const dir = await Deno.makeTempDir();
  try {
    await Deno.mkdir(`${dir}/SP`);
    await Deno.mkdir(`${dir}/W`);
    const search = async (names: string, text: string) => {
      await Deno.writeTextFile(`${dir}/SP/names.txt`, names);
      await Deno.writeTextFile(`${dir}/W/a.md`, text);
      const out = await new Deno.Command("sh", {
        // Claude Code's shell has a grep function of its own, which misses some
        // of these: the search must not use it.
        args: ["-c", `grep() { return 1; }\n${script}`],
        cwd: dir,
      }).output();
      assertEquals(new TextDecoder().decode(out.stderr), "");
      return new TextDecoder().decode(out.stdout).trim();
    };
    const list = "# people\n\nJo Bloggs\n@jobl\nA.C. (Me) Ltd\n_kaz_\n__\n";
    for (
      const text of [
        "by Jo Bloggs.",
        "see jo-bloggs/repo",
        "jo_bloggs",
        "jo.bloggs",
        "JoBloggs",
        "hi @jobl",
        "for A.C. (Me) Ltd now",
        // An underscore ends a name, as in step 9's check.
        "hi _kaz_",
        "kaz/repo",
        "_Jo Bloggs_",
        "jo_bloggs_notes.md",
      ]
    ) assertStringIncludes(await search(list, `${text}\n`), "a.md:1:", text);
    for (
      const text of ["Banjo Bloggs", "Jo Bloggson", "Jo and Bloggs", "kazoo"]
    ) {
      assertEquals(await search(list, `${text}\n`), "no names", text);
    }
    assertEquals(await search("# nobody\n", "Jo Bloggs\n"), "no names");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// MC-PF3 L3: step 4's check of GitHub's Initial commit hides only GitHub's
// own no-reply addresses, prints every other address by domain alone, and
// never prints an address that has no domain.
Deno.test("package: step 4's Initial-commit check hides only GitHub no-reply addresses", async () => {
  const four = await section("Step 4:");
  const script = four.match(
    /```bash\n(git -C APP log --format='%ae%n%ce'[\s\S]*?)```/,
  )?.[1];
  if (!script) throw new Error("step 4 has no Initial-commit check");
  const dir = await Deno.makeTempDir();
  // Only these, with no user or system git config, whatever the user's
  // environment sets (#241 N1).
  const isolated = {
    PATH: Deno.env.get("PATH") ?? "/usr/bin:/bin",
    HOME: dir,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  try {
    const git = async (args: string[], email = "") => {
      const out = await new Deno.Command("git", {
        args,
        cwd: `${dir}/APP`,
        clearEnv: true,
        env: {
          ...isolated,
          GIT_AUTHOR_NAME: "A",
          GIT_COMMITTER_NAME: "A",
          GIT_AUTHOR_EMAIL: email,
          GIT_COMMITTER_EMAIL: email,
        },
      }).output();
      assertEquals(out.code, 0, new TextDecoder().decode(out.stderr));
    };
    const check = async (emails: string[]) => {
      await Deno.remove(`${dir}/APP`, { recursive: true }).catch(() => {});
      await Deno.mkdir(`${dir}/APP`);
      await git(["init", "-q", "-b", "main"]);
      for (const email of emails) {
        await git(["commit", "-q", "--allow-empty", "-m", "c"], email);
      }
      await git(["update-ref", "refs/remotes/origin/main", "HEAD"]);
      const out = await new Deno.Command("sh", {
        args: ["-c", script],
        cwd: dir,
        clearEnv: true,
        env: isolated,
      }).output();
      assertEquals(new TextDecoder().decode(out.stderr), "");
      return new TextDecoder().decode(out.stdout).trim();
    };
    assertEquals(
      await check(["123+jo@users.noreply.github.com", "noreply@github.com"]),
      "",
    );
    const shown = await check([
      "jo@noreply.example.com",
      "noreply@acme.test",
      "123+jo@users.noreply.github.com.evil.test",
      "jobloggs",
    ]);
    for (
      const want of [
        "…@noreply.example.com",
        "…@acme.test",
        "…@users.noreply.github.com.evil.test",
        "an address with no domain",
      ]
    ) assertStringIncludes(shown, want);
    assertEquals(shown.includes("jobloggs"), false, shown);
    assertEquals(shown.includes("jo@"), false, shown);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// #144 (comment): on the `done` path the builder fills recipe.phrases by
// hand, so the skill says where they come from for a recipe matched by a
// pattern, and never to add one that wasn't checked.
Deno.test("the done path says which phrases go in recipe.phrases", async () => {
  const reuse = await section("Reusing an existing extension");
  const at = reuse.indexOf("### `done`");
  assertEquals(at >= 0, true);
  const done = reuse.slice(at, reuse.indexOf("\n### ", at + 1))
    .replace(/\s+/g, " ");
  for (
    const want of [
      "`recipe.phrases`",
      "`recipe.examples[].phrase`",
      "copied exactly as the outcome spec writes it",
      "`matched: true` with that recipe's `id`",
      "including a recipe whose tag has only a `pattern`",
      "Never add a phrase that wasn't checked",
      "Capture won't release on this result",
    ]
  ) assertStringIncludes(done, want);
});

// puddleworks-factory#228: an owner who ships by pushing the reviewed head to
// main, with no pull request.
Deno.test("package: the delivery setting is pr by default, or push, and nothing else", async () => {
  const BASE =
    '"org":"acme","template":"acme/app-template","collective":"@acme"';
  const read = (file: string | null, args = "{}") =>
    readSettings(file, args, ["bash"], "$DELIVERY");
  const none = await read(`{${BASE}}`);
  assertEquals(none.code, 0, none.stderr);
  assertEquals(none.stdout, "pr");
  for (const value of ["pr", "push"]) {
    const got = await read(`{"delivery":"${value}",${BASE}}`);
    assertEquals(got.code, 0, got.stderr);
    assertEquals(got.stdout, value);
  }
  const arg = await read(`{"delivery":"pr",${BASE}}`, '{"delivery":"push"}');
  assertEquals(arg.stdout, "push", "the argument wins");
  for (const bad of ['"merge"', '"PR"', '["push"]', "null"]) {
    const got = await read(`{"delivery":${bad},${BASE}}`);
    assertEquals(got.code === 0, false, `${bad}: ${got.stdout}`);
    assertEquals(got.stdout, "", bad);
    assertStringIncludes(got.stderr, "delivery pr or push", bad);
  }
  const settings = await section("Settings");
  assertEquals(
    /^\| `delivery` +\| `pr` +\|.*`push`/m.test(settings),
    true,
    "a Settings row for delivery",
  );
  assertStringIncludes(settings.replace(/\s+/g, " "), "`$DELIVERY`");
});

Deno.test("package: with delivery push, step 11 fast-forwards main and step 13 merges nothing", async () => {
  const open = (await section("Step 11")).replace(/\s+/g, " ");
  for (
    const text of [
      "`DELIVERY` at `push`",
      "push origin HEAD:main",
      "pushedCommit=",
      "never force",
    ]
  ) assertStringIncludes(open, text);
  const report = (await section("Step 13")).replace(/\s+/g, " ");
  assertStringIncludes(report, "`DELIVERY` at `push`");
  assertStringIncludes(report, "merge-base --is-ancestor");
  assertStringIncludes(report, "pushedCommit=");
  // The after-publish acceptance commit has no PR to go to under push (#228).
  const publish = (await section("Step 12")).split(/\n\n/).map((p) =>
    p.replace(/\s+/g, " ")
  ).find((p) => p.includes("commit RQ/acceptance.json"));
  assertStringIncludes(publish ?? "", "`DELIVERY` at `push`");
  // Review E1: the fast-forward checks it adds only the acceptance file.
  const block =
    (await section("Step 12")).split("```").find((b) =>
      b.includes("HEAD^") && b.includes("push origin HEAD:main")
    ) ?? "";
  assertStringIncludes(
    block,
    'git -C W rev-parse HEAD^)" = "$(git -C W rev-parse origin/main)',
  );
  assertStringIncludes(
    block,
    'git -C W diff --name-only origin/main HEAD)" = "RQ/acceptance.json"',
  );
  // A line ending in a backslash goes on in the next.
  const lines = block.replace(/\\\n/g, " ").split("\n").map((l) => l.trim())
    .filter((l) => l && l !== "bash");
  assertEquals(lines.at(-1), "git -C W push origin HEAD:main");
  // Y331: one commit, so a merge can't bring an unreviewed parent along.
  assertStringIncludes(
    block,
    '[ "$(git -C W rev-list --count origin/main..HEAD)" = 1 ] &&',
  );
  assertEquals(
    lines.slice(0, -1).every((l) => l.endsWith("&&")),
    true,
    "every check is chained to the push",
  );
});

// Review E1 and Y331: run Step 12's push-delivery block on real repos. Only a
// single commit on origin/main that changes only the acceptance file lands.
Deno.test("package: with delivery push, step 12 lands only an acceptance-only commit on main, in bash", async () => {
  const step = await section("Step 12");
  const block = (step.split("```").find((b) => b.includes("HEAD^")) ?? "")
    .replace(/^bash\n/, "").replaceAll("RQ/", "spec/requests/7/");
  assertStringIncludes(block, "push origin HEAD:main");
  // swamp's pushCheck is faked to pass: its own tests are in draft_test.ts.
  const bin = await Deno.makeTempDir();
  await Deno.writeTextFile(
    `${bin}/swamp`,
    `#!/bin/sh\necho '{"status":"succeeded"}'\n`,
  );
  await Deno.chmod(`${bin}/swamp`, 0o755);
  // Without the user's or the system's git config, so none of their hooks
  // run (#241).
  const env = { ...GIT_ENV, PATH: `${bin}:${Deno.env.get("PATH")}` };
  const dec = new TextDecoder();
  const git = async (cwd: string, ...args: string[]) =>
    dec.decode(
      (await new Deno.Command("git", { args, cwd, clearEnv: true, env })
        .output())
        .stdout,
    ).trim();
  const accept = "spec/requests/7/acceptance.json";
  const acceptanceOnly = async (w: string) => {
    await Deno.writeTextFile(`${w}/${accept}`, "{}\n");
    await git(w, "add", "-A");
    await git(w, "commit", "-qm", "acceptance");
  };
  const cases: Array<
    [string, (w: string) => Promise<void>, boolean, string?]
  > = [
    ["acceptance only", acceptanceOnly, true],
    // cbfc6d1 review F1: never for an Amp project.
    [
      "acceptance only, to an Amp project",
      acceptanceOnly,
      false,
      "https://ampcode.com/@acme/app",
    ],
    ["an unreviewed commit, then the acceptance commit", async (w) => {
      await Deno.writeTextFile(`${w}/mod.ts`, "b\n");
      await git(w, "commit", "-qam", "unreviewed");
      await Deno.writeTextFile(`${w}/${accept}`, "{}\n");
      await git(w, "add", "-A");
      await git(w, "commit", "-qm", "acceptance");
    }, false],
    ["one commit changing mod.ts too", async (w) => {
      await Deno.writeTextFile(`${w}/mod.ts`, "c\n");
      await Deno.writeTextFile(`${w}/${accept}`, "{}\n");
      await git(w, "add", "-A");
      await git(w, "commit", "-qm", "mixed");
    }, false],
    ["a hand-built merge with an unreviewed second parent", async (w) => {
      const base = await git(w, "rev-parse", "HEAD");
      await Deno.writeTextFile(`${w}/mod.ts`, "d\n");
      await git(w, "commit", "-qam", "unreviewed");
      const side = await git(w, "rev-parse", "HEAD");
      await git(w, "reset", "-q", "--hard", base);
      await Deno.writeTextFile(`${w}/${accept}`, "{}\n");
      await git(w, "add", "-A");
      const tree = await git(w, "write-tree");
      const merge = await git(
        w,
        "commit-tree",
        tree,
        "-p",
        base,
        "-p",
        side,
        "-m",
        "merge",
      );
      await git(w, "reset", "-q", "--hard", merge);
    }, false],
  ];
  for (const [name, make, lands, repo] of cases) {
    const dir = await Deno.makeTempDir();
    try {
      await git(dir, "init", "-q", "--bare", "-b", "main", "o");
      await git(dir, "clone", "-q", "o", "W");
      const w = `${dir}/W`;
      await Deno.mkdir(`${w}/spec/requests/7`, { recursive: true });
      await Deno.writeTextFile(`${w}/mod.ts`, "a\n");
      await git(w, "add", "-A");
      await git(w, "commit", "-qm", "base");
      await git(w, "push", "-q", "origin", "HEAD:main");
      const before = await git(`${dir}/o`, "rev-parse", "main");
      await make(w);
      const head = await git(w, "rev-parse", "HEAD");
      const out = await new Deno.Command("bash", {
        // The agent writes REPO in; nothing sets it in the shell.
        args: [
          "-c",
          block.replace(
            'case "REPO"',
            `case "${repo ?? "https://github.com/acme/app"}"`,
          ),
        ],
        cwd: dir,
        clearEnv: true,
        env,
        stdout: "null",
        stderr: "null",
      }).output();
      const main = await git(`${dir}/o`, "rev-parse", "main");
      assertEquals(
        [out.code === 0, main],
        [lands, lands ? head : before],
        name,
      );
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  }
  await Deno.remove(bin, { recursive: true });
});

Deno.test("package: the pr stage records a push or a pull request, and the gates take either", async () => {
  const { stage, prompt } = await stagecraft();
  const pr = stage("pr") as unknown as {
    evidence: Array<{ name: string; schema: { required: string[] } }>;
    artifacts: Array<
      {
        name: string;
        schema: { required: string[]; properties: Record<string, unknown> };
      }
    >;
    transitions: Array<
      {
        name: string;
        gates: Array<{ type: string; config: Record<string, unknown> }>;
      }
    >;
  };
  const push = pr.evidence.find((e) => e.name === "push");
  assertEquals(push?.schema.required.sort(), [
    "branch",
    "commit",
    "head",
    "url",
  ]);
  const request = pr.artifacts.find((a) => a.name === "publish-request")!;
  assertEquals(request.schema.required.includes("pullRequest"), false);
  assertEquals("pushedCommit" in request.schema.properties, true);
  const approved = pr.transitions.find((t) => t.name === "approved")!;
  assertEquals(
    approved.gates.some((g) =>
      g.type === "evidence-recorded" && g.config.name === "pull-request"
    ),
    false,
    "a pull request is not required",
  );
  const gates = JSON.stringify(approved.gates);
  assertStringIncludes(gates, '\\"push\\" in evidence');
  assertStringIncludes(gates, "pushedCommit");
  assertStringIncludes(prompt("pr"), "delivery is push");
  assertStringIncludes(prompt("pre-publish"), "main");
});

// cbfc6d1 review F1, F3 and F4 (M8, M9): Factory never pushes to an Amp
// project. Every push the skill makes is stopped unless REPO is on GitHub,
// and checked with pushCheck against Git's effective push URL first.
Deno.test("package: every push the skill makes is held to GitHub and checked with pushCheck first", async () => {
  const skill = await Deno.readTextFile(SKILL);
  // REPO is a placeholder the agent writes in, as it does W and NAME: shell
  // variables don't last between Bash calls (cbfc6d1 delta G1).
  const guard =
    'case "REPO" in https://github.com/*) ;; *) echo "not GitHub: a person pushes (step 5)" >&2; false ;; esac &&';
  assertEquals(
    skill.includes("$REPO"),
    false,
    "no block reads a $REPO variable",
  );
  for (
    const [repo, code] of [
      ["https://github.com/acme/app", 0],
      ["https://ampcode.com/@acme/app", 1],
      // Left unfilled, the placeholder stops the push.
      ["REPO", 1],
    ] as const
  ) {
    const out = await new Deno.Command("bash", {
      args: ["-c", `${guard.replace('"REPO"', `"${repo}"`)} true`],
      clearEnv: true,
      env: { PATH: "/usr/bin:/bin" },
      stdout: "null",
      stderr: "null",
    }).output();
    assertEquals(out.code, code, repo);
  }
  const blocks = [...skill.matchAll(/```bash\n([\s\S]*?)```/g)]
    .map((m) => m[1])
    .filter((b) => /git -C W push\b/.test(b));
  assertEquals(blocks.length, 5);
  for (const block of blocks) {
    const push = block.search(/git -C W push\b/);
    const at = block.indexOf(guard);
    const check = block.indexOf("pushCheck");
    assertEquals(at >= 0 && at < push, true, block);
    assertEquals(check > at && check < push, true, block);
    assertStringIncludes(
      block.slice(check, push),
      '--input destination="$(git -C W remote get-url --push --all origin)"',
    );
    assertStringIncludes(block.slice(check, push), "= succeeded ] &&");
  }
  const flat = skill.replace(/\s+/g, " ");
  assertStringIncludes(flat, "**Never push to an Amp project yourself**");
  assertStringIncludes(
    flat,
    "With `DELIVERY` at `push`, on a GitHub repo and never for an Amp project, there is no PR",
  );
  assertStringIncludes(
    flat,
    "`git -C W push origin PUSH_HEAD:refs/heads/draft/NAME`",
  );
  // The commit is written in too, not kept in $H between Bash calls, and
  // step 4's force push to a new repo's main is guarded like the rest.
  assertEquals(/\$H\b/.test(skill), false, "no command reads $H");
  assertStringIncludes(
    flat,
    `${guard} git -C APP push --force-with-lease origin HEAD:main`,
  );
  type Gate = { type: string; config: { expr?: string; message?: string } };
  const { definition } = parse(
    await Deno.readTextFile(
      new URL("docs/stagecraft/factory-build.yaml", ROOT),
    ),
  ) as {
    definition: {
      stages: Array<{ transitions?: Array<{ name: string; gates?: Gate[] }> }>;
    };
  };
  const approved = definition.stages.flatMap((s) => s.transitions ?? [])
    .filter((t) => t.name === "approved");
  assertEquals(approved.length, 1);
  const hold = approved[0].gates!.find((g) =>
    g.config.message?.startsWith("a push to a non-GitHub host is held")
  )!;
  assertEquals(hold.type, "cel");
  assertEquals(
    hold.config.expr!.trim(),
    '"target" in evidence && evidence["target"].payload.repository.startsWith("https://github.com/")',
  );
});
