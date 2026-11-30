/**
 * The published package ships the README but not the rest of the repo, so
 * what the README points at must be shipped too, or be an absolute URL.
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { parse } from "jsr:@std/yaml@1.0.12";
import { model as draftModel } from "./draft.ts";
import { model as webModel } from "./web.ts";

const ROOT = new URL("../../", import.meta.url);

// An instance only moves to a new behavior version through an upgrade entry,
// and swamp warns at publish about a behavior that has none.
Deno.test("package: each behavior is at the manifest's version, with an upgrade to it", async () => {
  const { version } = parse(
    await Deno.readTextFile(new URL("manifest.yaml", ROOT)),
  ) as { version: string };
  for (const model of [draftModel, webModel]) {
    assertEquals(model.version, version, model.type);
    assertEquals(model.upgrades.at(-1)?.toVersion, version, model.type);
    const old = { draft: "kept" };
    assertEquals(model.upgrades.at(-1)?.upgradeAttributes(old), old);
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
      '{"worktrees":"orca"}',
      '{"worktrees":"git"}',
      '{"worktrees":"banana"}',
      '{"worktrees":5}',
    ]
  ) {
    const got = await readSettings(file);
    assertEquals(got.code, 0, got.stderr);
    assertEquals(
      got.stdout,
      "puddle-works|puddle-works/puddle-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@puddleworks",
    );
  }
});

const SKILL = new URL(".claude/skills/factory-build/SKILL.md", ROOT);
const SETTINGS_KEYS = ["org", "template", "secrets", "collective"];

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
  assertEquals(/puddle-works/.test(rest), false, "a literal org or template");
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
  for (
    const d of [
      "puddle-works/puddle-template",
      "SWAMP_API_KEY",
      "SWAMP_SIGNIN_TOKEN",
      "@puddleworks",
    ]
  ) assertEquals(settings.includes(d), true, `default ${d}`);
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
  show = "$ORG|$TEMPLATE|$SECRETS|$COLLECTIVE",
) {
  const dir = await Deno.makeTempDir({ prefix: "factory-settings-" });
  try {
    if (file !== null) {
      await Deno.writeTextFile(`${dir}/factory-build.json`, file);
    }
    const block = (await settingsBlock()).replace("O='{}'", `O='${args}'`);
    const script = `${block}
echo "${show}"`;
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
  const none = await readSettings(null);
  assertEquals(none.code, 0, none.stderr);
  assertEquals(
    none.stdout,
    "puddle-works|puddle-works/puddle-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@puddleworks",
  );
  const set = await readSettings(
    '{"org":"acme","secrets":["ONE"],"collective":"@acme"}',
  );
  assertEquals(set.code, 0, set.stderr);
  assertEquals(
    set.stdout,
    "acme|puddle-works/puddle-template|ONE|@acme",
  );
  const noSecrets = await readSettings('{"secrets":[]}');
  assertEquals(noSecrets.code, 0, noSecrets.stderr);
  assertEquals(
    noSecrets.stdout,
    "puddle-works|puddle-works/puddle-template||@puddleworks",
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
  const file = '{"org":"filed","collective":"@filed"}';
  const got = await readSettings(file, '{"org":"acme"}');
  assertEquals(got.code, 0, got.stderr);
  assertEquals(
    got.stdout,
    "acme|puddle-works/puddle-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@filed",
  );
  const skill = await Deno.readTextFile(SKILL);
  assertEquals(skill.includes("O='{}'"), true, "the arguments line");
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

/** What the skill's secret grant asks of gh in this shell, after its settings block. */
async function grantCalls(shell: string[], secrets: string[]) {
  const skill = await Deno.readTextFile(SKILL);
  const at = skill.indexOf('if [ -n "$SECRETS" ]; then');
  const grant = skill.slice(at, skill.indexOf("\nfi\n", at) + "\nfi".length);
  const dir = await Deno.makeTempDir({ prefix: "factory-grant-" });
  try {
    await Deno.writeTextFile(
      `${dir}/factory-build.json`,
      JSON.stringify({ secrets }),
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

Deno.test("package: a shell that isn't installed is only skipped", async () => {
  assertEquals(await hasShell("no-such-shell"), false);
  assertEquals(await hasShell("bash"), true);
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
  const there = await readSettings("{}");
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
      '{"org":"acme","note":"one\\ntwo \\\\ three"}',
      "{}",
      shell,
    );
    assertEquals(got.code, 0, got.stderr);
    assertEquals(
      got.stdout,
      "acme|puddle-works/puddle-template|SWAMP_API_KEY SWAMP_SIGNIN_TOKEN|@puddleworks",
    );
    const bad = await readSettings('{"engine":"banana"}', "{}", shell);
    assertEquals(bad.code === 0, false, bad.stdout);
    assertEquals(bad.stdout, "", shell[0]);
  });
}

Deno.test("package: the skill says its settings don't last between Bash calls", async () => {
  const skill = await Deno.readTextFile(SKILL);
  assertEquals(skill.replace(/\s+/g, " ").includes("every Bash call"), true);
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

// What the draft writes, and what the docs say it writes, must not drift apart.
Deno.test("package: the README and skill say the draft adds a ci.yml and keeps an existing one", async () => {
  const flat = async (path: string) =>
    (await Deno.readTextFile(new URL(path, ROOT))).replace(/\s+/g, " ");
  const readme = await flat("README.md");
  const skill = await flat(".claude/skills/factory-build/SKILL.md");
  assertEquals(
    readme.includes(
      "An existing `LICENSE` or `.github/workflows/ci.yml` is kept",
    ),
    true,
    "README",
  );
  assertEquals(
    skill.includes(
      "`LICENSE` and `.github/workflows/ci.yml` (the template's are kept)",
    ),
    true,
    "SKILL.md",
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

Deno.test("package: every model create sets typeScope, since it names the app's collective", async () => {
  const readme = await Deno.readTextFile(new URL("README.md", ROOT));
  const skill = await Deno.readTextFile(
    new URL(".claude/skills/factory-build/SKILL.md", ROOT),
  );
  const creates = (text: string) =>
    text.split("\n").filter((l) => l.includes("swamp model create"));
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
    readme.includes("collective") && readme.includes("defaults to"),
    true,
    "README says what typeScope is and what it defaults to",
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

Deno.test("package: the settings block sets $ENGINE, steps unless the file or the arguments say stagecraft", async () => {
  const engine = (file: string | null, args = "{}") =>
    readSettings(file, args, ["bash"], "$ENGINE");
  assertEquals((await engine(null)).stdout, "steps");
  assertEquals((await engine('{"engine":"stagecraft"}')).stdout, "stagecraft");
  assertEquals(
    (await engine('{"engine":"stagecraft"}', '{"engine":"steps"}')).stdout,
    "steps",
  );
  assertEquals((await engine('{"engine":"banana"}')).code === 0, false);
});

/** Git with no user or system config, so a signing or hook setting can't change a test. */
const GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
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
 * the folder it is in and the origin. Returns the block's exit code and last
 * line, and the clone.
 */
async function draftWorktree(
  shell: string[],
  remoteDraft: boolean,
  before: (app: string, base: string, origin: string) => Promise<void> =
    async () => {},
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
  await before(app, base, origin);
  const out = await new Deno.Command(shell[0], {
    args: [...shell.slice(1), "-c", block],
    cwd: "/",
    stdout: "piped",
    stderr: "piped",
    env: GIT_ENV,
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
Deno.test("package: step 3's copy of the outcome spec blanks every email, approvers included", async () => {
  const skill = await Deno.readTextFile(SKILL);
  const filter = /\njq '(\.agreement\.agreedBy\.email[^']*)' OUTCOME/.exec(
    skill,
  )
    ?.[1];
  assertEquals(typeof filter, "string", "step 3's jq copy");
  const spec = {
    agreement: { agreedBy: { name: "Priya Shah", email: "priya@acme.co.uk" } },
    participants: [{ name: "Tom Reyes", email: "tom@acme.co.uk" }],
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
  // A version pin is not an email.
  assertEquals(JSON.parse(text).specification.constraints, [
    "Uses npm:zod@3.22.4, react@18.x, node@v18.x and @swamp/git@2026.1.1",
  ]);
  assertEquals(
    JSON.parse(text).request.initialDescription,
    "Ask (email hidden) first.",
  );
  assertEquals(JSON.parse(text).specification.approvers, [
    "Priya Shah",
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
  // A URL spec can't be read by sha256sum, and $(cat) drops the last newline.
  assertStringIncludes(skill, "curl -fsSL URL | sha256sum");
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
