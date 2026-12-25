/**
 * Tests for the @puddleworks/puddleworks-factory/draft model type.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/draft_test.ts
 *
 * The acceptance tests write a rendered draft to a temp directory and run
 * `deno check` and `deno test` on it, so they need --allow-run.
 *
 * @module
 */
import {
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from "jsr:@std/assert@1.0.19";
import { stub } from "jsr:@std/testing@1.0.21/mock";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import {
  CLAUDE_BEGIN,
  CLAUDE_END,
  guarded,
  io,
  model,
  placeSection,
  renderDraft,
} from "./draft.ts";
import { parseAppDefinition } from "../contracts/app_definition_v1.ts";
import { parseFactoryProfile } from "../contracts/factory_profile_v1.ts";
import type { AppSpec } from "../contracts/app_spec_v1.ts";
import { skeletonLeftovers } from "../lib/readiness.ts";
import { scanFile } from "../lib/visibility.ts";
import { realGit } from "../lib/git.ts";
import {
  appCheckout,
  approved,
  gitCheckout,
  gitIn,
  testGit,
} from "../lib/target_testing.ts";

const EXAMPLE_TEXT = await Deno.readTextFile(
  new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
);

/** The documented example: a spec with no request behind it. */
const OBSIDIAN: AppSpec = JSON.parse(EXAMPLE_TEXT);
const OBSIDIAN_SPEC = OBSIDIAN.specification;

/** Every input type, a required input, a secret, and text that needs escaping. */
const AWKWARD: AppSpec = {
  apiVersion: "puddleworks.dev/app-spec/v1",
  kind: "AppSpec",
  name: "ticket-filer",
  title: 'File a "ticket" */ with ${{ odd }} text',
  specification: {
    purpose: 'Files one ticket. Says "hi" and closes */ comments.\nTwo lines.',
    inputs: [
      {
        name: "summary",
        type: "string",
        description: 'The "summary"',
        required: true,
      },
      {
        name: "priority",
        type: "integer",
        description: "1 to 5",
        required: true,
      },
      {
        name: "weight",
        type: "number",
        description: "Weight",
        required: false,
        default: 0.5,
      },
      {
        name: "urgent",
        type: "boolean",
        description: "Urgent?",
        required: false,
        default: false,
      },
      {
        name: "label",
        type: "string",
        description: "Label",
        required: false,
        default: 'it\'s "x"',
      },
    ],
    output: "The new ticket's id.",
    outOfScope: ["Closing tickets */"],
    settings: [
      { name: "apiToken", description: "Ticket API token", sensitive: true },
      { name: "baseUrl", description: "Ticket API base URL", sensitive: false },
    ],
    recordedBy: "bob@example.com",
    recordedAt: "2026-10-06T10:00:00.000Z",
  },
  delivery: { method: "packaged_script" },
};

const DRAFTABLE_METHODS = [
  "workflow_form",
  "scheduled_workflow",
  "packaged_script",
] as const;

const REPO = "https://github.com/example/obsidian-puddle-scanner";

const FIXED = {
  now: new Date("2026-10-06T12:00:00Z"),
  uuid: "00000000-0000-4000-8000-000000000111",
  repository: REPO,
  typeScope: "@puddleworks",
};

type Opts = { typeScope?: string; visibility?: "public" | "private" };

function fileMap(spec: AppSpec, opts: Opts = {}): Map<string, string> {
  return new Map(
    renderDraft(spec, { ...FIXED, ...opts }).map((f) => [f.path, f.content]),
  );
}

// deno-lint-ignore no-explicit-any
function workflowOf(spec: AppSpec, path: string, opts: Opts = {}): any {
  return parseYaml(fileMap(spec, opts).get(path)!);
}

// ---------------------------------------------------------------------------
// renderDraft — pure rendering
// ---------------------------------------------------------------------------

// One repo per app: the manifest, README, LICENSE and CLAUDE.md sit at the
// repo root, beside extensions/models/ and workflows/.
Deno.test("render: produces the extension, its tests, the workflow and the app docs at the repo root", () => {
  assertEquals([...fileMap(OBSIDIAN).keys()].sort(), [
    ".github/workflows/ci.yml",
    ".gitignore",
    "CLAUDE.md",
    "LICENSE",
    "README.md",
    "extensions/models/obsidian_puddle_scanner.ts",
    "extensions/models/obsidian_puddle_scanner_test.ts",
    "manifest.yaml",
    "obsidian-puddle-scanner.app-definition.json",
    "spec/factory.json",
    "workflows/workflow-obsidian-scan.yaml",
  ]);
});

Deno.test("render: a non-GitHub app uses a local test contract instead of GitHub Actions", () => {
  const files = new Map(
    renderDraft(OBSIDIAN, {
      ...FIXED,
      repository: "https://ampcode.com/@puddleworks/behavior-upgrade-check",
    }).map((file) => [file.path, file.content]),
  );
  assertEquals(files.has(".github/workflows/ci.yml"), false);
  assertEquals(JSON.parse(files.get("factory-test.json")!), {
    testPermissions: [],
  });
  assertStringIncludes(files.get("manifest.yaml")!, "  - factory-test.json");
  assertStringIncludes(files.get("README.md")!, "factory-test.json");
  assertStringIncludes(files.get("CLAUDE.md")!, "factory-test.json");
});

// #232: the app's CLAUDE.md section points to the profile, not repeating it.
Deno.test("render: the CLAUDE.md section points the builder to spec/factory.json", () => {
  const claude = fileMap(OBSIDIAN).get("CLAUDE.md")!.replace(/\s+/g, " ");
  assertStringIncludes(claude, "## Builder profile");
  assertStringIncludes(
    claude,
    "`spec/factory.json` is this app's builder profile",
  ); // Review F3: below the paragraph on a web UI, so that stays under
  // Finishing the draft.
  assertEquals(
    claude.indexOf("A web UI is Preact") < claude.indexOf("## Builder profile"),
    true,
  );
});

// #232, Y336: a starter builder profile, for the builder to complete. It
// serves the request ids render is given, and none when it is given none.
Deno.test("render: writes a starter spec/factory.json that parses, kept when there is one", () => {
  const file = renderDraft(OBSIDIAN, FIXED).find((f) =>
    f.path === "spec/factory.json"
  )!;
  assertEquals(file.existing, "keep");
  const parsed = parseFactoryProfile(JSON.parse(file.content));
  assertEquals(parsed.ok, true, parsed.ok ? "" : parsed.problems.join("\n"));
  if (!parsed.ok) return;
  const p = parsed.profile;
  assertEquals(p.extension, "@puddleworks/obsidian-puddle-scanner");
  assertEquals(
    p.methods[0].model,
    "extensions/models/obsidian_puddle_scanner.ts",
  );
  assertEquals(p.methods[0].workflow, "workflows/workflow-obsidian-scan.yaml");
  assertEquals(p.methods[0].serves, []);
  assertEquals(
    p.newMethods.tests,
    "extensions/models/obsidian_puddle_scanner_test.ts",
  );
  const served = renderDraft(OBSIDIAN, { ...FIXED, serves: ["r-1"] }).find((
    f,
  ) => f.path === "spec/factory.json")!;
  assertEquals(JSON.parse(served.content).methods[0].serves, ["r-1"]);
});

// ADR-004 item 1: a desk that pulls the package learns its settings from it.
Deno.test("render: the app definition lists every setting, and the extension and workflow", () => {
  const spec = structuredClone(OBSIDIAN);
  spec.specification.settings = [
    ...(spec.specification.settings ?? []),
    { name: "apiToken", description: "Token for the sync.", sensitive: true },
  ];
  const text = fileMap(spec).get(
    "obsidian-puddle-scanner.app-definition.json",
  )!;
  const parsed = parseAppDefinition(JSON.parse(text));
  assertEquals(parsed.ok, true, text);
  assertEquals(JSON.parse(text), {
    apiVersion: "puddleworks.dev/app-definition/v1",
    kind: "AppDefinition",
    extension: "@puddleworks/obsidian-puddle-scanner",
    workflow: "@puddleworks/obsidian-scan",
    settings: [
      {
        name: "vaultPath",
        description:
          "Absolute path of the Obsidian vault on the machine that runs the app.",
        sensitive: false,
      },
      { name: "apiToken", description: "Token for the sync.", sensitive: true },
    ],
  });
  const { settings: _s, ...none } = spec.specification;
  const empty = JSON.parse(
    fileMap({ ...spec, specification: none }).get(
      "obsidian-puddle-scanner.app-definition.json",
    )!,
  );
  assertEquals(empty.settings, []);
});

Deno.test("render: workflow is named <collective>/<entry point> so the package can carry it", () => {
  const wf = workflowOf(OBSIDIAN, "workflows/workflow-obsidian-scan.yaml");
  assertEquals(wf.name, "@puddleworks/obsidian-scan");
  assertEquals(wf.id, FIXED.uuid);
  assertEquals(wf.tags.puddle, "true");
});

// The app repo's `make guardrails-check` fails any workflow without run limits
// in its tags: maxReruns a quoted 3 to 10, maxWallClock a duration up to 24h.
Deno.test("render: workflow carries the run limits the app repo's guardrails check needs", () => {
  const wf = workflowOf(OBSIDIAN, "workflows/workflow-obsidian-scan.yaml");
  assertEquals(wf.tags, {
    puddle: "true",
    maxReruns: "5",
    maxWallClock: "30m",
  });
});

Deno.test("render: without an entry point the workflow takes the app name", () => {
  const wf = workflowOf(AWKWARD, "workflows/workflow-ticket-filer.yaml");
  assertEquals(wf.name, "@puddleworks/ticket-filer");
});

Deno.test("render: an entry point that already carries the collective is kept", () => {
  const input = {
    ...OBSIDIAN,
    delivery: {
      method: "workflow_form" as const,
      entryPointRef: "@puddleworks/obsidian-scan",
    },
  };
  const wf = workflowOf(input, "workflows/workflow-obsidian-scan.yaml");
  assertEquals(wf.name, "@puddleworks/obsidian-scan");
});

Deno.test("render: the workflow takes the type scope as its collective", () => {
  const wf = workflowOf(OBSIDIAN, "workflows/workflow-obsidian-scan.yaml", {
    typeScope: "@acme",
  });
  assertEquals(wf.name, "@acme/obsidian-scan");
});

Deno.test("render: refuses an entry point in another collective", () => {
  assertThrows(
    () =>
      renderDraft({
        ...OBSIDIAN,
        delivery: {
          method: "workflow_form",
          entryPointRef: "@other/obsidian-scan",
        },
      }, FIXED),
    Error,
    "@other/obsidian-scan",
  );
});

Deno.test("render: workflow inputs match the specification inputs exactly", () => {
  for (const input of [OBSIDIAN, AWKWARD]) {
    const ref = input.delivery.entryPointRef ?? input.name;
    const wf = workflowOf(input, `workflows/workflow-${ref}.yaml`);
    const spec = input.specification.inputs;
    assertEquals(Object.keys(wf.inputs.properties), spec.map((i) => i.name));
    for (const i of spec) {
      const prop = wf.inputs.properties[i.name];
      assertEquals(prop.type, i.type);
      assertEquals(prop.description, i.description);
      assertEquals(prop.default, i.default);
    }
    assertEquals(
      wf.inputs.required,
      spec.filter((i) => i.required).map((i) => i.name),
    );
  }
});

Deno.test("render: the workflow passes every input to the model's run method", () => {
  const wf = workflowOf(AWKWARD, "workflows/workflow-ticket-filer.yaml");
  const steps = wf.jobs[0].steps;
  assertEquals(steps.length, 1);
  assertEquals(steps[0].task.type, "model_method");
  // The workflow runs the <name>-model instance.
  assertEquals(steps[0].task.modelIdOrName, "ticket-filer-model");
  assertEquals(steps[0].task.methodName, "run");
  assertEquals(steps[0].task.inputs, {
    summary: "${{ inputs.summary }}",
    priority: "${{ inputs.priority }}",
    weight: "${{ inputs.weight }}",
    urgent: "${{ inputs.urgent }}",
    label: "${{ inputs.label }}",
  });
});

Deno.test("render: a workflow with no inputs still lists an empty required array", () => {
  const input = {
    ...OBSIDIAN,
    specification: { ...OBSIDIAN_SPEC, inputs: [] },
  };
  const wf = workflowOf(input, "workflows/workflow-obsidian-scan.yaml");
  assertEquals(wf.inputs.properties, {});
  assertEquals(wf.inputs.required, []);
  assertEquals(wf.jobs[0].steps[0].task.inputs, {});
});

// deno-lint-ignore no-explicit-any
function manifestOf(opts: Opts = {}): any {
  return parseYaml(fileMap(OBSIDIAN, opts).get("manifest.yaml")!);
}

Deno.test("render: the publish manifest points at the extension source", () => {
  const manifest = manifestOf();
  assertEquals(manifest.name, "@puddleworks/obsidian-puddle-scanner");
  assertEquals(manifest.version, "2026.10.06.1");
  // swamp refuses ".." in manifest paths; these resolve against
  // extensions/models/, workflows/ and the repo root.
  assertEquals(manifest.paths, undefined);
  assertEquals(manifest.models, ["obsidian_puddle_scanner.ts"]);
  assertEquals(manifest.workflows, ["workflow-obsidian-scan.yaml"]);
});

// A package can only be published publicly with a licence and a repository
// link the registry can check, so the draft carries both as generated.
Deno.test("render: the manifest names the licence and the repository, and ships the LICENSE", () => {
  const manifest = manifestOf();
  assertEquals(manifest.repository, REPO);
  assertEquals(manifest.license, "MIT");
  assertEquals(manifest.additionalFiles, [
    "README.md",
    "LICENSE",
    "obsidian-puddle-scanner.app-definition.json",
  ]);
});

// A repo not made from puddle-template has no CI, and the README tells the
// builder to set visibility in ci.yml: the draft gives it one.
Deno.test("render: ci.yml tests the app and dry-runs the publish with the manifest's visibility", () => {
  for (const visibility of [undefined, "public", "private"] as const) {
    const files = fileMap(OBSIDIAN, { visibility });
    // deno-lint-ignore no-explicit-any
    const ci: any = parseYaml(files.get(".github/workflows/ci.yml")!);
    // deno-lint-ignore no-explicit-any
    const manifest: any = parseYaml(files.get("manifest.yaml")!);
    const publish = ci.jobs.publish;
    assertEquals(
      publish.uses,
      "puddle-works/puddle-tooling/.github/workflows/publish.yml@v0.2.3",
    );
    assertEquals(publish.with.visibility, manifest.visibility);
    assertEquals(publish.with["dry-run"], true);
    assertEquals(publish.with.tests, "deno test extensions/models/");
    assertEquals(publish.secrets, {
      SWAMP_API_KEY: "${{ secrets.SWAMP_API_KEY }}",
      SWAMP_SIGNIN_TOKEN: "${{ secrets.SWAMP_SIGNIN_TOKEN }}",
    });
    assertEquals(ci.permissions, { contents: "read" });
    assertStringIncludes(
      JSON.stringify(ci.jobs.test.steps),
      "deno test extensions/models/",
    );
  }
});

Deno.test("render: the app README says which secrets CI's publish dry run needs", () => {
  const readme = fileMap(OBSIDIAN).get("README.md")!;
  assertStringIncludes(readme, ".github/workflows/ci.yml");
  assertStringIncludes(readme, "SWAMP_API_KEY");
  assertStringIncludes(readme, "SWAMP_SIGNIN_TOKEN");
});

// The secret names in ci.yml are references to repo secrets, not secrets: the
// visibility check must not recommend private because of them.
Deno.test("render: ci.yml gives the visibility check nothing to flag", () => {
  for (const visibility of ["public", "private"] as const) {
    const ci = fileMap(OBSIDIAN, { visibility }).get(
      ".github/workflows/ci.yml",
    )!;
    assertEquals(scanFile(".github/workflows/ci.yml", ci), []);
  }
});

// The skill switches a draft to private with this exact line.
Deno.test("render: ci.yml's visibility line is the one the skill edits", () => {
  const ci = fileMap(OBSIDIAN).get(".github/workflows/ci.yml")!;
  assertStringIncludes(ci, "visibility: public # must equal");
});

Deno.test("render: the LICENSE is MIT, for the repository's owner and this year", () => {
  const license = fileMap(OBSIDIAN).get("LICENSE")!;
  assertStringIncludes(license, "MIT License");
  assertStringIncludes(license, "Copyright (c) 2026 example");
});

Deno.test("render: refuses a repository that is not an https URL", () => {
  for (
    const repository of ["git@github.com:example/x.git", "http://x.test/a"]
  ) {
    assertThrows(
      () => renderDraft(OBSIDIAN, { ...FIXED, repository }),
      Error,
      repository,
    );
  }
});

Deno.test("render: refuses a repository with a login in it, without repeating it", () => {
  for (const login of ["x-access-token:s3cret", "alice"]) {
    const repository = `https://${login}@github.com/example/x`;
    const err = assertThrows(
      () => renderDraft(OBSIDIAN, { ...FIXED, repository }),
      Error,
      "login",
    );
    assertEquals(err.message.includes(login), false, err.message);
  }
});

Deno.test("render: refuses a repository with a query, or that does not parse, without repeating it", () => {
  for (
    const repository of [
      "https://github.com/acme/app?access_token=SEKRET_Q1",
      "https://deploy:hunter2@github.com:abc/acme/app",
    ]
  ) {
    const err = assertThrows(
      () => renderDraft(OBSIDIAN, { ...FIXED, repository }),
      Error,
      "repository",
    );
    for (const s of ["SEKRET_Q1", "hunter2"]) {
      assertEquals(err.message.includes(s), false, err.message);
    }
  }
});

// Public is the normal outcome, settled before the review; nothing is public
// until it is pushed (ADR 0008).
Deno.test("render: the manifest is public by default", () => {
  assertEquals(manifestOf().visibility, "public");
});

Deno.test("render: visibility private is written into the manifest", () => {
  assertEquals(manifestOf({ visibility: "private" }).visibility, "private");
});

Deno.test("render: the README creates the instance the workflow runs and runs the workflow", () => {
  const readme = fileMap(OBSIDIAN).get("README.md")!;
  assertStringIncludes(
    readme,
    "swamp model create @puddleworks/obsidian-puddle-scanner obsidian-puddle-scanner-model",
  );
  assertStringIncludes(readme, "swamp workflow run @puddleworks/obsidian-scan");
});

Deno.test("render: the extension declares the type, every input and every setting", () => {
  const src = fileMap(AWKWARD).get("extensions/models/ticket_filer.ts")!;
  assertStringIncludes(src, 'type: "@puddleworks/ticket-filer"');
  assertStringIncludes(src, "summary: z.string().min(1)");
  assertStringIncludes(src, "priority: z.number().int()");
  assertStringIncludes(src, "weight: z.number().default(0.5)");
  assertStringIncludes(src, "urgent: z.boolean().default(false)");
  assertStringIncludes(
    src,
    "apiToken: z.string().min(1).meta({\n    sensitive: true,\n    description:",
  );
  assertStringIncludes(src, "baseUrl: z.string().min(1)");
});

// swamp's bundler rewrites every `from "npm:zod…"` in draft.ts, including
// text inside template strings, to `globalThis.__swamp_zod`. If the generated
// import is written out literally in draft.ts, drafts rendered through swamp
// stop compiling even though these unit tests (which run unbundled) pass.
Deno.test("render: draft.ts has no zod import text other than its own", async () => {
  const source = await Deno.readTextFile(
    new URL("./draft.ts", import.meta.url),
  );
  assertEquals(source.match(/from\s+["']npm:zod/g)?.length, 1);
});

// The registry catalog reads type and version from the first model export in
// draft.ts. If the generated one comes first, the
// catalog sees `${q(n.modelType)}` and does not list
// @puddleworks/puddleworks-factory/draft.
Deno.test("render: draft.ts has no model export text other than its own", async () => {
  const source = await Deno.readTextFile(
    new URL("./draft.ts", import.meta.url),
  );
  assertEquals(source.match(/export\s+const\s+model\s*=/g)?.length, 1);
});

// The registry's quality score wants JSDoc on most exported symbols.
Deno.test("render: every export in the extension has a doc comment", () => {
  for (const input of [OBSIDIAN, AWKWARD]) {
    const base = input.name.replaceAll("-", "_");
    const lines = fileMap(input).get(`extensions/models/${base}.ts`)!.split(
      "\n",
    );
    const bare = lines.filter((l, i) =>
      l.startsWith("export ") && !lines[i - 1]?.trimEnd().endsWith("*/")
    );
    assertEquals(bare, [], input.name);
  }
});

Deno.test("render: the extension exports its model", () => {
  const src = renderDraft(OBSIDIAN, FIXED)
    .find((f) => f.path.endsWith("obsidian_puddle_scanner.ts"))!.content;
  assertStringIncludes(src, ["export const", "model = {"].join(" "));
});

Deno.test("render: the extension imports zod 4", () => {
  const src = renderDraft(OBSIDIAN, FIXED)
    .find((f) => f.path.endsWith("obsidian_puddle_scanner.ts"))!.content;
  assertStringIncludes(src, 'import { z } from "npm:zod@4";');
});

Deno.test("render: the type scope can be changed", () => {
  const src = renderDraft(OBSIDIAN, { ...FIXED, typeScope: "@acme" })
    .find((f) => f.path.endsWith("obsidian_puddle_scanner.ts"))!.content;
  assertStringIncludes(src, 'type: "@acme/obsidian-puddle-scanner"');
});

Deno.test("render: CLAUDE.md lists what is out of scope", () => {
  const doc = fileMap(OBSIDIAN).get(
    "CLAUDE.md",
  )!;
  for (const item of OBSIDIAN_SPEC.outOfScope) assertStringIncludes(doc, item);
});

Deno.test("render: the user section of the README does not mention swamp", () => {
  const readme = fileMap(OBSIDIAN).get("README.md")!;
  const userPart = readme.split("## For the builder")[0];
  assertEquals(/swamp/i.test(userPart), false, userPart);
});

// puddle-ui is gone, so the README must not send the user to an app called
// puddle.
Deno.test("render: the user section of the README does not send the user to puddle", () => {
  for (const method of DRAFTABLE_METHODS) {
    const readme = fileMap({ ...OBSIDIAN, delivery: { method } }).get(
      "README.md",
    )!;
    const userPart = readme.split("## For the user")[1]
      .split("## For the builder")[0];
    assertEquals(/\b(in|from) puddle\b/i.test(userPart), false, userPart);
  }
});

// The draft never sets a schedule, so a scheduled app's
// README must say how to set one.
Deno.test("render: a scheduled app's README tells the builder how to set the schedule", () => {
  const readme = fileMap({
    ...OBSIDIAN,
    delivery: { method: "scheduled_workflow", entryPointRef: "obsidian-scan" },
  }).get("README.md")!;
  const builderPart = readme.split("## For the builder")[1];
  assertStringIncludes(
    builderPart,
    "swamp workflow trigger set @puddleworks/obsidian-scan --schedule",
  );
  assertStringIncludes(builderPart, "swamp serve");
});

Deno.test("render: an app that is not scheduled has no schedule step", () => {
  for (const method of ["workflow_form", "packaged_script"] as const) {
    const readme = fileMap({ ...OBSIDIAN, delivery: { method } }).get(
      "README.md",
    )!;
    assertEquals(readme.includes("trigger set"), false, method);
  }
});

Deno.test("render: workflow_form is drafted as packaged_script, with a note in the README", () => {
  const userPart = (method: "workflow_form" | "packaged_script") => {
    const readme = fileMap({ ...OBSIDIAN, delivery: { method } }).get(
      "README.md",
    )!;
    return readme.slice(
      readme.indexOf("## For the user"),
      readme.indexOf("## For the builder"),
    );
  };
  assertEquals(userPart("workflow_form"), userPart("packaged_script"));
  assertStringIncludes(userPart("workflow_form"), "one-line command");

  const readme = fileMap({ ...OBSIDIAN, delivery: { method: "workflow_form" } })
    .get("README.md")!;
  assertStringIncludes(
    readme,
    "- Delivery method: `workflow_form` (deprecated, drafted as `packaged_script`)",
  );
});

Deno.test("render: the other files are the same for workflow_form and packaged_script", () => {
  const form = fileMap({ ...OBSIDIAN, delivery: { method: "workflow_form" } });
  const script = fileMap({
    ...OBSIDIAN,
    delivery: { method: "packaged_script" },
  });
  for (const [path, text] of script) {
    if (path === "README.md" || path === "CLAUDE.md") continue;
    assertEquals(form.get(path), text, path);
  }
});

// CLAUDE.md rule 7: jsr specifiers are pinned to an exact version, in every
// extension source file and in the test files draft.ts generates.
Deno.test("render: every extension source pins its jsr specifiers to an exact version", async () => {
  const root = new URL("../", import.meta.url);
  const loose: string[] = [];
  for (const dir of ["contracts", "lib", "models"]) {
    for await (const entry of Deno.readDir(new URL(`${dir}/`, root))) {
      if (!entry.name.endsWith(".ts")) continue;
      const source = await Deno.readTextFile(
        new URL(`${dir}/${entry.name}`, root),
      );
      for (
        const m of source.matchAll(
          /jsr:@[\w-]+\/[\w-]+@(?!\d+\.\d+\.\d+)[^"'/\s]*/g,
        )
      ) loose.push(`${dir}/${entry.name}: ${m[0]}`);
    }
  }
  assertEquals(loose, []);
});

// swamp indexes any file under extensions/models whose text has the model
// export in it. A test file it indexes fails to bundle (it reads docs/ at load
// time), and that failure stops swamp from re-indexing draft.ts, so a workspace
// keeps loading the old type after draft.ts changes.
Deno.test("render: no test file under models has the model export text", async () => {
  const exportText = new RegExp(["export", "const", "model"].join("\\s+"));
  const indexed: string[] = [];
  for await (const entry of Deno.readDir(new URL("./", import.meta.url))) {
    if (!entry.name.endsWith("_test.ts")) continue;
    const source = await Deno.readTextFile(
      new URL(entry.name, import.meta.url),
    );
    if (exportText.test(source)) indexed.push(entry.name);
  }
  assertEquals(indexed, []);
});

Deno.test("render: CLAUDE.md tells the builder where test permission flags go", () => {
  const doc = fileMap(OBSIDIAN).get("CLAUDE.md")!;
  const finishing = doc.split("## Finishing the draft")[1];
  assertStringIncludes(finishing, "--allow-");
  assertStringIncludes(finishing, "README.md");
  assertStringIncludes(finishing, "Makefile");
  assertStringIncludes(finishing, ".github/workflows/ci.yml");
});

// Render drafts no Makefile, so the step can't assume there is one.
Deno.test("render: CLAUDE.md only sends the builder to a Makefile the repo has", () => {
  const doc = fileMap(OBSIDIAN).get("CLAUDE.md")!;
  const finishing = doc.split("## Finishing the draft")[1].replace(/\s+/g, " ");
  assertStringIncludes(finishing, "if the repo has a `Makefile`");
});

// The same sentence is in the template, the workbench and Capture.
Deno.test("render: CLAUDE.md says how a web UI is built", () => {
  const doc = fileMap(OBSIDIAN).get("CLAUDE.md")!;
  const finishing = doc.split("## Finishing the draft")[1].replace(/\s+/g, " ");
  assertStringIncludes(
    finishing,
    "A web UI is Preact rendered on the server, written with `h()` in `.ts`, because the swamp registry rejects `.tsx`.",
  );
});

Deno.test("method: render's description names every kind of file it writes", () => {
  const description = model.methods.render.description.replace(/\s+/g, " ");
  assertStringIncludes(description, "ci.yml");
  assertStringIncludes(description, "kept");
});

// The repo's own CLAUDE.md (swamp's managed section, the repo's rules) stays;
// the app's part sits between markers so a re-draft can find and replace it.
Deno.test("render: CLAUDE.md is one marked section", () => {
  const doc = fileMap(OBSIDIAN).get("CLAUDE.md")!;
  assertEquals(doc.startsWith(CLAUDE_BEGIN), true);
  assertEquals(doc.trimEnd().endsWith(CLAUDE_END), true);
});

Deno.test("placeSection: with no file, the section is the file", () => {
  assertEquals(placeSection(null, `${CLAUDE_BEGIN}\nnew\n${CLAUDE_END}\n`), {
    text: `${CLAUDE_BEGIN}\nnew\n${CLAUDE_END}\n`,
    replaced: false,
  });
});

Deno.test("placeSection: a file without the section keeps its text and gets the section at the end", () => {
  const section = `${CLAUDE_BEGIN}\nnew\n${CLAUDE_END}\n`;
  assertEquals(placeSection("# Repo\n\nRules.\n", section), {
    text: `# Repo\n\nRules.\n\n${section}`,
    replaced: false,
  });
});

Deno.test("placeSection: a file with the section has only that section replaced", () => {
  const old = `# Repo\n\n${CLAUDE_BEGIN}\nold\n${CLAUDE_END}\n\nAfter.\n`;
  assertEquals(placeSection(old, `${CLAUDE_BEGIN}\nnew\n${CLAUDE_END}\n`), {
    text: `# Repo\n\n${CLAUDE_BEGIN}\nnew\n${CLAUDE_END}\n\nAfter.\n`,
    replaced: true,
  });
});

// The END marker deleted by hand: replacing up to a later END would take the
// builder's own text with it, so the file is left for them to mend.
Deno.test("placeSection: a section with no end is refused, not appended to", () => {
  const broken = `# Repo\n\n${CLAUDE_BEGIN}\nold\n\nMy own notes.\n`;
  const err = assertThrows(
    () => placeSection(broken, `${CLAUDE_BEGIN}\nnew\n${CLAUDE_END}\n`),
    Error,
    CLAUDE_END,
  );
  assertStringIncludes(err.message, "CLAUDE.md");
});

Deno.test("render: the generated test file points at the README test command", () => {
  const tests = fileMap(OBSIDIAN).get(
    "extensions/models/obsidian_puddle_scanner_test.ts",
  )!;
  assertEquals(tests.includes("deno test extensions/models/"), false);
  assertStringIncludes(tests, `"Test it" command in README.md`);
});

Deno.test("render: refuses a delivery method that has nothing to draft", () => {
  for (const method of ["external_app", "manual_process"] as const) {
    assertThrows(
      () => renderDraft({ ...OBSIDIAN, delivery: { method } }, FIXED),
      Error,
      method,
    );
  }
});

Deno.test("render: refuses a specification with problems", () => {
  const bad = {
    ...OBSIDIAN,
    specification: {
      ...OBSIDIAN_SPEC,
      inputs: [{ ...OBSIDIAN_SPEC.inputs[0], default: undefined }],
    },
  };
  assertThrows(() => renderDraft(bad, FIXED), Error, "folder");
});

Deno.test("render: refuses an app name that is not a slug", () => {
  assertThrows(
    () => renderDraft({ ...OBSIDIAN, name: "Obsidian Scanner" }, FIXED),
    Error,
    "Obsidian Scanner",
  );
});

// The draft resource is stored under the bare app name, and the other
// resources under a prefix plus the app name (issue #38).
const RESERVED = [
  "prefill-",
  "build-result-",
  "visibility-",
  "readiness-",
  "plan-review-",
  "assessment-",
  "review-rounds-",
  "requests-",
  "publication-",
];

Deno.test("render: refuses an app name that starts with a reserved prefix", () => {
  for (const prefix of RESERVED) {
    assertThrows(
      () => renderDraft({ ...OBSIDIAN, name: `${prefix}foo` }, FIXED),
      Error,
      `"${prefix}"`,
    );
  }
});

// An app's recipe takes the app's name as its id, and the recipe engine drops
// a recipe whose id one of its own recipes has (issue #92).
Deno.test("render: refuses an app name a built-in recipe has", () => {
  for (const name of ["git-status", "git-log", "git-branch"]) {
    assertThrows(
      () => renderDraft({ ...OBSIDIAN, name }, FIXED),
      Error,
      "recipe engine ships with",
    );
  }
  assertEquals(
    renderDraft({ ...OBSIDIAN, name: "git-status-report" }, FIXED).length > 0,
    true,
  );
});

// swamp keeps the data name latest; the draft record is the bare app name, so
// the name is refused before a file is written. (An upper-case name is not a
// slug, and is refused before this.)
Deno.test("method: an app named latest writes no file and no resource", async () => {
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    const spec = JSON.stringify({ ...OBSIDIAN, name: "latest" });
    assertThrows(
      () => renderDraft({ ...OBSIDIAN, name: "latest" }, FIXED),
      Error,
      "swamp keeps for itself",
    );
    await assertRejects(
      async () =>
        model.methods.render.execute(
          await approved(renderArgs(dir, false, "public", spec)),
          ctx,
        ),
      Error,
      "swamp keeps for itself",
    );
    assertEquals(ctx.writes, []);
    const names = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names.sort(), [".git", ".swamp.yaml"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("render: a name that only contains a reserved word is fine", () => {
  for (const name of ["readiness", "my-readiness-foo", "prefill"]) {
    assertEquals(renderDraft({ ...OBSIDIAN, name }, FIXED).length > 0, true);
  }
});

// Slugs that start like an API token: every record hides them as "(hidden)".
const TOKEN_LIKE = [
  "sk-weekly-calendar-reminder-for-teams",
  "xoxb-team-reminders",
  "glpat-weekly-report-builder",
];

Deno.test("render: refuses an app name that reads as a secret", () => {
  for (const name of TOKEN_LIKE) {
    assertThrows(
      () => renderDraft({ ...OBSIDIAN, name }, FIXED),
      Error,
      "reads as a secret",
    );
  }
});

Deno.test("render: refuses an entry point that reads as a secret", () => {
  for (const ref of TOKEN_LIKE) {
    const spec = structuredClone(OBSIDIAN);
    spec.delivery.entryPointRef = ref;
    assertThrows(() => renderDraft(spec, FIXED), Error, "reads as a secret");
  }
});

// ---------------------------------------------------------------------------
// Acceptance — the rendered draft passes deno check and its own tests
// ---------------------------------------------------------------------------

async function writeDraft(dir: string, input: AppSpec): Promise<void> {
  for (const f of renderDraft(input, FIXED)) {
    const path = `${dir}/${f.path}`;
    await Deno.mkdir(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    await Deno.writeTextFile(path, f.content);
  }
}

async function deno(cwd: string, ...args: string[]): Promise<void> {
  const out = await new Deno.Command(Deno.execPath(), {
    args,
    cwd,
    stdout: "piped",
    stderr: "piped",
  }).output();
  const text = new TextDecoder().decode(out.stdout) +
    new TextDecoder().decode(out.stderr);
  assertEquals(out.code, 0, `deno ${args.join(" ")} failed:\n${text}`);
}

/** An app with no settings (puddleworks-factory#208). */
const NO_SETTINGS: AppSpec = {
  ...OBSIDIAN,
  name: "settings-free",
  specification: { ...OBSIDIAN_SPEC, settings: [] },
};

for (const input of [OBSIDIAN, AWKWARD, NO_SETTINGS]) {
  Deno.test(`acceptance: ${input.name} draft passes deno check, fmt, lint and its own tests`, async () => {
    const dir = await Deno.makeTempDir({ prefix: "puddle-draft-" });
    try {
      await writeDraft(dir, input);
      const base = input.name.replaceAll("-", "_");
      // swamp extension quality and push refuse source deno fmt would change.
      await deno(dir, "fmt", "--check", "extensions/");
      await deno(dir, "lint", "extensions/");
      await deno(
        dir,
        "check",
        `extensions/models/${base}.ts`,
        `extensions/models/${base}_test.ts`,
      );
      await deno(dir, "test", `extensions/models/${base}_test.ts`);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  });
}

// puddleworks-factory#209: the publish dry run warns long-line past 500
// non-whitespace characters, so a long agreed output is wrapped.
Deno.test("acceptance: a long output is wrapped, and the draft still passes deno check, fmt and its own tests", async () => {
  const words = Array.from(
    { length: 120 },
    (_, i) => `word${i}`,
  ).join(" ");
  const input: AppSpec = {
    ...OBSIDIAN,
    name: "long-output",
    specification: { ...OBSIDIAN_SPEC, output: `Each item: ${words}.` },
  };
  assertEquals(input.specification.output.length > 600, true);
  const dir = await Deno.makeTempDir({ prefix: "puddle-draft-" });
  try {
    await writeDraft(dir, input);
    for (const f of renderDraft(input, FIXED)) {
      if (!f.path.endsWith(".ts")) continue;
      const text = await Deno.readTextFile(`${dir}/${f.path}`);
      text.split("\n").forEach((line, i) => {
        const solid = line.replace(/\s/g, "").length;
        assertEquals(solid <= 500, true, `${f.path}:${i + 1} has ${solid}`);
      });
    }
    await deno(dir, "fmt", "--check", "extensions/");
    await deno(
      dir,
      "check",
      "extensions/models/long_output.ts",
      "extensions/models/long_output_test.ts",
    );
    await deno(dir, "test", "extensions/models/long_output_test.ts");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// A builder replaces the run stub with behaviour that needs working settings
// (a real directory, a reachable API). The generated tests must keep passing
// untouched, so they must not call the real run (issue #136).
const STUB_BODY = "  return Promise.resolve([]);\n";

for (const input of [OBSIDIAN, AWKWARD]) {
  Deno.test(`acceptance: ${input.name} generated tests still pass once run is filled in`, async () => {
    const dir = await Deno.makeTempDir({ prefix: "puddle-draft-" });
    try {
      await writeDraft(dir, input);
      const base = input.name.replaceAll("-", "_");
      const ext = `${dir}/extensions/models/${base}.ts`;
      const src = await Deno.readTextFile(ext);
      assertStringIncludes(src, STUB_BODY);
      await Deno.writeTextFile(
        ext,
        src.replace(
          STUB_BODY,
          '  throw new Error("real behaviour needs working settings");\n',
        ),
      );
      await deno(dir, "test", `extensions/models/${base}_test.ts`);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  });
}

// ---------------------------------------------------------------------------
// render method — writes the files into the app repo checkout
// ---------------------------------------------------------------------------

Deno.test("guarded: a resource that fails its schema is refused, not written", async () => {
  const ctx = makeContext();
  await assertRejects(
    () => guarded(ctx).writeResource("draft", "x", { name: "x" }),
    Error,
    "draft",
  );
  assertEquals(ctx.writes, []);
});

Deno.test("guarded: log lines and resources keep no secret", async () => {
  const lines: string[] = [];
  const ctx = {
    ...makeContext(),
    logger: {
      debug: () => {},
      info: (msg: string, props?: Record<string, unknown>) =>
        lines.push(msg + JSON.stringify(props)),
      warning: () => {},
    },
  };
  const token = "ghp_" + "a".repeat(36);
  guarded(ctx).logger.info(`x ${token}`, { a: { b: [token] } });
  assertEquals(lines.join("").includes(token), false, lines.join(""));
});

Deno.test("guarded: warnings are logged as warnings, and keep no secret", () => {
  const lines: string[] = [];
  const ctx = {
    ...makeContext(),
    logger: {
      debug: () => {},
      info: (msg: string) => lines.push(`info ${msg}`),
      warning: (msg: string, props?: Record<string, unknown>) =>
        lines.push(`warning ${msg}${JSON.stringify(props)}`),
    },
  };
  const token = "ghp_" + "a".repeat(36);
  guarded(ctx).logger.warning(`x ${token}`, { a: [token] });
  assertEquals(lines.length, 1);
  assertStringIncludes(lines[0], "warning x ");
  assertEquals(lines[0].includes(token), false, lines[0]);
});

// #232, Y336: render's starter serves the request of the newest outcome spec
// in the checkout, step 3's copy, and the draft record lists the profile.
Deno.test("method: render's starter profile serves the newest outcome spec's request", async () => {
  const dir = await appRepo();
  try {
    const outcome = JSON.parse(
      await Deno.readTextFile(
        new URL(
          "../../docs/contracts/outcome-spec.v1.example.json",
          import.meta.url,
        ),
      ),
    );
    const older = structuredClone(outcome);
    older.request.id = "an-older-copy";
    const newer = structuredClone(outcome);
    newer.specification.version = 2;
    const folder = `${dir}/spec/requests/${outcome.request.id}`;
    await Deno.mkdir(folder, { recursive: true });
    await Deno.writeTextFile(
      `${folder}/outcome-spec.v1.json`,
      JSON.stringify(older),
    );
    await Deno.writeTextFile(
      `${folder}/outcome-spec.v2.json`,
      JSON.stringify(newer),
    );
    const ctx = makeContext();
    await model.methods.render.execute(await approved(renderArgs(dir)), ctx);
    const profile = JSON.parse(
      await Deno.readTextFile(`${dir}/spec/factory.json`),
    );
    assertEquals(profile.methods[0].serves, [outcome.request.id]);
    assertEquals(
      (ctx.writes[0].data.files as string[]).includes("spec/factory.json"),
      true,
    );
    // A profile the builder already has is kept on a re-draft.
    await Deno.writeTextFile(`${dir}/spec/factory.json`, '{"mine":1}\n');
    await model.methods.render.execute(
      await approved(renderArgs(dir, true)),
      makeContext(),
    );
    assertEquals(
      await Deno.readTextFile(`${dir}/spec/factory.json`),
      '{"mine":1}\n',
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// Review F5: a folder where the draft writes a file is refused in plain
// words, naming the path in the repo, before anything is written.
Deno.test("method: a folder at spec/factory.json is refused plainly, and nothing is written", async () => {
  const dir = await appRepo();
  try {
    await Deno.mkdir(`${dir}/spec/factory.json`, { recursive: true });
    const ctx = makeContext();
    const err = await assertRejects(
      async () =>
        model.methods.render.execute(await approved(renderArgs(dir)), ctx),
      Error,
      "spec/factory.json is a folder in the checkout, where the draft writes a file",
    );
    assertEquals(err.message.includes(dir), false, err.message);
    assertEquals(ctx.writes, []);
    const names = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names.sort(), [".git", ".swamp.yaml", "spec"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: a checkout path that reads as a secret writes no file and no resource", async () => {
  const parent = await Deno.makeTempDir({ prefix: "app-parent-" });
  const dir = `${parent}/sk-${"a".repeat(32)}`;
  await Deno.mkdir(dir);
  await Deno.writeTextFile(`${dir}/.swamp.yaml`, "tools:\n  - claude\n");
  try {
    const ctx = makeContext();
    await assertRejects(
      async () =>
        model.methods.render.execute(await approved(renderArgs(dir)), ctx),
      Error,
      "reads as a secret",
    );
    assertEquals(ctx.writes, []);
    const names = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names, [".swamp.yaml"]);
  } finally {
    await Deno.remove(parent, { recursive: true });
  }
});

Deno.test("method: an app name that reads as a secret writes no file and no resource", async () => {
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    const spec = JSON.stringify({ ...OBSIDIAN, name: TOKEN_LIKE[0] });
    await assertRejects(
      async () =>
        model.methods.render.execute(
          await approved(renderArgs(dir, false, "public", spec)),
          ctx,
        ),
      Error,
      "reads as a secret",
    );
    assertEquals(ctx.writes, []);
    const names = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names.sort(), [".git", ".swamp.yaml"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: a file that can't be written leaves the checkout as it was", async () => {
  const dir = await appRepo();
  // The workflow is written after the extension and its tests, so a
  // read-only workflows/ fails part way through.
  await Deno.mkdir(`${dir}/workflows`, { mode: 0o555 });
  await Deno.chmod(`${dir}/workflows`, 0o555);
  try {
    const ctx = makeContext();
    await assertRejects(
      async () =>
        model.methods.render.execute(await approved(renderArgs(dir)), ctx),
      Error,
      "no file was changed",
    );
    assertEquals(ctx.writes, []);
    const left: string[] = [];
    const walk = async (d: string, at: string) => {
      for await (const e of Deno.readDir(d)) {
        const rel = at ? `${at}/${e.name}` : e.name;
        if (rel === ".git") continue;
        if (e.isDirectory) await walk(`${d}/${e.name}`, rel);
        else left.push(rel);
      }
    };
    await walk(dir, "");
    assertEquals(left, [".swamp.yaml"]);
  } finally {
    await Deno.chmod(`${dir}/workflows`, 0o755);
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: an error never repeats a secret from the spec", async () => {
  const dir = await appRepo();
  try {
    const token = "ghp_" + "Q".repeat(36);
    const spec = structuredClone(OBSIDIAN);
    spec.specification.inputs = [{
      name: "limit",
      type: "integer",
      description: "How many",
      required: false,
      default: token,
    }] as typeof spec.specification.inputs;
    const err = await assertRejects(async () =>
      model.methods.render.execute(
        await approved(renderArgs(dir, false, "public", JSON.stringify(spec))),
        makeContext(),
      )
    );
    assertEquals(String((err as Error).message).includes(token), false);
    assertEquals(String((err as Error).stack).includes(token), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

function makeContext() {
  const writes: Array<
    { specName: string; name: string; data: Record<string, unknown> }
  > = [];
  return {
    globalArgs: { typeScope: "@puddleworks" },
    logger: { debug: () => {}, info: () => {}, warning: () => {} },
    writeResource(
      specName: string,
      name: string,
      data: Record<string, unknown>,
    ) {
      writes.push({ specName, name, data });
      return Promise.resolve({ name });
    },
    writes,
  };
}

/** A swamp repo with nothing in it yet, like one just made from a template. */
function appRepo(): Promise<string> {
  return appCheckout(REPO);
}

const renderArgs = (
  targetDir: string,
  overwrite = false,
  visibility: "public" | "private" = "public",
  spec = EXAMPLE_TEXT,
) => ({ spec, targetDir, repository: REPO, overwrite, visibility });

Deno.test("pushCheck: binds the approved Amp checkout to the exact Git branch, head and effective destination", async () => {
  const repository = "https://ampcode.com/@puddleworks/behavior-upgrade-check";
  const { dir, commit } = await gitCheckout(
    repository,
    "push-check-",
    "draft/test",
  );
  try {
    const rendered = makeContext();
    await model.methods.render.execute(
      await approved({ ...renderArgs(dir), repository }),
      rendered,
    );
    const draft = rendered.writes[0].data;
    const head = await commit();
    const context = {
      ...makeContext(),
      runGit: testGit,
      readResource: (name: string) =>
        Promise.resolve(name === OBSIDIAN.name ? draft : null),
    };
    const request = {
      name: OBSIDIAN.name,
      targetDir: dir,
      branch: "draft/test",
      head,
      destination: `${repository}.git`,
    };
    await model.methods.pushCheck.execute(request, context);
    assertEquals(context.writes[0].specName, "pushCheck");
    // The record keeps the destination's identity, never a raw URL, which
    // could carry a login (cbfc6d1 delta G2).
    assertEquals(
      context.writes[0].data.destination,
      "ampcode.com/@puddleworks/behavior-upgrade-check",
    );
    assertEquals(context.writes[0].data.head, head);
    const count = context.writes.length;
    await assertRejects(
      () =>
        model.methods.pushCheck.execute(
          { ...request, head: "0".repeat(40) },
          context,
        ),
      Error,
      "HEAD",
    );
    await assertRejects(
      () =>
        model.methods.pushCheck.execute(
          { ...request, branch: "draft/other" },
          context,
        ),
      Error,
      "branch",
    );
    await assertRejects(
      () =>
        model.methods.pushCheck.execute({
          ...request,
          destination: "https://ampcode.com/@puddleworks/other.git",
        }, context),
      Error,
      "approved repository",
    );
    await gitIn(
      dir,
      "config",
      "--add",
      "remote.origin.pushurl",
      "https://example.com/other.git",
    );
    await assertRejects(
      () => model.methods.pushCheck.execute(request, context),
      Error,
      "push destination",
    );
    await gitIn(
      dir,
      "config",
      "--add",
      "remote.origin.pushurl",
      request.destination,
    );
    await assertRejects(
      () => model.methods.pushCheck.execute(request, context),
      Error,
      "push destination",
    );
    await gitIn(dir, "config", "--unset-all", "remote.origin.pushurl");
    await gitIn(
      dir,
      "config",
      "url.https://example.com/.pushInsteadOf",
      "https://ampcode.com/",
    );
    await assertRejects(
      () => model.methods.pushCheck.execute(request, context),
      Error,
      "push destination",
    );
    await gitIn(
      dir,
      "config",
      "--unset-all",
      "url.https://example.com/.pushInsteadOf",
    );
    // cbfc6d1 review F2: a push refspec or mirror setting changes which
    // remote branch the shown push moves, so pushCheck refuses either.
    await gitIn(
      dir,
      "config",
      "remote.origin.push",
      "refs/heads/draft/test:refs/heads/main",
    );
    await assertRejects(
      () => model.methods.pushCheck.execute(request, context),
      Error,
      "remote.origin.push",
    );
    await gitIn(dir, "config", "--unset-all", "remote.origin.push");
    await gitIn(dir, "config", "remote.origin.mirror", "true");
    await assertRejects(
      () => model.methods.pushCheck.execute(request, context),
      Error,
      "remote.origin.mirror",
    );
    await gitIn(dir, "config", "--unset-all", "remote.origin.mirror");
    assertEquals(context.writes.length, count);
    await model.methods.pushCheck.execute(request, context);
    assertEquals(context.writes.length, count + 1);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// #237 (Y350 c): a variable that picks the repo, work tree, index, objects or
// refs git uses would make the push read and move something other than the
// checkout pushCheck checked, so pushCheck refuses while one is set. Other
// git settings, such as GIT_SSH_COMMAND, still reach the push and its check.
async function withPushCheck(
  f: (
    run: () => Promise<unknown>,
    seen: { gitRuns: number; writes: number },
  ) => Promise<void>,
) {
  const repository = "https://ampcode.com/@puddleworks/behavior-upgrade-check";
  const { dir, commit } = await gitCheckout(
    repository,
    "push-check-env-",
    "draft/test",
  );
  try {
    const rendered = makeContext();
    await model.methods.render.execute(
      await approved({ ...renderArgs(dir), repository }),
      rendered,
    );
    const draft = rendered.writes[0].data;
    const head = await commit();
    let gitRuns = 0;
    const context = {
      ...makeContext(),
      readResource: (name: string) =>
        Promise.resolve(name === OBSIDIAN.name ? draft : null),
      runGit: (args: string[], cwd: string) => {
        gitRuns++;
        return realGit(args, cwd);
      },
    };
    const request = {
      name: OBSIDIAN.name,
      targetDir: dir,
      branch: "draft/test",
      head,
      destination: `${repository}.git`,
    };
    await f(() => model.methods.pushCheck.execute(request, context), {
      get gitRuns() {
        return gitRuns;
      },
      get writes() {
        return context.writes.length;
      },
    });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function withEnv<T>(name: string, value: string, f: () => Promise<T>) {
  const before = Deno.env.get(name);
  Deno.env.set(name, value);
  try {
    return await f();
  } finally {
    if (before === undefined) Deno.env.delete(name);
    else Deno.env.set(name, before);
  }
}

for (
  const name of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_COMMON_DIR",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_NAMESPACE",
  ]
) {
  Deno.test(`pushCheck: refuses while ${name} is set, naming only the variable, and runs no git`, async () => {
    await withPushCheck(async (run, seen) => {
      // Set but empty is refused too (review L1).
      for (const value of ["/tmp/elsewhere-value", ""]) {
        const e = await withEnv(
          name,
          value,
          () => assertRejects(run, Error, `${name} is set`),
        );
        assertEquals(e.message.includes("elsewhere-value"), false, value);
        assertEquals(e.message.includes("/"), false, e.message);
        assertEquals(seen.gitRuns, 0, value);
        assertEquals(seen.writes, 0, value);
      }
    });
  });
}

Deno.test("pushCheck: other git variables, such as GIT_SSH_COMMAND and GIT_ASKPASS, are still allowed", async () => {
  await withPushCheck(async (run, seen) => {
    await withEnv("GIT_SSH_COMMAND", "ssh -o BatchMode=yes", run);
    await withEnv("GIT_ASKPASS", "/bin/false", run);
    assertEquals(seen.writes, 2);
  });
});

// cbfc6d1 review F3: a GitHub fetch origin with an Amp pushurl passes the
// origin checks, so the skill runs pushCheck with Git's effective push URL
// before every push it makes to GitHub too.
Deno.test("pushCheck: refuses a GitHub checkout whose effective push URL is elsewhere", async () => {
  const { dir, commit } = await gitCheckout(
    REPO,
    "push-check-gh-",
    "draft/test",
  );
  try {
    const rendered = makeContext();
    await model.methods.render.execute(
      await approved(renderArgs(dir)),
      rendered,
    );
    const draft = rendered.writes[0].data;
    const head = await commit();
    const context = {
      ...makeContext(),
      runGit: testGit,
      readResource: (name: string) =>
        Promise.resolve(name === OBSIDIAN.name ? draft : null),
    };
    const request = {
      name: OBSIDIAN.name,
      targetDir: dir,
      branch: "draft/test",
      head,
      destination: `${REPO}.git`,
    };
    await model.methods.pushCheck.execute(request, context);
    // An ssh push URL to the approved repo is the same destination.
    await gitIn(
      dir,
      "config",
      "remote.origin.pushurl",
      "git@github.com:example/obsidian-puddle-scanner.git",
    );
    await model.methods.pushCheck.execute({
      ...request,
      destination: "git@github.com:example/obsidian-puddle-scanner.git",
    }, context);
    // cbfc6d1 delta G2: ssh:// URLs, with or without a port, and a host in
    // upper case, as an insteadOf rewrite gives them, are the same repo.
    for (
      const ssh of [
        "ssh://git@github.com/example/obsidian-puddle-scanner.git",
        "ssh://git@github.com:22/example/obsidian-puddle-scanner.git",
        "https://GitHub.com/example/obsidian-puddle-scanner.git",
      ]
    ) {
      await gitIn(dir, "config", "remote.origin.pushurl", ssh);
      await model.methods.pushCheck.execute(
        { ...request, destination: ssh },
        context,
      );
      assertEquals(
        context.writes.at(-1)!.data.destination,
        "github.com/example/obsidian-puddle-scanner",
      );
    }
    // A login in an https push URL could be a token: never recorded.
    const login =
      "https://ghp_example@github.com/example/obsidian-puddle-scanner.git";
    await gitIn(dir, "config", "remote.origin.pushurl", login);
    await assertRejects(
      () =>
        model.methods.pushCheck.execute(
          { ...request, destination: login },
          context,
        ),
      Error,
      "approved repository",
    );
    const amp = "https://ampcode.com/@example/obsidian-puddle-scanner.git";
    await gitIn(dir, "config", "remote.origin.pushurl", amp);
    await assertRejects(
      () =>
        model.methods.pushCheck.execute(
          { ...request, destination: amp },
          context,
        ),
      Error,
      "approved repository",
    );
    await assertRejects(
      () => model.methods.pushCheck.execute(request, context),
      Error,
      "push destination",
    );
    assertEquals(context.writes.length, 5);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// adb5274 review P3: pushCheck says when it starts and how it ended, and
// logs no URL, since a configured push URL can hold a credential.
Deno.test("pushCheck: logs its start and its outcome, and no URL", async () => {
  const repository = "https://ampcode.com/@puddleworks/behavior-upgrade-check";
  const { dir, commit } = await gitCheckout(
    repository,
    "push-check-log-",
    "draft/test",
  );
  try {
    const rendered = makeContext();
    await model.methods.render.execute(
      await approved({ ...renderArgs(dir), repository }),
      rendered,
    );
    const draft = rendered.writes[0].data;
    const head = await commit();
    const logs: string[] = [];
    const log = (level: string) => (msg: string, props?: unknown) => {
      logs.push(`${level} ${msg} ${JSON.stringify(props ?? {})}`);
    };
    const context = {
      ...makeContext(),
      runGit: testGit,
      logger: {
        debug: log("debug"),
        info: log("info"),
        warning: log("warning"),
      },
      readResource: (name: string) =>
        Promise.resolve(name === OBSIDIAN.name ? draft : null),
    };
    const request = {
      name: OBSIDIAN.name,
      targetDir: dir,
      branch: "draft/test",
      head,
      destination: `${repository}.git`,
    };
    await model.methods.pushCheck.execute(request, context);
    assertEquals(logs.length >= 2, true, logs.join("\n"));
    assertStringIncludes(logs[0], "Checking the push request");
    assertStringIncludes(logs.at(-1)!, "matches");
    logs.length = 0;
    await assertRejects(() =>
      model.methods.pushCheck.execute(
        { ...request, branch: "draft/other" },
        context,
      )
    );
    assertStringIncludes(logs[0], "Checking the push request");
    assertStringIncludes(logs.at(-1)!, "refused");
    assertEquals(logs.some((l) => l.includes("https://")), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: a reserved app name writes no file and no resource", async () => {
  for (const prefix of RESERVED) {
    const dir = await appRepo();
    try {
      const ctx = makeContext();
      const spec = JSON.stringify({ ...OBSIDIAN, name: `${prefix}foo` });
      await assertRejects(
        async () =>
          model.methods.render.execute(
            await approved(renderArgs(dir, false, "public", spec)),
            ctx,
          ),
        Error,
        "pick another name",
      );
      assertEquals(ctx.writes, []);
      const names = [];
      for await (const e of Deno.readDir(dir)) names.push(e.name);
      assertEquals(names.sort(), [".git", ".swamp.yaml"]);
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  }
});

// No app is named for the builder's collective by default (USERKEY).
Deno.test("render: a draft without typeScope is refused, never named @puddleworks", () => {
  const { typeScope: _, ...unscoped } = FIXED;
  let err: unknown;
  try {
    renderDraft(OBSIDIAN, unscoped);
  } catch (e) {
    err = e;
  }
  assertStringIncludes(
    String((err as Error)?.message),
    "This model has no typeScope",
  );
});

// swamp checks required settings when a model is created, not when an
// upgraded one runs: every method refuses an instance whose saved
// typeScope is missing or unusable, before it reads, writes or calls anything.
Deno.test("method: every method refuses an instance with no usable typeScope, touching nothing", async () => {
  const calls: string[] = [];
  const touch = (what: string) => () => {
    calls.push(what);
    throw new Error(`touched ${what}`);
  };
  const reads = stub(io, "readTextFile", touch("io.readTextFile"));
  const fetches = stub(io, "fetch", touch("io.fetch"));
  try {
    const names = Object.keys(model.methods);
    assertEquals(names.length, 14);
    for (
      const globalArgs of [{}, { typeScope: "puddleworks" }, {
        typeScope: "@Bad",
      }, { typeScope: "@acme/x" }]
    ) {
      for (const name of names) {
        const ctx = new Proxy({ globalArgs }, {
          get: (t, k) =>
            k in t ? t[k as "globalArgs"] : touch(`ctx.${String(k)}`),
        });
        await assertRejects(
          // deno-lint-ignore no-explicit-any
          () => (model.methods as any)[name].execute({}, ctx),
          Error,
          "This model has no typeScope",
          `${name} ${JSON.stringify(globalArgs)}`,
        );
      }
    }
    assertEquals(calls, []);
  } finally {
    reads.restore();
    fetches.restore();
  }
});

Deno.test("method: an instance without typeScope writes no file and no resource", async () => {
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    (ctx.globalArgs as { typeScope?: string }).typeScope = undefined;
    await assertRejects(
      async () =>
        model.methods.render.execute(await approved(renderArgs(dir)), ctx),
      Error,
      "This model has no typeScope",
    );
    assertEquals(ctx.writes, []);
    const names = [];
    for await (const e of Deno.readDir(dir)) names.push(e.name);
    assertEquals(names.sort(), [".git", ".swamp.yaml"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// puddleworks-factory#222: the model instance a real run writes to models/
// stays out of the app repo. render adds the line once, beside the template's.
Deno.test("method: render adds /models/ to the checkout's .gitignore once, keeping its lines", async () => {
  const dir = await appRepo();
  try {
    await Deno.writeTextFile(`${dir}/.gitignore`, ".swamp/\nnode_modules\n");
    const ctx = makeContext();
    await model.methods.render.execute(await approved(renderArgs(dir)), ctx);
    const once = await Deno.readTextFile(`${dir}/.gitignore`);
    assertStringIncludes(once, ".swamp/\nnode_modules\n");
    assertEquals(once.split("\n").filter((l) => l === "/models/").length, 1);
    await model.methods.render.execute(
      await approved({ ...renderArgs(dir), overwrite: true }),
      makeContext(),
    );
    assertEquals(await Deno.readTextFile(`${dir}/.gitignore`), once);
    // A .gitignore with no final newline gets one before the added line,
    // rather than joining it to its last line.
    await Deno.writeTextFile(`${dir}/.gitignore`, ".swamp/\nnode_modules");
    await model.methods.render.execute(
      await approved({ ...renderArgs(dir), overwrite: true }),
      makeContext(),
    );
    const joined = await Deno.readTextFile(`${dir}/.gitignore`);
    assertStringIncludes(joined, ".swamp/\nnode_modules\n");
    assertEquals(joined.split("\n").filter((l) => l === "/models/").length, 1);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: writes every file and records them in a draft resource", async () => {
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    await model.methods.render.execute(await approved(renderArgs(dir)), ctx);
    const wf = await Deno.readTextFile(
      `${dir}/workflows/workflow-obsidian-scan.yaml`,
    );
    assertStringIncludes(wf, 'name: "@puddleworks/obsidian-scan"');
    assertEquals(ctx.writes.length, 1);
    assertEquals(ctx.writes[0].specName, "draft");
    assertEquals(ctx.writes[0].name, "obsidian-puddle-scanner");
    assertEquals((ctx.writes[0].data.files as string[]).length, 11);
    assertEquals(ctx.writes[0].data.repository, REPO);
    assertEquals(ctx.writes[0].data.visibility, "public");
    assertEquals(
      ctx.writes[0].data.entryPointRef,
      "@puddleworks/obsidian-scan",
    );
    assertEquals(
      ctx.writes[0].data.modelType,
      "@puddleworks/obsidian-puddle-scanner",
    );
    assertEquals(
      model.resources.draft.schema.safeParse(ctx.writes[0].data).success,
      true,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: visibility private reaches the written manifest", async () => {
  const dir = await appRepo();
  try {
    await model.methods.render.execute(
      await approved(renderArgs(dir, false, "private")),
      makeContext(),
    );
    const manifest = parseYaml(
      await Deno.readTextFile(
        `${dir}/manifest.yaml`,
      ),
      // deno-lint-ignore no-explicit-any
    ) as any;
    assertEquals(manifest.visibility, "private");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: visibility is public when not given", () => {
  const args = model.methods.render.arguments.parse({
    spec: EXAMPLE_TEXT,
    targetDir: "/x",
    repository: REPO,
    specDigest: "0".repeat(64),
  });
  assertEquals(args.visibility, "public");
});

Deno.test("method: a repository is required", () => {
  assertEquals(
    model.methods.render.arguments.safeParse({
      spec: EXAMPLE_TEXT,
      targetDir: "/x",
    }).success,
    false,
  );
});

// A repo made from a template already has its own LICENSE: keep it, and do not
// count it as a file the draft would overwrite.
Deno.test("method: an existing LICENSE is kept and does not block the draft", async () => {
  const dir = await appRepo();
  try {
    await Deno.writeTextFile(`${dir}/LICENSE`, "theirs");
    const ctx = makeContext();
    await model.methods.render.execute(await approved(renderArgs(dir)), ctx);
    assertEquals(await Deno.readTextFile(`${dir}/LICENSE`), "theirs");
    assertEquals(
      (ctx.writes[0].data.files as string[]).includes("LICENSE"),
      false,
      "the record lists the paths written, and this one was not",
    );
    assertEquals((ctx.writes[0].data.files as string[]).length, 10);
    assertEquals(ctx.writes[0].data.overwrote, []);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// A repo made from puddle-template already has its own ci.yml: keep it.
Deno.test("method: an existing ci.yml is kept and does not block the draft", async () => {
  const dir = await appRepo();
  try {
    await Deno.mkdir(`${dir}/.github/workflows`, { recursive: true });
    await Deno.writeTextFile(`${dir}/.github/workflows/ci.yml`, "theirs");
    const ctx = makeContext();
    await model.methods.render.execute(await approved(renderArgs(dir)), ctx);
    assertEquals(
      await Deno.readTextFile(`${dir}/.github/workflows/ci.yml`),
      "theirs",
    );
    assertEquals(ctx.writes[0].data.overwrote, []);
    assertEquals(
      (ctx.writes[0].data.files as string[]).includes(
        ".github/workflows/ci.yml",
      ),
      false,
      "the record lists the paths written, and this one was not",
    );
    assertEquals((ctx.writes[0].data.files as string[]).length, 10);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// The template's ci.yml says private, and its publish dry run stops on a
// manifest that says otherwise (plan check round 1, finding 1).
Deno.test("method: a kept ci.yml says the manifest's visibility, and is otherwise as it was", async () => {
  const theirs = (v: string) =>
    `name: theirs\njobs:\n  publish:\n    with:\n      visibility: ${v} # keep me\n`;
  for (
    const [was, asked] of [
      ["private", "public"],
      ["public", "private"],
      ["public", "public"],
    ] as const
  ) {
    const dir = await appRepo();
    try {
      const ci = `${dir}/.github/workflows/ci.yml`;
      await Deno.mkdir(`${dir}/.github/workflows`, { recursive: true });
      await Deno.writeTextFile(ci, theirs(was));
      const ctx = makeContext();
      await model.methods.render.execute(
        await approved(renderArgs(dir, false, asked)),
        ctx,
      );
      assertEquals(await Deno.readTextFile(ci), theirs(asked));
      assertEquals(
        (ctx.writes[0].data.files as string[]).includes(
          ".github/workflows/ci.yml",
        ),
        was !== asked,
      );
    } finally {
      await Deno.remove(dir, { recursive: true });
    }
  }
});

Deno.test("method: a repo with no ci.yml gets one", async () => {
  const dir = await appRepo();
  try {
    await model.methods.render.execute(
      await approved(renderArgs(dir)),
      makeContext(),
    );
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/.github/workflows/ci.yml`),
      "publish.yml@v0.2.3",
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: an existing CLAUDE.md keeps its text and gets the app section", async () => {
  const dir = await appRepo();
  try {
    await Deno.writeTextFile(`${dir}/CLAUDE.md`, "# Repo rules\n");
    const ctx = makeContext();
    await model.methods.render.execute(await approved(renderArgs(dir)), ctx);
    const doc = await Deno.readTextFile(`${dir}/CLAUDE.md`);
    assertEquals(doc.startsWith("# Repo rules\n\n" + CLAUDE_BEGIN), true);
    assertStringIncludes(doc, "## Bounded purpose");
    assertEquals(ctx.writes[0].data.overwrote, []);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: a CLAUDE.md that already has the app section needs overwrite=true", async () => {
  const dir = await appRepo();
  try {
    const old = `# Repo rules\n\n${CLAUDE_BEGIN}\nold\n${CLAUDE_END}\n`;
    await Deno.writeTextFile(`${dir}/CLAUDE.md`, old);
    await assertRejects(
      async () =>
        model.methods.render.execute(
          await approved(renderArgs(dir)),
          makeContext(),
        ),
      Error,
      "CLAUDE.md",
    );
    assertEquals(await Deno.readTextFile(`${dir}/CLAUDE.md`), old);
    const ctx = makeContext();
    await model.methods.render.execute(
      await approved(renderArgs(dir, true)),
      ctx,
    );
    const doc = await Deno.readTextFile(`${dir}/CLAUDE.md`);
    assertEquals(doc.startsWith("# Repo rules\n\n" + CLAUDE_BEGIN), true);
    assertEquals(doc.includes("\nold\n"), false);
    assertEquals(ctx.writes[0].data.overwrote, ["CLAUDE.md"]);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: refuses to overwrite an existing file and writes nothing", async () => {
  const dir = await appRepo();
  try {
    await Deno.mkdir(`${dir}/workflows`);
    await Deno.writeTextFile(
      `${dir}/workflows/workflow-obsidian-scan.yaml`,
      "mine",
    );
    const ctx = makeContext();
    await assertRejects(
      async () =>
        model.methods.render.execute(await approved(renderArgs(dir)), ctx),
      Error,
      "workflows/workflow-obsidian-scan.yaml",
    );
    assertEquals(
      await Deno.readTextFile(`${dir}/workflows/workflow-obsidian-scan.yaml`),
      "mine",
    );
    await assertRejects(() =>
      Deno.stat(`${dir}/extensions/models/obsidian_puddle_scanner.ts`)
    );
    assertEquals(ctx.writes.length, 0);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: overwrite=true replaces existing files", async () => {
  const dir = await appRepo();
  try {
    await Deno.mkdir(`${dir}/workflows`);
    await Deno.writeTextFile(
      `${dir}/workflows/workflow-obsidian-scan.yaml`,
      "mine",
    );
    await model.methods.render.execute(
      await approved(renderArgs(dir, true)),
      makeContext(),
    );
    assertStringIncludes(
      await Deno.readTextFile(`${dir}/workflows/workflow-obsidian-scan.yaml`),
      'name: "@puddleworks/obsidian-scan"',
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// Stack review G5: an Amp app's factory-test.json is the builder's once
// written, so a re-render, even with overwrite=true, keeps their edit.
Deno.test("method: an Amp app's edited factory-test.json is kept on re-render", async () => {
  const repository = "https://ampcode.com/@puddleworks/behavior-upgrade-check";
  const dir = await appCheckout(repository);
  try {
    const args = { ...renderArgs(dir), repository };
    await model.methods.render.execute(await approved(args), makeContext());
    const edited = JSON.stringify({ testPermissions: ["--allow-read"] }) +
      "\n";
    await Deno.writeTextFile(`${dir}/factory-test.json`, edited);
    await model.methods.render.execute(
      await approved({ ...args, overwrite: true }),
      makeContext(),
    );
    assertEquals(await Deno.readTextFile(`${dir}/factory-test.json`), edited);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: refuses a target that is not a swamp repo checkout", async () => {
  // The real path: macOS's default temp folder is behind a symlink, which
  // render refuses before it looks for .swamp.yaml.
  const dir = await Deno.realPath(
    await Deno.makeTempDir({ prefix: "not-apps-" }),
  );
  try {
    await Deno.mkdir(`${dir}/extensions/models`, { recursive: true });
    await assertRejects(
      async () =>
        model.methods.render.execute(
          await approved(renderArgs(dir)),
          makeContext(),
        ),
      Error,
      ".swamp.yaml",
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// Building from a spec that came from anywhere, with no request behind it
// ---------------------------------------------------------------------------

Deno.test("render: nothing in the draft mentions a request", () => {
  for (const [path, content] of fileMap(AWKWARD)) {
    // pull_request is GitHub's event name in ci.yml, not a request.
    const text = content.replaceAll("pull_request:", "");
    assertEquals(/request/i.test(text), false, path);
  }
});

Deno.test("method: the spec can be a file path", async () => {
  const dir = await appRepo();
  try {
    const specPath = `${dir}/scanner.json`;
    await Deno.writeTextFile(specPath, EXAMPLE_TEXT);
    const ctx = makeContext();
    await model.methods.render.execute(
      await approved(renderArgs(dir, false, "public", specPath)),
      ctx,
    );
    assertEquals(ctx.writes[0].data.specSource, specPath);
    await Deno.stat(`${dir}/workflows/workflow-obsidian-scan.yaml`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: the spec can be an https URL", async () => {
  const url = "https://example.com/specs/scanner.json";
  using _fetch = stub(
    io,
    "fetch",
    () => Promise.resolve(new Response(EXAMPLE_TEXT)),
  );
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    await model.methods.render.execute(
      {
        ...renderArgs(dir, false, "public", url),
        specDigest: (await approved({ spec: EXAMPLE_TEXT })).specDigest,
      },
      ctx,
    );
    assertEquals(ctx.writes[0].data.specSource, url);
    await Deno.stat(`${dir}/workflows/workflow-obsidian-scan.yaml`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: inline JSON is recorded as inline", async () => {
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    await model.methods.render.execute(await approved(renderArgs(dir)), ctx);
    assertEquals(ctx.writes[0].data.specSource, "inline");
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: a spec that breaks the contract writes nothing", async () => {
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    await assertRejects(
      async () =>
        model.methods.render.execute(
          await approved(
            renderArgs(dir, false, "public", '{"apiVersion": "nope"}'),
          ),
          ctx,
        ),
      Error,
      "app-spec/v1",
    );
    assertEquals(ctx.writes.length, 0);
    await assertRejects(() => Deno.stat(`${dir}/workflows`));
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// A spec that says where it was agreed
// ---------------------------------------------------------------------------

const SOURCE = {
  url: "http://localhost:3001/requests/8f0c6a52-3d1e-4b8a-9f62-0b7d4e6c2a11",
  version: 2,
  specHash: "3736f9d309d3d1abf003b31f19e8244738da099f2c75731c769aa46ced758cc1",
};
const SOURCED: AppSpec = { ...OBSIDIAN, source: SOURCE };

Deno.test("render: with a source, CLAUDE.md and the README link to where the spec was agreed", () => {
  const url = "https://capture.example.com/requests/8f0c6a52";
  const files = fileMap({ ...OBSIDIAN, source: { ...SOURCE, url } });
  for (const path of ["CLAUDE.md", "README.md"]) {
    const doc = files.get(path)!;
    assertStringIncludes(doc, `[where it was agreed](${url})`);
    assertStringIncludes(doc, "version 2");
    assertStringIncludes(doc, SOURCE.specHash);
  }
});

// puddleworks-factory#219: the README ships in the package, so it links to no
// address only this machine or network can reach. CLAUDE.md stays in the repo.
Deno.test("render: the shipped README leaves out a loopback or private spec address", () => {
  for (
    const url of [
      SOURCE.url,
      "http://127.0.0.1:3002/requests/1",
      "http://[::1]:3002/requests/1",
      "http://10.1.2.3/requests/1",
      "http://192.168.0.5:3002/requests/1",
      "http://172.20.0.1/requests/1",
      "http://desk.local/requests/1",
      "http://169.254.1.1/requests/1",
      "http://[fd12::1]/requests/1",
      "http://[fe80::1]/requests/1",
      // MC-PF3 L2: a v4-mapped loopback, the unspecified v6 address, a
      // trailing-dot name, a name with no dot and the shared 100.64/10 block.
      "http://[::ffff:127.0.0.1]:3002/requests/1",
      "http://[::ffff:10.0.0.1]/requests/1",
      "http://[::]:3002/requests/1",
      "http://localhost.:3002/requests/1",
      "http://desk.local./requests/1",
      "http://desk:3002/requests/1",
      "http://100.64.0.1/requests/1",
      "http://100.127.255.254/requests/1",
      // The .4 MC's L2 gaps: IPv4 written as IPv4-compatible IPv6, inside
      // the NAT64 prefix 64:ff9b::/96, the local-use NAT64 block
      // 64:ff9b:1::/48, and all of 0.0.0.0/8, "this network".
      "http://[::127.0.0.1]:3002/requests/1",
      "http://[::10.0.0.1]/requests/1",
      "http://[64:ff9b::127.0.0.1]/requests/1",
      "http://[64:ff9b::192.168.0.5]/requests/1",
      "http://[64:ff9b:1::8.8.8.8]/requests/1",
      "http://0.1.2.3/requests/1",
      "http://0.255.255.255/requests/1",
      // An embedded IPv4 in 0.0.0.0/16, which URL parsing writes as one group.
      "http://[64:ff9b::0.0.0.1]/requests/1",
      "http://[64:ff9b::]/requests/1",
      "http://[::0.0.0.5]/requests/1",
    ]
  ) {
    const files = fileMap({ ...OBSIDIAN, source: { ...SOURCE, url } });
    const readme = files.get("README.md")!;
    assertEquals(readme.includes(url), false, url);
    assertEquals(readme.includes("where it was agreed"), false, url);
    assertStringIncludes(readme, "version 2", url);
    assertStringIncludes(readme, SOURCE.specHash, url);
    assertStringIncludes(
      files.get("CLAUDE.md")!,
      `[where it was agreed](${url})`,
      url,
    );
  }
  // 172.32 and 100.128 are outside the private blocks, a public name that
  // merely starts with "local" is public, and so are a public name with a
  // trailing dot and a v4-mapped public address.
  for (
    const url of [
      "http://172.32.0.1/r/1",
      "https://localhost.example.com/r/1",
      "http://100.128.0.1/r/1",
      "https://example.com./r/1",
      "http://[::ffff:8.8.8.8]/r/1",
      "http://[64:ff9b::8.8.8.8]/r/1",
      "http://[::8.8.8.8]/r/1",
      "http://1.0.0.1/r/1",
      "http://[64:ff9c::1]/r/1",
      "http://[2001:db8::a00:1]/r/1",
      "http://[64:ff9b:10::1]/r/1",
    ]
  ) {
    assertStringIncludes(
      fileMap({ ...OBSIDIAN, source: { ...SOURCE, url } }).get("README.md")!,
      `[where it was agreed](${url})`,
      url,
    );
  }
});

Deno.test("render: the shipped README doesn't link to CLAUDE.md, which isn't packaged", () => {
  const readme = fileMap(OBSIDIAN).get("README.md")!;
  assertEquals(readme.includes("](CLAUDE.md)"), false);
  assertStringIncludes(readme, "`CLAUDE.md`");
});

// MC-PF3 L1: the module comment wraps at 77 columns, so for some app names
// the stub sentence breaks inside "`run` is a stub". readiness must still see
// it, for every name length, and see nothing once a builder takes it out.
Deno.test("readiness sees the skeleton's stub sentence however its comment wraps", () => {
  const path = (name: string) =>
    `extensions/models/${name.replaceAll("-", "_")}.ts`;
  let tried = 0;
  let wrapped = 0;
  for (let length = 3; length <= 90; length++) {
    const name = `a${"b".repeat(length - 2)}c`.slice(0, length);
    let files: Map<string, string>;
    try {
      files = fileMap({ ...OBSIDIAN, name });
    } catch {
      continue; // a name the contract refuses
    }
    const model = [...files].find(([p]) =>
      p.startsWith("extensions/models/") && !p.endsWith("_test.ts")
    );
    if (!model) continue;
    tried++;
    if (/`run` is a\n/.test(model[1])) wrapped++;
    const found = skeletonLeftovers([{ path: model[0], text: model[1] }]);
    assertEquals(
      found.some((f) => f.includes("stub")),
      true,
      `${length}: ${path(name)}`,
    );
  }
  assertEquals(tried >= 50, true, `only ${tried} names rendered`);
  assertEquals(wrapped > 0, true, "no name length wraps inside the sentence");
});

Deno.test("render: run returns the result's item type", () => {
  const model = fileMap(OBSIDIAN).get(
    "extensions/models/obsidian_puddle_scanner.ts",
  )!;
  assertStringIncludes(model, 'Promise<Result["items"]>');
});

Deno.test("render: a source with only a link gives only the link", () => {
  const doc = fileMap({ ...OBSIDIAN, source: { url: SOURCE.url } }).get(
    "CLAUDE.md",
  )!;
  assertStringIncludes(doc, `[where it was agreed](${SOURCE.url})`);
  assertEquals(doc.includes("version"), false);
  assertEquals(doc.includes("hash"), false);
});

Deno.test("render: without a source, the docs link to nothing", () => {
  for (const [path, content] of fileMap(OBSIDIAN)) {
    assertEquals(content.includes("where it was agreed"), false, path);
  }
});

Deno.test("method: the draft resource records where the spec was agreed", async () => {
  const dir = await appRepo();
  try {
    const ctx = makeContext();
    await model.methods.render.execute(
      await approved(renderArgs(dir, false, "public", JSON.stringify(SOURCED))),
      ctx,
    );
    assertEquals(ctx.writes[0].data.source, SOURCE);
    assertEquals(
      model.resources.draft.schema.safeParse(ctx.writes[0].data).success,
      true,
    );
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test("method: render says where it reads the spec from first, without any secret", async () => {
  const dir = await appRepo();
  try {
    const logged: string[] = [];
    const ctx = {
      ...makeContext(),
      logger: {
        debug: () => {},
        info: (msg: string, props?: Record<string, unknown>) =>
          logged.push(`${msg} ${JSON.stringify(props ?? {})}`),
        warning: (msg: string, props?: Record<string, unknown>) =>
          logged.push(`${msg} ${JSON.stringify(props ?? {})}`),
      },
    };
    const spec = `${dir}/admin:hunter2@db.acme.io/spec.json`;
    const err = await assertRejects(() =>
      model.methods.render.execute(
        model.methods.render.arguments.parse({
          ...renderArgs(dir, false, "public", spec),
          // The file isn't there, so render refuses before comparing it.
          specDigest: "0".repeat(64),
        }),
        ctx,
      )
    );
    assertEquals(logged.length, 1, JSON.stringify(logged));
    assertEquals(logged[0].includes("hunter2"), false, logged[0]);
    assertEquals((err as Error).message.includes("hunter2"), false);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
});

// ---------------------------------------------------------------------------
// Pre-flight check — result, visibility and readiness need a rendered draft
// ---------------------------------------------------------------------------

function checkContext(names: string[] | Error, methodName = "readiness") {
  return {
    globalArgs: { typeScope: "@puddleworks" },
    methodName,
    modelType: "@puddleworks/puddleworks-factory",
    modelId: "factory-id",
    dataRepository: {
      findAllForModel: (type: string, id: string) => {
        assertEquals([type, id], [
          "@puddleworks/puddleworks-factory",
          "factory-id",
        ]);
        return names instanceof Error
          ? Promise.reject(names)
          : Promise.resolve(names.map((name) => ({ name })));
      },
    },
  };
}

Deno.test("check draft-rendered: a policy check before result, visibility, round, readiness and publication", () => {
  const check = model.checks["draft-rendered"];
  assertEquals(check.labels, ["policy"]);
  assertEquals(check.appliesTo, [
    "result",
    "revise",
    "extend",
    "planReview",
    "visibility",
    "round",
    "readiness",
    "publication",
  ]);
});

Deno.test("check draft-rendered: passes once a draft has been rendered", async () => {
  const check = model.checks["draft-rendered"];
  assertEquals(
    await check.execute(
      checkContext(["prefill-weekly-report", "weekly-report"]),
    ),
    { pass: true },
  );
});

Deno.test("check draft-rendered: fails with what to run when only prefixed records exist", async () => {
  const check = model.checks["draft-rendered"];
  for (const names of [[], ["prefill-weekly-report", "visibility-other"]]) {
    const r = await check.execute(checkContext(names));
    assertEquals(r.pass, false);
    assertStringIncludes(
      r.errors!.join("\n"),
      "@puddleworks/puddleworks-factory-build",
    );
  }
});

Deno.test("check draft-rendered: passes when the records can't be read, so the method says why", async () => {
  const check = model.checks["draft-rendered"];
  assertEquals(
    await check.execute(checkContext(new Error("datastore locked"))),
    { pass: true },
  );
});
