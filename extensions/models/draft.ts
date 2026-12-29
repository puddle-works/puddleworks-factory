/**
 * @puddleworks/puddleworks-factory/draft — turn an app spec into a first draft of
 * the app.
 *
 * `prefill` reads an agreed `puddleworks.dev/outcome-spec/v1` and writes a
 * starter app spec for the builder to finish (extensions/lib/prefill.ts).
 *
 * `render` reads a `puddleworks.dev/app-spec/v1` spec from a file, an https URL
 * or inline JSON (extensions/lib/spec_source.ts) and writes, into the root of
 * the app's own repo checkout:
 *
 * - `extensions/models/<name>.ts` — an extension whose `run` method takes one
 *   argument per specification input and one global argument per setting.
 *   The behaviour is a stub that returns no items.
 * - `extensions/models/<name>_test.ts` — tests that pin the argument contract
 *   and the result resource.
 * - `workflows/workflow-<slug>.yaml` — a workflow named `<typeScope>/<slug>`
 *   whose inputs are exactly the specification inputs, so a form can be
 *   rendered from them. The manifest lists it, so `extension pull` brings it along;
 *   it runs the `<name>-model` instance.
 * - `manifest.yaml`, `README.md` and `LICENSE` — the publish manifest, with
 *   its licence and repository link, and what it ships. A LICENSE the repo
 *   already has is kept.
 * - `.github/workflows/ci.yml` — the tests and a publish dry run, for a GitHub
 *   repo. One the repo already has is kept. An Amp project gets
 *   `factory-test.json` in its place, with the permissions readiness runs the
 *   tests with (ADR 0026).
 * - `CLAUDE.md` — a marked section that states the bounded purpose and what is
 *   out of scope, added to the repo's own CLAUDE.md if it has one.
 *
 * The draft passes `deno check` and its own tests as generated. Factory reads
 * no other app's data: whoever approved the spec did so before handing it
 * over. The `factory-build` skill then builds the behaviour, `visibility`
 * checks the repo before it is published (extensions/lib/visibility.ts), and
 * `readiness` checks the independent review and summarises what would be
 * published (extensions/lib/readiness.ts).
 *
 * An app that is built is never drafted again. `revise` takes it to a newer
 * version of a request it already has, and `extend` changes it for another
 * request; each writes that request's outcome spec and a change plan into
 * `spec/requests/<request id>/` and makes it the request being built. A later
 * request's records carry its id after the app's name
 * (extensions/lib/requests.ts), so the first request's are never rewritten.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import {
  APP_SPEC_V1,
  type AppSpec,
  type DeliveryMethod,
  parseAppSpec,
  specificationProblems,
  type SpecInput,
  type SpecSource,
} from "../contracts/app_spec_v1.ts";
import {
  loadAppSpec,
  loadOutcomeSpec,
  sourceLabel,
  type SpecIo,
} from "../lib/spec_source.ts";
import {
  type OwnFactory,
  ownFactoryAt,
  prefillAppSpec,
  routeOf,
  slugFrom,
} from "../lib/prefill.ts";
import {
  assess,
  CandidateSchema,
  ExtensionNameSchema,
  MatchSchema,
} from "../lib/assess.ts";
import {
  type ChangeAt,
  changePlan,
  extensionPlan,
  type PlanProfile,
  specChanges,
} from "../lib/revision.ts";
import { parseFactoryProfile } from "../contracts/factory_profile_v1.ts";
import {
  firstDirOf,
  FLAT_DIR,
  flatFiles,
  MAX_KEY,
  overLong,
  recordName,
  requestDir,
  REQUESTS_DIR,
  specDirOf,
} from "../lib/requests.ts";
import {
  type OutcomeSpec,
  parseOutcomeSpec,
  withoutPeople,
} from "../contracts/outcome_spec_v1.ts";
import {
  builtInRecipeProblem,
  reservedNameProblem,
  reservedPrefix,
  RESOURCE_PREFIX,
  secretNameProblem,
  SWAMP_RESERVED_NAME,
} from "../lib/names.ts";
import {
  assessVisibility,
  type CommitPeople,
  parseNames,
  REVIEW_OUTPUT,
} from "../lib/visibility.ts";
import {
  type History,
  type HistoryReader,
  readHistory,
} from "../lib/history.ts";
import { withCiVisibility } from "../lib/ci.ts";
import { linkProblem, safeData, safeText } from "../lib/redact.ts";
import {
  acceptancePath,
  afterPublishPending,
  assessReadiness,
  latestOutcome,
  REVIEW_DIMENSIONS,
} from "../lib/readiness.ts";
import {
  acceptedWarnings,
  buildRounds,
  completeReportVersion,
  decideRound,
  onlyBumped,
  publishedRound,
  readDryRun,
  reportFile,
  type ReviewRound,
  type ShippedTag,
} from "../lib/rounds.ts";
import {
  checkoutGit,
  checkPushRequest,
  git,
  type GitRun,
  gitStatus,
  realGit,
} from "../lib/git.ts";
import {
  APP_DEFINITION_V1,
  type AppDefinition,
  parseAppDefinition,
} from "../contracts/app_definition_v1.ts";
import { appDefinitionBlockers } from "../lib/app_definition_check.ts";
import {
  PROFILE_FILE,
  profileBlockers,
  requestIds,
  starterProfile,
} from "../lib/profile.ts";
import {
  checkOutputPath,
  checkTarget,
  githubRepo,
  refuseManifestProblem,
  repoIdentity,
} from "../lib/target.ts";
import {
  localTestContract,
  qualityOf,
  realTests,
  type TestRunner,
} from "../lib/evidence.ts";
import {
  DRAFT_LINE,
  isRecipeWorkflow,
  listedWorkflows,
  type PublishedRecipe,
  publishedRecipes,
  RECIPE_BUDGET_SECONDS,
  RECIPE_LABEL,
  type RecipeFit,
  recipeFit,
  type RecipeInputs,
  recipeSource,
} from "../lib/recipes.ts";
import {
  failure,
  realSwamp,
  recipeReadiness,
  type SwampRun,
} from "../lib/recipe_check.ts";
import {
  AssessmentSchema,
  type DraftRecord,
  DraftSchema,
  type LaterRequest,
  PlanReviewSchema,
  PrefillSchema,
  ReadinessSchema,
  type RequestsRecord,
  RequestsSchema,
  type ReuseRecord,
  ReuseSchema,
  type ReviewRoundsRecord,
  ReviewRoundsSchema,
  VisibilitySchema,
} from "../lib/records.ts";
import { BuildResultSchema } from "../contracts/build_result_v1.ts";
import {
  AnyBuildResultSchema,
  BUILD_RESULT_V2,
  BuildExamplesV2Schema,
  type BuildResultV2,
  parseBuildResultV2,
} from "../contracts/build_result_v2.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Delivery methods whose app is a swamp workflow the generator can draft. */
const DRAFTABLE: readonly DeliveryMethod[] = [
  "workflow_form",
  "scheduled_workflow",
  "packaged_script",
];

const SLUG = /^[a-z0-9][a-z0-9-]*$/;

/** What renderDraft needs besides the spec: the clock, ids and package settings. */
export interface RenderOptions {
  now: Date;
  /** Id of the generated workflow. */
  uuid: string;
  /** Id of the generated recipe workflow, if the spec gets one. Random if not given. */
  recipeUuid?: string;
  /** `https://` URL of the app's repository, for the manifest and LICENSE. */
  repository: string;
  /** Scope for the generated extension type, the instance's `typeScope`. Required: there is no default. */
  typeScope?: string;
  /** Registry visibility. Defaults to `"private"`. */
  visibility?: "public" | "private";
  /** The request ids the starter builder profile's method serves (#232). */
  serves?: string[];
}

/** One generated file, its path relative to the target checkout. */
export interface DraftFile {
  /** Path relative to the app repo root. */
  path: string;
  content: string;
  /**
   * How the file meets one already there. `replace` (the default) needs
   * overwrite=true; `keep` leaves it as it is; `section` places the content
   * as a marked section (see placeSection); `lines` adds the content after
   * the file's own lines unless every line of it is there already.
   */
  existing?: "replace" | "keep" | "section" | "lines";
}

/** Markers around the app's section of CLAUDE.md. */
export const CLAUDE_BEGIN = "<!-- BEGIN puddleworks-factory app section -->";
export const CLAUDE_END = "<!-- END puddleworks-factory app section -->";

/**
 * Put a marked section into a file's text: replace the section if the text
 * has one, add it at the end if not, or use it alone when there is no file.
 * A begin marker with no end marker after it is refused.
 * `replaced` says whether an earlier section was replaced.
 */
export function placeSection(
  existing: string | null,
  section: string,
): { text: string; replaced: boolean } {
  if (existing === null) return { text: section, replaced: false };
  const start = existing.indexOf(CLAUDE_BEGIN);
  const end = existing.indexOf(CLAUDE_END, start);
  if (start >= 0 && end < 0) {
    // Appending would leave two sections, and a later render would replace
    // everything from the first to the new end: the builder's text between.
    throw new Error(
      `CLAUDE.md has ${CLAUDE_BEGIN} but no ${CLAUDE_END} after it: put the end ` +
        "marker back where the Factory's section ends, then render again.",
    );
  }
  if (start >= 0 && end >= 0) {
    const after = existing.slice(end + CLAUDE_END.length).replace(/^\n/, "");
    return {
      text: existing.slice(0, start) + section + after,
      replaced: true,
    };
  }
  const sep = existing.endsWith("\n") ? "\n" : "\n\n";
  return { text: existing + sep + section, replaced: false };
}

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/**
 * The zod specifier for generated extensions. Assembled at runtime because
 * swamp's bundler rewrites any zod import it finds in this file's text —
 * template strings included — to its injected copy.
 */
const ZOD_SPECIFIER = ["npm:", "zod@4"].join("");

/**
 * The generated `export const model` line, built so draft.ts holds only its own.
 * The registry catalog reads type and version from the first one it finds in
 * this file's text, template strings included.
 */
const MODEL_EXPORT = ["export const", "model = {"].join(" ");

/** A JSON string literal is valid TypeScript and a valid YAML scalar. */
const q = (s: string): string => JSON.stringify(s);

/**
 * A TypeScript string literal as deno fmt writes it: double quotes, unless the
 * text holds more double quotes than single ones.
 */
const tsq = (s: string): string => {
  const json = JSON.stringify(s);
  const doubles = s.split('"').length - 1;
  const singles = s.split("'").length - 1;
  if (doubles <= singles) return json;
  return `'${json.slice(1, -1).replaceAll('\\"', '"').replaceAll("'", "\\'")}'`;
};

/** A spec value as a TypeScript literal. */
const tsLit = (v: unknown): string =>
  typeof v === "string" ? tsq(v) : JSON.stringify(v);

/** deno fmt's line width. Generated code is laid out to need no reformatting. */
const WIDTH = 80;

const indentOf = (head: string): string => head.match(/^ */)![0];

/** A one-argument call, its argument on a line of its own when too long. */
function fitCall(head: string, arg: string, tail: string): string {
  const line = `${head}${arg}${tail}`;
  if (line.length <= WIDTH) return line;
  const at = indentOf(head);
  return `${head}\n${at}  ${arg},\n${at}${tail}`;
}

/** A call's arguments, one per line when they don't fit on one. */
function fitArgs(head: string, args: string[], tail: string): string {
  const line = `${head}${args.join(", ")}${tail}`;
  if (line.length <= WIDTH) return line;
  const at = indentOf(head);
  return `${head}\n${args.map((a) => `${at}  ${a},\n`).join("")}${at}${tail}`;
}

/** An object or array literal, one entry per line when it doesn't fit on one. */
function fitList(
  head: string,
  entries: string[],
  tail: string,
  [open, close, pad]: [string, string, string] = ["{", "}", " "],
): string {
  if (!entries.length) return `${head}${open}${close}${tail}`;
  const line = `${head}${open}${pad}${entries.join(", ")}${pad}${close}${tail}`;
  if (line.length <= WIDTH) return line;
  const at = indentOf(head);
  return `${head}${open}\n${
    entries.map((e) => `${at}  ${e},\n`).join("")
  }${at}${close}${tail}`;
}

/** Text broken at spaces into lines of at most `width` characters, where it can be. */
function wrapWords(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

/**
 * `key: "text",` as an object property: the value on its own line when too
 * long, and split into `"…" +` pieces when that is too long too, since the
 * publish dry run warns on a line of more than 500 characters.
 */
function fitProp(indent: string, key: string, text: string): string {
  const value = tsq(text);
  const line = `${indent}${key}: ${value},`;
  if (line.length <= WIDTH) return line;
  const at = `${indent}  `;
  if (at.length + value.length + 1 <= WIDTH) {
    return `${indent}${key}:\n${at}${value},`;
  }
  const pieces = wrapWords(text, WIDTH - at.length - 6);
  return `${indent}${key}:\n${
    pieces.map((p, i) =>
      `${at}${tsq(i < pieces.length - 1 ? `${p} ` : p)}${
        i < pieces.length - 1 ? " +" : ","
      }`
    ).join("\n")
  }`;
}

/** Make text safe inside a JSDoc block. */
const docText = (s: string): string => s.replaceAll("*/", "*\\/");

/** A JSDoc block, each line of prose wrapped to WIDTH. */
function jsdoc(lines: string[], indent = ""): string {
  const width = WIDTH - indent.length - 3;
  const body = lines.flatMap((l) => docText(l).split("\n"))
    .flatMap((l) => (l.length > width ? wrapWords(l, width) : [l]))
    .map((l) => (l ? `${indent} * ${l}` : `${indent} *`));
  return [`${indent}/**`, ...body, `${indent} */`].join("\n");
}

function versionFor(now: Date): string {
  const d = now.toISOString().slice(0, 10).replaceAll("-", ".");
  return `${d}.1`;
}

function zodFor(i: SpecInput): string {
  return fitCall(
    `  ${i.name}: ${zodShape(i)}.describe(`,
    tsq(i.description),
    "),",
  );
}

function zodShape(i: SpecInput): string {
  const base = {
    string: "z.string()",
    number: "z.number()",
    integer: "z.number().int()",
    boolean: "z.boolean()",
  }[i.type];
  const shape = i.required
    ? (i.type === "string" ? `${base}.min(1)` : base)
    : `${base}.default(${tsLit(i.default)})`;
  return shape;
}

/** A value of the input's type, for the generated tests. */
function sampleFor(i: SpecInput): string {
  return { string: '"example"', number: "1.5", integer: "2", boolean: "true" }[
    i.type
  ];
}

/** A value of the wrong type, for the generated tests. */
function wrongFor(i: SpecInput): string {
  return { string: "1", number: '"1"', integer: "1.5", boolean: '"yes"' }[
    i.type
  ];
}

/**
 * Whether a URL's host can only be reached from this machine or its network:
 * loopback, 0.0.0.0/8 and the unspecified address, link-local, a private or
 * shared block (100.64/10), the local-use NAT64 block (64:ff9b:1::/48), a
 * .local name or a name with no dot. An IPv4 address written as IPv6
 * (`[::ffff:127.0.0.1]`, `[::127.0.0.1]` or behind the NAT64 prefix,
 * `[64:ff9b::127.0.0.1]`) counts as that IPv4 address, and a name's trailing
 * dot is ignored. One that isn't a URL counts too, so nothing
 * unreadable is published.
 */
export function localAddress(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^\[|\]$/g, "")
      .replace(/\.$/, "");
  } catch {
    return true;
  }
  // The local-use NAT64 block 64:ff9b:1::/48 is only routed inside a network.
  if (/^64:ff9b:1:/.test(host)) return true;
  // An IPv4 address inside IPv6 counts as that address: mapped (::ffff:),
  // compatible (::) or behind the NAT64 prefix (64:ff9b::). URL parsing
  // writes ::ffff:127.0.0.1 as ::ffff:7f00:1.
  // An address in 0.0.0.0/16 is written with one group (::5), and
  // 64:ff9b:: alone is 0.0.0.0.
  const mapped = host.match(
    /^(?:::ffff:|::|64:ff9b::)(?:([0-9a-f]{1,4}):)?([0-9a-f]{1,4})?$/,
  );
  if (mapped && (mapped[2] !== undefined || host === "64:ff9b::")) {
    const [hi, lo] = [
      parseInt(mapped[1] ?? "0", 16),
      parseInt(mapped[2] ?? "0", 16),
    ];
    host = [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  if (
    host === "localhost" || host.endsWith(".localhost") ||
    host.endsWith(".local") || host === "0.0.0.0" || host === "::1" ||
    host === "::" || !/[.:]/.test(host) ||
    /^f[cd][0-9a-f]{2}:/.test(host) || /^fe80:/.test(host)
  ) return true;
  const v4 = host.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (!v4) return false;
  const [a, b] = [Number(v4[1]), Number(v4[2])];
  return a === 0 || a === 127 || a === 10 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127);
}

/**
 * A line linking back to where the spec was agreed, with what the source
 * gives. In a file that ships (the README), a local address is left out:
 * nobody who installs the app can open it (#219).
 */
function agreedAt(source: SpecSource, shipped = false): string {
  const parts = shipped && localAddress(source.url)
    ? []
    : [`[where it was agreed](${source.url})`];
  if (source.version !== undefined) parts.push(`version ${source.version}`);
  if (source.specHash) parts.push(`hash \`${source.specHash}\``);
  return parts.length ? `Spec: ${parts.join(", ")}.` : "";
}

function describeDefault(i: SpecInput): string {
  if (i.required) return "required";
  return i.default === "" ? "empty" : `\`${JSON.stringify(i.default)}\``;
}

// ---------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------

interface Names {
  app: string;
  fileBase: string;
  modelType: string;
  /** The model instance the workflow runs, `<name>-model`. */
  instance: string;
  /** Workflow file name part: `workflows/workflow-<slug>.yaml`. */
  slug: string;
  /** Workflow name, `<typeScope>/<slug>`: a packaged workflow carries its collective. */
  entryPointRef: string;
  version: string;
}

function renderExtension(input: AppSpec, n: Names): string {
  const spec = input.specification;
  const settings = spec.settings ?? [];
  const settingLines = settings.map((s) =>
    s.sensitive
      ? fitList(`  ${s.name}: z.string().min(1).meta(`, [
        "sensitive: true",
        `description: ${tsq(s.description)}`,
      ], "),")
      : fitCall(
        `  ${s.name}: z.string().min(1).describe(`,
        tsq(s.description),
        "),",
      )
  );
  const inputLines = spec.inputs.map(zodFor);

  const header = jsdoc([
    `${n.modelType} — ${input.title}`,
    "",
    spec.purpose,
    "",
    `Output: ${spec.output}`,
    "",
    "Out of scope:",
    ...spec.outOfScope.map((o) => `- ${o}`),
    "",
    "First draft generated by puddleworks-factory from the app spec",
    `\`${n.app}\`. \`run\` is a stub: replace it with`,
    "the real behaviour, keeping the argument names the workflow passes.",
    "",
    "@module",
  ]);

  return `${header}
import { z } from ${q(ZOD_SPECIFIER)};

/** Settings fixed once per model instance by the builder, not the person running it. */
export const GlobalArgsSchema = z.object(${
    settingLines.length ? `{\n${settingLines.join("\n")}\n}` : "{}"
  });
/** The settings, as the run method receives them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** Arguments for \`run\` — one per specification input. */
export const RunArgsSchema = z.object({
${inputLines.join("\n")}
});
/** The inputs of one run. */
export type RunArgs = z.infer<typeof RunArgsSchema>;

${jsdoc([`One run's result. ${spec.output}`])}
export const ResultSchema = z.object({
  args: RunArgsSchema,
  items: z.array(z.unknown()),
  ranAt: z.iso.datetime(),
});
/** One run's result, as written to the result resource. */
export type Result = z.infer<typeof ResultSchema>;

${
    jsdoc([
      spec.purpose,
      "",
      "TODO(draft): implement. Returns no items until then.",
    ])
  }
export function run(
  _args: RunArgs,
  _settings: GlobalArgs,
): Promise<Result["items"]> {
  return Promise.resolve([]);
}

/** What the run method calls. Tests swap \`run\` here to check the wiring without the real behaviour. */
export const behaviour = { run };

interface MethodContext {
  globalArgs: GlobalArgs;
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
}

/** The \`${n.modelType}\` model: one \`run\` method that writes one result. */
${MODEL_EXPORT}
  type: ${q(n.modelType)},
  version: ${q(n.version)},
  globalArguments: GlobalArgsSchema,
  resources: {
    result: {
${fitProp("      ", "description", spec.output)}
      schema: ResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
  },
  methods: {
    run: {
${fitProp("      ", "description", spec.purpose)}
      arguments: RunArgsSchema,
      execute: async (args: RunArgs, context: MethodContext) => {
        const items = await behaviour.run(args, context.globalArgs);
        const result: Result = { args, items, ranAt: new Date().toISOString() };
        const handle = await context.writeResource("result", "result", result);
        return { dataHandles: [handle] };
      },
    },
  },
};
`;
}

function renderTests(input: AppSpec, n: Names): string {
  const spec = input.specification;
  const settings = spec.settings ?? [];
  const required = spec.inputs.filter((i) => i.required);
  const optional = spec.inputs.filter((i) => !i.required);
  const requiredConst = fitList(
    "const REQUIRED = ",
    required.map((i) => `${i.name}: ${sampleFor(i)}`),
    ";",
  );
  const defaultsLine = fitList(
    "  assertEquals(RunArgsSchema.parse(REQUIRED), ",
    [
      ...(required.length ? ["...REQUIRED"] : []),
      ...optional.map((i) => `${i.name}: ${tsLit(i.default)}`),
    ],
    ");",
  );
  const settingsConst = fitList(
    "const SETTINGS: GlobalArgs = ",
    settings.map((s) => `${s.name}: "example"`),
    ";",
  );
  const namesLine = fitList(
    "  assertEquals(Object.keys(RunArgsSchema.shape).sort(), ",
    spec.inputs.map((i) => q(i.name)).sort(),
    ");",
    ["[", "]", ""],
  );

  const tests: string[] = [];
  tests.push(`Deno.test("model type matches the app spec", () => {
  assertEquals(model.type, ${q(n.modelType)});
});`);
  tests.push(
    `Deno.test("run arguments are exactly the specification inputs", () => {
${namesLine}
});`,
  );
  tests.push(
    `Deno.test("run arguments apply the specification defaults", () => {
${defaultsLine}
});`,
  );
  for (const i of required) {
    tests.push(`Deno.test(${q(`run arguments require ${i.name}`)}, () => {
${
      fitArgs("  assertEquals(", [
        `RunArgsSchema.safeParse({ ...REQUIRED, ${i.name}: undefined }).success`,
        "false",
      ], ");")
    }
});`);
  }
  if (spec.inputs.length) {
    const rows = spec.inputs.map((i) => `    [${q(i.name)}, ${wrongFor(i)}],`);
    tests.push(
      `Deno.test("run arguments reject values of the wrong type", () => {
  const wrong: Array<[string, unknown]> = [
${rows.join("\n")}
  ];
  for (const [name, value] of wrong) {
    assertEquals(
      RunArgsSchema.safeParse({ ...REQUIRED, [name]: value }).success,
      false,
      name,
    );
  }
});`,
    );
  }
  if (settings.length) {
    tests.push(`Deno.test("every setting must be set", () => {
  assertEquals(GlobalArgsSchema.safeParse({}).success, false);
  assertEquals(GlobalArgsSchema.safeParse(SETTINGS).success, true);
});`);
  }
  for (const s of settings.filter((s) => s.sensitive)) {
    tests.push(`Deno.test(${q(`${s.name} is marked sensitive`)}, () => {
  assertEquals(GlobalArgsSchema.shape.${s.name}.meta()?.sensitive, true);
});`);
  }
  tests.push(
    `Deno.test("run writes one result resource with the arguments it ran with", async () => {
  using runStub = stub(behaviour, "run", () => Promise.resolve([]));
  const args = RunArgsSchema.parse(REQUIRED);
  const writes: Array<{ specName: string; data: Record<string, unknown> }> = [];
  const out = await model.methods.run.execute(args, {
    globalArgs: SETTINGS,
    writeResource: (specName, name, data) => {
      writes.push({ specName, data });
      return Promise.resolve({ name });
    },
  });
  assertEquals(out.dataHandles.length, 1);
  assertSpyCallArgs(runStub, 0, [args, SETTINGS]);
  assertEquals(writes.length, 1);
  assertEquals(writes[0].specName, "result");
  assertEquals(writes[0].data.args, args);
  assertEquals(ResultSchema.safeParse(writes[0].data).success, true);
});`,
  );

  return `${
    jsdoc([
      `Tests for ${n.modelType}.`,
      "",
      `Run with the "Test it" command in README.md.`,
      "",
      "@module",
    ])
  }
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { assertSpyCallArgs, stub } from "jsr:@std/testing@1.0.21/mock";
import {
  behaviour,
  type GlobalArgs,${settings.length ? "\n  GlobalArgsSchema," : ""}
  model,
  ResultSchema,
  RunArgsSchema,
} from "./${n.fileBase}.ts";

/** Values for the required inputs. */
${requiredConst}

/**
 * Placeholders that only need to pass the schema: these tests stub \`run\`.
 * Tests of the real behaviour call \`run\` with working settings of their own.
 */
${settingsConst}

${tests.join("\n\n")}
`;
}

function renderWorkflow(input: AppSpec, n: Names, uuid: string): string {
  const spec = input.specification;
  const props = spec.inputs.flatMap((i) => [
    `    ${i.name}:`,
    `      type: ${i.type}`,
    `      description: ${q(i.description)}`,
    ...(i.required ? [] : [`      default: ${JSON.stringify(i.default)}`]),
  ]);
  const required = spec.inputs.filter((i) => i.required).map((i) =>
    `    - ${i.name}`
  );
  const passes = spec.inputs.map((i) =>
    `            ${i.name}: \${{ inputs.${i.name} }}`
  );

  return `id: ${uuid}
name: ${q(n.entryPointRef)}
description: ${q(spec.purpose)}
version: 1
tags:
  puddle: "true"
  maxReruns: "5"
  maxWallClock: "30m"

inputs:
  type: object
  properties:${props.length ? "\n" + props.join("\n") : " {}"}
  required:${required.length ? "\n" + required.join("\n") : " []"}

jobs:
  - name: main
    description: ${q(`Run ${n.app} once with the user's inputs.`)}
    dependsOn: []
    weight: 0
    steps:
      - name: run
        description: ${q(spec.output)}
        dependsOn: []
        weight: 0
        allowFailure: false
        task:
          type: model_method
          modelIdOrName: ${n.instance}
          methodName: run
          inputs:${passes.length ? "\n" + passes.join("\n") : " {}"}
`;
}

/**
 * The recipe workflow: one step calling the app's method, with the recipe in
 * its tag. A draft, like the rest: its \`each.line\` can't be known until the
 * items have a shape, and readiness blocks until it is set.
 */
function renderRecipeWorkflow(
  input: AppSpec,
  n: Names,
  fit: { pattern: string; inputs: RecipeInputs },
  uuid: string,
): string {
  const spec = input.specification;
  const whenEmpty = spec.recipe?.whenEmpty.trim();
  const source = recipeSource(input.source);
  const tag = JSON.stringify({
    id: n.app,
    extension: n.modelType,
    pattern: fit.pattern,
    dataName: "result",
    inputs: fit.inputs,
    each: { path: "items", line: DRAFT_LINE },
    // Braces would be read as fields to fill in.
    template: `${spec.output.replace(/[{}]/g, "")}\n{lines}`,
    ...(whenEmpty ? { empty: whenEmpty } : {}),
    ...(source ? { source } : {}),
  });
  const used = spec.inputs.filter((i) => i.name in fit.inputs);
  const props = used.flatMap((i) => [
    `    ${i.name}:`,
    `      type: ${i.type}`,
    `      description: ${q(i.description)}`,
  ]);
  const required = used.map((i) => `    - ${i.name}`);
  const passes = used.map((i) =>
    `            ${i.name}: \${{ inputs.${i.name} }}`
  );
  return `id: ${uuid}
name: ${q(`${n.entryPointRef}-recipe`)}
description: ${q(`Answer the phrases agreed for ${n.app}.`)}
version: 1
tags:
  maxReruns: "3"
  maxWallClock: "1m"
  puddlerouterRecipe: '${tag.replaceAll("'", "''")}'

inputs:
  type: object
  properties:${props.length ? "\n" + props.join("\n") : " {}"}
  required:${required.length ? "\n" + required.join("\n") : " []"}

jobs:
  - name: main
    description: ${q(`Run ${n.app} once for a phrase agreed for it.`)}
    dependsOn: []
    weight: 0
    steps:
      - name: run
        description: ${q(spec.output)}
        dependsOn: []
        weight: 0
        allowFailure: false
        task:
          type: model_method
          modelIdOrName: ${n.instance}
          methodName: run
          inputs:${passes.length ? "\n" + passes.join("\n") : " {}"}
`;
}

/** Where an app's definition sits in its repo and its package. */
export const appDefinitionFile = (app: string) => `${app}.app-definition.json`;

/**
 * The app definition a desk reads to set the app up (ADR-004): every setting
 * the spec gives, which become the type's global arguments, with the package
 * and its entry workflow.
 */
function renderAppDefinition(input: AppSpec, n: Names): string {
  const definition: AppDefinition = {
    apiVersion: APP_DEFINITION_V1,
    kind: "AppDefinition",
    extension: n.modelType,
    workflow: n.entryPointRef,
    settings: (input.specification.settings ?? []).map((s) => ({
      name: s.name,
      description: s.description,
      sensitive: s.sensitive,
    })),
  };
  return JSON.stringify(definition, null, 2) + "\n";
}

function renderManifest(
  input: AppSpec,
  n: Names,
  opts: RenderOptions,
  recipe: boolean,
): string {
  return `manifestVersion: 1
name: ${q(n.modelType)}
version: ${q(n.version)}
description: ${q(input.specification.purpose)}
repository: ${q(opts.repository)}
license: MIT
visibility: ${opts.visibility ?? "public"}
${recipe ? `labels:\n  - ${RECIPE_LABEL}\n` : ""}additionalFiles:
  - README.md
  - LICENSE
  - ${appDefinitionFile(n.app)}
${githubRepo(opts.repository) ? "" : "  - factory-test.json\n"}models:
  - ${n.fileBase}.ts
workflows:
  - workflow-${n.slug}.yaml
${recipe ? `  - ${recipeFileName(n)}\n` : ""}`;
}

/**
 * Refuse a link that is not a plain https URL. A login or query in it would
 * be written into the manifest, a resource or the viewer, and published.
 */
function checkLink(arg: string, url: string, example: string): void {
  const problem = linkProblem(url) ??
    (/^https:\/\/[^/]+\/./.test(url) ? null : "has no path");
  if (problem === null) return;
  throw new Error(
    `${arg} "${safeText(url)}" ${problem}. Pass the plain https URL, e.g. ` +
      `${example}, and let git find any credentials.`,
  );
}

const REPO_EXAMPLE = "https://github.com/<owner>/<name>";
const PR_EXAMPLE = "https://github.com/<owner>/<name>/pull/<number>";
const COMMIT_EXAMPLE = "https://github.com/<owner>/<name>/commit/<sha>";

/**
 * Checks how a build was delivered: a pull request or a pushed commit
 * (puddleworks-factory#228), never both. A pushed commit is the URL of one
 * commit, `.../commit/<40 hex>`, and of `commit`, the reviewed one, when that
 * is given in full or in short. Neither is accepted for a repository that is
 * not on GitHub.
 */
function checkDelivery(
  args: { pullRequest?: string; pushedCommit?: string; commit?: string },
  repository: string | undefined,
): void {
  // An Amp project gets no PR and no push to main from Factory (ADR 0026).
  if (
    (args.pullRequest || args.pushedCommit) && repository &&
    githubRepo(repository) === null
  ) {
    throw new Error(
      `${repository} is not a GitHub repo: a person pushes its branch, so ` +
        "there is no pullRequest or pushedCommit to give. Leave both out. " +
        "Nothing was recorded.",
    );
  }
  if (args.pullRequest && args.pushedCommit) {
    throw new Error(
      "Give pullRequest or pushedCommit, not both: a build is delivered by " +
        "a pull request or by pushing the reviewed commit to the default " +
        "branch. Nothing was recorded.",
    );
  }
  if (args.pullRequest) checkLink("pullRequest", args.pullRequest, PR_EXAMPLE);
  if (args.pushedCommit) {
    checkLink("pushedCommit", args.pushedCommit, COMMIT_EXAMPLE);
    const sha = args.pushedCommit.match(/\/commit\/([0-9a-f]{40})$/)?.[1];
    if (!sha) {
      throw new Error(
        `pushedCommit "${args.pushedCommit}" is not the URL of one commit, ` +
          `such as ${COMMIT_EXAMPLE} with the full 40-character hash. ` +
          "Nothing was recorded.",
      );
    }
    const commit = args.commit?.toLowerCase();
    if (commit && /^[0-9a-f]{7,40}$/.test(commit) && !sha.startsWith(commit)) {
      throw new Error(
        `pushedCommit names commit ${sha}, not ${args.commit}, the commit ` +
          "reviewed: give the URL of the commit that was pushed. Nothing was " +
          "recorded.",
      );
    }
  }
}

/** Where the drafted CI is, and what a repo made from the template has too. */
const CI_FILE = ".github/workflows/ci.yml";

/** The puddle-tooling tag the drafted ci.yml runs the publish dry run from. */
const TOOLING_REF = "v0.2.3";

/**
 * CI for a repo that has none: the tests, and a publish dry run with the
 * manifest's visibility. A repo made from puddle-template keeps its own.
 */
function renderCi(opts: RenderOptions): string {
  const tests = "deno test extensions/models/";
  return `name: ci
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  test:
    runs-on: ubuntu-24.04
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          persist-credentials: false
      - uses: denoland/setup-deno@22d081ff2d3a40755e97629de92e3bcbfa7cf2ed # v2.0.5
        with:
          deno-version: 2.9.7 # matches swamp's bundled deno
      - run: ${tests}
  publish:
    uses: puddle-works/puddle-tooling/.github/workflows/publish.yml@${TOOLING_REF}
    with:
      visibility: ${
    opts.visibility ?? "public"
  } # must equal visibility: in manifest.yaml
      dry-run: true # false pushes
      tests: ${tests}
      tooling-ref: ${TOOLING_REF}
    secrets:
      SWAMP_API_KEY: \${{ secrets.SWAMP_API_KEY }}
      SWAMP_SIGNIN_TOKEN: \${{ secrets.SWAMP_SIGNIN_TOKEN }}
`;
}

function renderLicense(repository: string, now: Date): string {
  const owner = new URL(repository).pathname.split("/").filter(Boolean)[0] ??
    new URL(repository).host;
  return `MIT License

Copyright (c) ${now.getUTCFullYear()} ${owner}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`;
}

/**
 * `workflow_form` is deprecated: nothing gives the user a form, so it is
 * drafted as `packaged_script`, a command to run. app-spec/v2 removes it.
 */
function draftedAs(method: DeliveryMethod): DeliveryMethod {
  return method === "workflow_form" ? "packaged_script" : method;
}

function describeMethod(method: DeliveryMethod): string {
  const as = draftedAs(method);
  return as === method
    ? `\`${method}\``
    : `\`${method}\` (deprecated, drafted as \`${as}\`)`;
}

function userHowTo(method: DeliveryMethod): string {
  switch (draftedAs(method)) {
    case "scheduled_workflow":
      return "The app runs on a schedule your builder sets. Each run uses the values below.";
    default:
      return "Your builder will give you a one-line command to run it. It asks for the values below.";
  }
}

function renderReadme(input: AppSpec, n: Names, github: boolean): string {
  const spec = input.specification;
  const settings = spec.settings ?? [];
  const rows = spec.inputs.map((i) =>
    `| ${i.description} | ${i.type} | ${describeDefault(i)} |`
  );
  const globalArgs = settings.map((s) =>
    s.sensitive
      ? `  --global-arg '${s.name}=\${{ vault.get("<vault>", "${s.name}") }}'`
      : `  --global-arg ${s.name}=<${s.name}>`
  );
  const createCmd = [
    `swamp model create ${n.modelType} ${n.instance}`,
    ...globalArgs,
  ].join(" \\\n");
  const runInputs = spec.inputs.filter((i) => i.required).map((i) =>
    ` --input ${i.name}=<${i.name}>`
  ).join("");
  // The draft sets no schedule, so the builder sets one in serve.yaml.
  const scheduleIt = input.delivery.method === "scheduled_workflow"
    ? `
Schedule it. The draft sets no schedule: pick a cron expression (this one runs
daily at 09:00), then restart \`swamp serve\` so it picks up the trigger:

\`\`\`bash
swamp workflow trigger set ${n.entryPointRef} --schedule "0 9 * * *"${runInputs}
\`\`\`
`
    : "";

  return `# ${input.title}

${spec.purpose}

## For the user

${userHowTo(input.delivery.method)}

${
    rows.length
      ? `| What to enter | Kind | Default |\n|---|---|---|\n${
        rows.join("\n")
      }\n`
      : "It needs nothing from you.\n"
  }
**You get:** ${spec.output}

## For the builder

First draft generated by puddleworks-factory from the app spec \`${n.app}\`.
See \`CLAUDE.md\` in the app's repository for the bounded purpose and what is
out of scope.
${
    input.source && agreedAt(input.source, true)
      ? `\n${agreedAt(input.source, true)}\n`
      : ""
  }
- Extension: \`${n.modelType}\` in \`extensions/models/${n.fileBase}.ts\`
- Entry point: workflow \`${n.entryPointRef}\` in
  \`workflows/workflow-${n.slug}.yaml\`
- Delivery method: ${describeMethod(input.delivery.method)}

Create the model instance the workflow runs${
    settings.some((s) => s.sensitive)
      ? " (store each secret in a vault first)"
      : ""
  }:

\`\`\`bash
${createCmd}
\`\`\`

Run it:

\`\`\`bash
swamp workflow run ${n.entryPointRef}${runInputs}
\`\`\`
${scheduleIt}
Test it:

\`\`\`bash
DENO=$(swamp doctor extensions --json | jq -r '.denoPath')
$DENO check extensions/models/${n.fileBase}.ts
$DENO test extensions/models/${n.fileBase}_test.ts
\`\`\`

${
    github
      ? `CI (\`.github/workflows/ci.yml\`) runs the tests and a publish dry run. The
dry run needs two repository secrets, \`SWAMP_API_KEY\` and
\`SWAMP_SIGNIN_TOKEN\`: \`swamp auth token create\` prints both.`
      : `Factory reads test permissions from \`factory-test.json\`, which the
manifest includes in the reviewed package. Add each required Deno permission
flag to its \`testPermissions\` array and keep the test command above consistent.
Use explicit permission flags: named permission sets come from an unreviewed
config file and are not supported by the local contract.
Accept a warning in source or \`quality.yaml\` only where Swamp permits it, so
the publish dry run sees the same acceptance. Run the tests and publish dry run
locally; this repository has no GitHub CI requirement.`
  }
`;
}

/** The file name of the recipe workflow. */
const recipeFileName = (n: { slug: string }) =>
  `workflow-${n.slug}-recipe.yaml`;

/** How to finish the recipe, or why there is none; empty when none was asked for. */
function recipeSection(input: AppSpec, n: Names, fit: RecipeFit): string {
  if (!fit) return "";
  const phrases = (input.specification.recipe?.examples ?? []).map((e) =>
    `- ${q(e.phrase)}: ${e.answer}`
  );
  const agreed = `## Recipe

These phrases were agreed for this app:

${phrases.join("\n")}
`;
  if ("reason" in fit) {
    return `${agreed}
No recipe was drafted, so they don't reach it yet. ${fit.reason}

If the app can answer them with one method after all, write
\`workflows/${recipeFileName(n)}\` by hand, list it in \`manifest.yaml\` and
label the manifest \`${RECIPE_LABEL}\`. Readiness then checks it.

`;
  }
  return `${agreed}
\`workflows/${recipeFileName(n)}\` sends them to \`run\`. To finish it:

1. In its \`puddlerouterRecipe\` tag, set \`each.line\` to one line of the answer,
   using fields of each item in \`items\`, like \`{title}\`, and make
   \`template\` read as the answer should.
2. You may widen \`pattern\`, but must not drop an example phrase.
3. Readiness checks each phrase, and the build result reports how each went.

A recipe calls one method, and has ${RECIPE_BUDGET_SECONDS} s to answer before the router gives up on it.

- If the entry point ends up with several steps, keep one method that does them
  all by calling the code directly, and point the recipe at it. Never start
  \`swamp\` on the same instance from a method: it waits on its own lock until it
  fails.
- If that takes too long, or a step belongs to another extension, add a method
  that answers from the latest stored result (\`context.readResource\`), starts
  nothing new, and says so when nothing has run yet. In the recipe workflow, set
  \`methodName\`, and \`dataName\`, \`each\` and \`template\` to fit it.
- If it needs free text, no recipe can call it: delete the file, take it out of
  the manifest's \`workflows:\` and remove the manifest's \`${RECIPE_LABEL}\` label.
  Readiness says so, and no example is reported.

If the recipe's method changes nothing at all, add \`effects-read\` to the
manifest's labels: the recipe then answers without asking first, and readiness
runs it to time it. Otherwise readiness doesn't run it, so time it yourself on
something safe.

Whoever installs it needs the model instance \`${n.instance}\`${
    input.specification.settings?.length ? " with its settings set" : ""
  }.
A collective other than \`@puddleworks\` also needs an \`allow:\` entry in their
\`puddlerouter.yaml\`.

`;
}

function renderClaude(
  input: AppSpec,
  n: Names,
  fit: RecipeFit,
  github: boolean,
): string {
  const spec = input.specification;
  const settings = spec.settings ?? [];
  const inputs = spec.inputs.map((i) =>
    `- \`${i.name}\` (${i.type}, ${describeDefault(i)}) — ${i.description}`
  );
  const settingLines = settings.map((s) =>
    `- \`${s.name}\`${
      s.sensitive ? " (secret — vault only)" : ""
    } — ${s.description}`
  );

  return `${CLAUDE_BEGIN}
# ${n.app}

${input.title}. Built by puddleworks-factory from the app spec \`${n.app}\`;
the specification below was agreed before it was handed over.
${input.source ? `\n${agreedAt(input.source)}\n` : ""}
## Bounded purpose

${spec.purpose}

## Inputs (the run form)

${inputs.length ? inputs.join("\n") : "None."}

## Settings (set once per model instance)

${settingLines.length ? settingLines.join("\n") : "None."}

## Output

${spec.output}

## Out of scope

${spec.outOfScope.map((o) => `- ${o}`).join("\n")}

Anything on this list, or anything beyond the purpose above, needs a new
spec. Do not add it here, and do not add permissions or secrets the
settings above do not name.

## Finishing the draft

1. Replace the \`run\` stub in \`extensions/models/${n.fileBase}.ts\` with the
   real behaviour. Keep the argument names: the workflow and the run form
   depend on them.
2. Give \`ResultSchema.items\` the shape of the output above, and add tests for
   the behaviour to \`extensions/models/${n.fileBase}_test.ts\`. Leave the
   generated tests as they are: they stub \`run\`, so they keep passing. Tests
   of the behaviour call \`run\` directly with working settings.
3. If the tests need permissions (\`--allow-read\`, \`--allow-net\`, …), add the
   same flags to the "Test it" command in \`README.md\` and to the test commands
   ${
    github ? "in `.github/workflows/ci.yml`" : "in `factory-test.json`"
  }, and, if the repo has a \`Makefile\`, to its
   \`test\` target.
4. \`deno check\` and \`deno test\` must pass before review.

A web UI is Preact rendered on the server, written with \`h()\` in \`.ts\`,
because the swamp registry rejects \`.tsx\`. The Factory's viewer works this
way.

## Builder profile

\`spec/factory.json\` is this app's builder profile: what the extension is the
home for, its methods and what each serves, where new code goes, what
to reuse, its test fixtures and its invariants. Read it before changing the
app, complete the starter the draft wrote, and keep it true as the app
changes; readiness checks it. The Factory's
\`docs/contracts/factory-profile.md\` says what each field holds.

${recipeSection(input, n, fit)}${CLAUDE_END}
`;
}

/**
 * Render the first draft for an app spec. Pure: the clock and
 * the workflow id are passed in.
 */
export function renderDraft(
  input: AppSpec,
  opts: RenderOptions,
): DraftFile[] {
  const { name, delivery } = input;
  if (!SLUG.test(name)) {
    throw new Error(
      `App name "${name}" is not a slug (lowercase letters, digits and hyphens).`,
    );
  }
  const prefix = reservedPrefix(name);
  if (prefix) throw new Error(reservedNameProblem(name, prefix));
  const builtIn = builtInRecipeProblem(name);
  if (builtIn) throw new Error(builtIn);
  const secretName = secretNameProblem("The app name", name);
  if (secretName) throw new Error(secretName);
  if (!DRAFTABLE.includes(delivery.method)) {
    throw new Error(
      `Delivery method "${delivery.method}" has no swamp workflow to draft. ` +
        `Only ${DRAFTABLE.join(", ")} can be drafted.`,
    );
  }
  const scope = scopeOf(opts.typeScope);
  const ref = delivery.entryPointRef ?? name;
  const slug = ref.startsWith(`${scope}/`) ? ref.slice(scope.length + 1) : ref;
  if (!SLUG.test(slug)) {
    throw new Error(
      `entryPointRef "${ref}" must be a slug or ${scope}/<slug>, so it can ` +
        `name the workflow file and carry the package's collective.`,
    );
  }
  const secretRef = secretNameProblem("The entryPointRef", slug);
  if (secretRef) throw new Error(secretRef);
  checkLink("repository", opts.repository, REPO_EXAMPLE);
  const problems = specificationProblems(input.specification);
  if (problems.length > 0) {
    throw new Error(
      `The specification needs fixing before a draft:\n- ${
        problems.join("\n- ")
      }`,
    );
  }

  const n: Names = {
    app: name,
    fileBase: name.replaceAll("-", "_"),
    modelType: `${scope}/${name}`,
    instance: `${name}-model`,
    slug,
    entryPointRef: `${scope}/${slug}`,
    version: versionFor(opts.now),
  };
  const fit = recipeFit(input.specification);
  const recipeFits = !!fit && "pattern" in fit;
  const github = githubRepo(opts.repository) !== null;
  return [
    {
      path: `extensions/models/${n.fileBase}.ts`,
      content: renderExtension(input, n),
    },
    {
      path: `extensions/models/${n.fileBase}_test.ts`,
      content: renderTests(input, n),
    },
    {
      path: `workflows/workflow-${n.slug}.yaml`,
      content: renderWorkflow(input, n, opts.uuid),
    },
    {
      path: "manifest.yaml",
      content: renderManifest(input, n, opts, recipeFits),
    },
    { path: "README.md", content: renderReadme(input, n, github) },
    {
      path: appDefinitionFile(n.app),
      content: renderAppDefinition(input, n),
    },
    {
      path: "LICENSE",
      content: renderLicense(opts.repository, opts.now),
      existing: "keep",
    },
    {
      path: "CLAUDE.md",
      content: renderClaude(input, n, fit, github),
      existing: "section",
    },
    ...(github
      ? [{
        path: CI_FILE,
        content: renderCi(opts),
        existing: "keep" as const,
      }]
      : [{
        path: "factory-test.json",
        content: JSON.stringify({ testPermissions: [] }, null, 2) + "\n",
        existing: "keep" as const,
      }]),
    {
      // Running the app for real (step 7 of the skill) creates its model
      // instance under models/, which may hold settings for this machine.
      // The leading slash keeps extensions/models/ in the repo (#222).
      path: ".gitignore",
      content:
        "# The model instance a real run creates stays on this machine.\n" +
        "/models/\n",
      existing: "lines",
    },
    {
      // The builder profile's starter (#232, ADR 0028), which the builder
      // completes; one already there is the builder's.
      path: PROFILE_FILE,
      content: starterText(input, scope, opts.serves ?? []),
      existing: "keep",
    },
    ...(recipeFits
      ? [{
        path: `workflows/${recipeFileName(n)}`,
        content: renderRecipeWorkflow(
          input,
          n,
          fit,
          opts.recipeUuid ?? crypto.randomUUID(),
        ),
      }]
      : []),
  ];
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

/**
 * What an instance without typeScope is told. There is no default: an app is
 * named for its user's collective, never the builder's (ADR 0009).
 */
export const NEEDS_TYPESCOPE =
  "This model has no typeScope, the collective your apps are published " +
  "under, so it can't run; there is no default. For a model that already " +
  "exists, run swamp model edit <model name> and add typeScope: " +
  '"@your-collective" under globalArguments (or add that line to the ' +
  "model's YAML file under models/). For a new model, pass --global-arg " +
  "'typeScope=\\@your-collective' to swamp model create.";

/** The instance's typeScope; throws NEEDS_TYPESCOPE when it has none. */
function scopeOf(typeScope: unknown): string {
  if (typeof typeScope !== "string" || !/^@[a-z0-9-]+$/.test(typeScope)) {
    throw new Error(NEEDS_TYPESCOPE);
  }
  return typeScope;
}

const GlobalArgsSchema = z.object({
  /** Scope for generated extension types, e.g. `@your-collective`. Required. */
  typeScope: z.string({ error: NEEDS_TYPESCOPE }).regex(/^@[a-z0-9-]+$/, {
    error: NEEDS_TYPESCOPE,
  }).describe(
    "The collective each app is published under, e.g. @your-collective. It " +
      "starts the app's model type, manifest name and workflow name; " +
      "swamp extension push refuses one you are not a member of. Required: " +
      "there is no default.",
  ),
  /**
   * Collectives besides `typeScope` whose extensions are ours, e.g.
   * `["@your-other-collective"]`.
   */
  ourCollectives: z.array(z.string().regex(/^@[a-z0-9-]+$/)).default([])
    .describe(
      "Other collectives whose extensions assess counts as our own, to write " +
        'a recipe in their repo or extend them, e.g. ["@your-other-collective"]. ' +
        "typeScope always is. Defaults to none: typeScope alone.",
    ),
  /**
   * The extensions that have a factory of their own, and where each lives
   * (ADR 0036, Y1588 a). An update to one is handed there.
   */
  ownFactories: z.array(z.object({
    extension: z.string().regex(/^@[a-z0-9-]+(\/[a-z0-9-]+)+$/),
    at: z.url({ protocol: /^https$/ }),
  })).refine(
    (list) => new Set(list.map((f) => f.extension)).size === list.length,
    "each extension is listed once",
  ).default([]).describe(
    "The extensions that have a factory of their own, each with where that " +
      "factory lives, a repo's or an Amp project's https URL, e.g. " +
      '[{"extension": "@your-collective/stock", "at": ' +
      '"https://github.com/your-org/stock"}]. An update to a listed ' +
      "extension is handed to its factory: prefill says where, and extend " +
      "and revise name it and build nothing. Defaults to none: every update " +
      "is built by the main Factory.",
  ),
});

const PrefillArgsSchema = z.object({
  /**
   * A puddleworks.dev/outcome-spec/v1: a file path, an https URL, or the
   * spec itself as inline JSON.
   */
  outcomeSpec: z.string().min(1),
  /** File to write the starter app spec to, as JSON. */
  out: z.string().min(1),
  /** Replace out if it is already there. Default false: it may hold the builder's edits. */
  overwrite: z.boolean().default(false),
});

type PrefillArgs = z.infer<typeof PrefillArgsSchema>;

/** Workflows pass "" for an input left blank; treat it as not given. */
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === "" ? undefined : v), schema.optional());

const SPEC_DIGEST_NEEDED =
  "specDigest must be the SHA-256, in hex, of the spec a person approved: " +
  "sha256sum the spec file when they approve it, and pass that.";

const RenderArgsSchema = z.object({
  /**
   * A puddleworks.dev/app-spec/v1 spec: a file path, an https URL, or the
   * spec itself as inline JSON.
   */
  spec: z.string().min(1),
  /**
   * Absolute real path of the root of a checkout of the app's own repo, whose
   * origin is `repository`. Never the Factory's own checkout.
   */
  targetDir: z.string().min(1),
  /** `https://` URL of the app's repo, written into the manifest. */
  repository: z.string().min(1),
  /** The branch the checkout must have checked out, when given. */
  branch: optional(z.string().min(1)),
  /**
   * The SHA-256, in hex, of the spec a person approved. A spec whose text no
   * longer matches is refused: it is not the one approved.
   */
  specDigest: z.preprocess(
    (v) => (v === "" ? undefined : v),
    z.string({ error: SPEC_DIGEST_NEEDED }).regex(/^[0-9a-f]{64}$/, {
      error: SPEC_DIGEST_NEEDED,
    }),
  ),
  overwrite: z.boolean().default(false),
  /**
   * What the manifest and ci.yml say. Public is the normal outcome (ADR
   * 0008), and nothing is public until the push; private needs a reason,
   * which the visibility check asks for.
   */
  visibility: z.enum(["public", "private"]).default("public"),
});

type RenderArgs = z.infer<typeof RenderArgsSchema>;

const PushCheckArgsSchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  targetDir: optional(z.string().min(1)),
  branch: z.string().min(1),
  head: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
  /** Git's push URL: https, or ssh in either form for GitHub. */
  destination: z.string().regex(
    /^(?:https:\/\/|ssh:\/\/|[A-Za-z0-9_.-]+@github\.com:)[^\s]+$/,
  ),
});

type PushCheckArgs = z.infer<typeof PushCheckArgsSchema>;

const PushCheckSchema = PushCheckArgsSchema.extend({
  targetDir: z.string().min(1),
  repository: z.string().min(1),
  /** The destination's host and path, such as github.com/owner/name: never the raw URL. */
  destination: z.string().min(1),
  checkedAt: z.string(),
});

/**
 * Why a build result can't record `version` as published, from the build's
 * latest readiness check since its latest render (null when there is none),
 * or null when it can (#235, ADR 0031).
 */
function readyProblem(
  name: string,
  check: z.infer<typeof ReadinessSchema> | null,
  version: string,
): string | null {
  const again = "then run this again. Nothing was recorded.";
  if (!check) {
    return `No readiness check of ${name} since its latest draft (render or ` +
      "adoption) is recorded, so nothing says the published build was " +
      `ready: run readiness on the build that was published, ${again}`;
  }
  if (check.version !== version) {
    return `publishedVersion ${version} is not the version this build is (${
      check.version === null
        ? "none, which readiness could read"
        : `${check.version}, which readiness checked`
    }): record the version that was published from this build, or run ` +
      `readiness on the build that was, ${again}`;
  }
  if (!check.ready) {
    const n = check.blockers.length;
    const shown = check.blockers.slice(0, 3).join("; ");
    return `The latest readiness check of ${name}, at ${version}, isn't ` +
      `ready: ${n} blocker${n === 1 ? "" : "s"}: ${shown}${
        n > 3 ? `; and ${n - 3} more` : ""
      }. A build result for a published version needs a ready build: fix ` +
      `them, run readiness again, ${again}`;
  }
  if (!check.contentHash) {
    return `The latest readiness check of ${name} records no content hash, ` +
      "so it can't be tied to what was published: run readiness again, " +
      again;
  }
  return null;
}

/**
 * Why a ready check of `checkout` isn't of the content `buildRef` names, or
 * null when it is: the checkout's HEAD is the commit buildRef resolves to, it
 * holds no change that commit doesn't but for what a reviewer writes, as
 * round allows (Y344 a), and swamp scores it with the content hash readiness
 * recorded (Q235-TIE a, ADR 0031). buildRef isn't repeated, since it may hold
 * a token.
 */
async function tieProblem(
  checkout: string,
  buildRef: string,
  contentHash: string,
  run: GitRun,
  swamp: SwampRun,
): Promise<string | null> {
  const commit = async (ref: string) => {
    const out = await run(
      [
        "rev-parse",
        "--verify",
        "--quiet",
        "--end-of-options",
        `${ref}^{commit}`,
      ],
      checkout,
    );
    return out.code === 0 ? out.stdout.trim() : null;
  };
  const head = await commit("HEAD");
  const ref = await commit(buildRef);
  const where = "the checkout readiness checked";
  if (!ref) {
    return `buildRef doesn't name a commit in ${where}: give the commit that ` +
      "was published, or run readiness on its checkout, then run this again. " +
      "Nothing was recorded.";
  }
  if (ref !== head) {
    return `buildRef is commit ${ref}, not ${head ?? "nothing"}, the HEAD of ` +
      `${where}: run readiness on the commit that was published, then run ` +
      "this again. Nothing was recorded.";
  }
  // What a reviewer writes may be left uncommitted, as round allows.
  const shown = (paths: string[]) =>
    `${paths.slice(0, 5).join(", ")}${paths.length > 5 ? ", ..." : ""}`;
  let changed: string[];
  let unchecked: string[];
  try {
    changed = (await gitStatus(run, checkout)).flatMap((e) => e.paths)
      .filter((path) => !REVIEW_OUTPUT.test(path));
    // git status trusts these flags, so an edit under one isn't listed
    // (review G1): a lowercase tag is assume-unchanged, S skip-worktree.
    unchecked = (await git(run, ["ls-files", "-v", "-z"], checkout))
      .split("\0")
      .filter((e) => /^([a-z]|S) /.test(e))
      .map((e) => e.slice(2))
      .filter((path) => !REVIEW_OUTPUT.test(path));
  } catch (e) {
    // git's last word, without the command and the checkout's path
    // (review H1): only git()'s own prefix goes, so git's words stay whole
    // (#239).
    const message = (e as Error).message;
    const prefix = ` failed in ${checkout}: `;
    const at = message.startsWith("git ") ? message.indexOf(prefix) : -1;
    const said = (at < 0 ? message : message.slice(at + prefix.length))
      .replaceAll(checkout, "the checkout") || "no reason given";
    return `git can't say what changed in ${where} (${said}): run result ` +
      "again. Nothing was recorded.";
  }
  if (changed.length) {
    return `The checkout readiness checked has changes buildRef doesn't hold: ${
      shown(changed)
    }. What was recorded as published must be the commit readiness checked: ` +
      "commit them and run readiness on that commit, or undo them, then run " +
      "this again. Nothing was recorded.";
  }
  if (unchecked.length) {
    return "The checkout readiness checked has files git is told not to " +
      `check: ${shown(unchecked)} (a sparse checkout marks the files it ` +
      "leaves out this way too). An edit to them wouldn't show: clear the " +
      "flag with git update-index --no-assume-unchanged or " +
      "--no-skip-worktree, then run this again. Nothing was recorded.";
  }
  const quality = await qualityOf(checkout, swamp);
  if ("error" in quality) {
    return `${quality.error}, so the content can't be tied to what readiness ` +
      "checked: run result again. Nothing was recorded.";
  }
  if (quality.contentHash !== contentHash) {
    return `swamp scores ${where} as content ${
      quality.contentHash.slice(0, 12)
    }, not ${contentHash.slice(0, 12)}, the content readiness checked: the ` +
      "checkout changed since, so run readiness on the commit that was " +
      "published, then run this again. Nothing was recorded.";
  }
  return null;
}

const ResultArgsSchema = z.object({
  /** The app spec's name, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** https URL of the repository the draft was pushed to. Defaults to the draft's. */
  repository: optional(z.string().min(1)),
  /** Another checkout of the approved repository, when the recorded one has moved. */
  targetDir: optional(z.string().min(1)),
  /** Branch or commit the build is on, e.g. `draft/<name>`; once published, its commit. */
  buildRef: z.string().min(1),
  /** https URL of the pull request, once there is one. */
  pullRequest: optional(z.string()),
  /**
   * https URL of the reviewed commit pushed to the default branch, when the
   * build is delivered by a push rather than a pull request. Never with
   * pullRequest.
   */
  pushedCommit: optional(z.string()),
  /** File to write the build result to as JSON, as well as the resource. */
  out: optional(z.string()),
  /**
   * The version pushed to the registry, once it is published: the version this
   * build is, which readiness found ready since the latest render. Give it with
   * publishedVisibility.
   */
  publishedVersion: optional(z.string().min(1)),
  /**
   * Who can see the package once the build is done, which is not how it was
   * pushed: the publication record's `after`. Give it with publishedVersion.
   */
  publishedVisibility: optional(z.enum(["public", "private"])),
  /** How each of the spec's recipe examples went, once they have been checked. */
  examples: optional(BuildExamplesV2Schema),
});

type ResultArgs = z.infer<typeof ResultArgsSchema>;

const AssessArgsSchema = z.object({
  /**
   * A puddleworks.dev/outcome-spec/v1: a file path, an https URL, or the
   * spec itself as inline JSON.
   */
  outcomeSpec: z.string().min(1),
  /**
   * A JSON file listing each candidate method the builder looked at, with
   * which fit checks it passed. An empty list means none was found.
   */
  candidates: z.string().min(1),
  /**
   * A JSON file with what `@puddleworks/recipes` `match` picked for each
   * example phrasing in the spec: `[{phrase, recipe, extension}]`, recipe
   * null when none matched. Leave blank when the spec has no examples.
   */
  matches: optional(z.string().min(1)),
  /** packaged_script for an app a phrase starts, scheduled_workflow for a timer. */
  delivery: z.enum(["packaged_script", "scheduled_workflow"]),
  /** The name to file it under. Defaults to the request's title as a slug. */
  name: optional(z.string().regex(/^[a-z0-9][a-z0-9-]*$/)),
  /**
   * One of our own extensions the request asks to change, e.g.
   * `@puddleworks/stock-count` or `@puddleworks/aws/ec2`, when the builder knows it is for an app that
   * is already built. With no exact fit the verdict is then
   * extend-our-extension, not build-functionality. Ours are those of the
   * model's own `typeScope` and its `ourCollectives`. When a candidate of ours
   * says it is home, this must name one of those; leave it blank to take the
   * closest.
   */
  extend: optional(ExtensionNameSchema),
});

type AssessArgs = z.infer<typeof AssessArgsSchema>;

const VisibilityArgsSchema = z.object({
  /** The app spec's name, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** `swamp extension quality --json` percentage for the app's manifest. */
  quality: z.number().int().min(0).max(100),
  /**
   * The percentage once the registry awards the provisional points it gives
   * only at push (`.ifProvisionalEarned.percentage`); 0 when there are none.
   */
  provisionalQuality: z.number().int().min(0).max(100).default(0),
  /** The repo's visibility, or unknown when the host was not checked. */
  repoVisibility: z.enum(["public", "private", "unknown"]),
  /**
   * What is decided for the package. Public, the default, also checks the
   * git history and the names.
   */
  decision: z.enum(["public", "private"]).default("public"),
  /** Why this extension is private. Needed, with the next two, when it is. */
  privateReason: optional(z.string()),
  /** How long it stays private. */
  privateUntil: optional(z.string()),
  /** What would make it public. */
  publicWhen: optional(z.string()),
  /**
   * A file, outside the checkout, listing the people, clients and teams that
   * must not be named in public, one a line. Needed for a public decision. A
   * path, so the names are in no command, log or record.
   */
  namesFile: optional(z.string().startsWith("/")),
  /**
   * The app repo checkout to check. Defaults to where the draft was written.
   * Either way it must pass the same checks as render's targetDir, against
   * the draft's repository.
   */
  targetDir: optional(z.string().min(1)),
});

type VisibilityArgs = z.infer<typeof VisibilityArgsSchema>;

const ReviseArgsSchema = z.object({
  /** The app spec's name, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /**
   * The newly agreed puddleworks.dev/outcome-spec/v1 for the same request: a
   * file path, an https URL, or the spec itself as inline JSON.
   */
  outcomeSpec: z.string().min(1),
  /** The app repo checkout to revise. Defaults to where the draft was written. */
  targetDir: optional(z.string().min(1)),
  /**
   * The user's yes to leaving the build in hand, which is not published and
   * will not be, when this turns to another request than the one being built.
   * Without it revise refuses that turn while the build in hand is open. What
   * was left is kept in the requests record.
   */
  leave: z.boolean().default(false),
});

type ReviseArgs = z.infer<typeof ReviseArgsSchema>;

const ExtendArgsSchema = z.object({
  /** The name of the app to change, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /**
   * The agreed puddleworks.dev/outcome-spec/v1 of another request than the
   * one the app was built for: a file path, an https URL, or the spec itself
   * as inline JSON.
   */
  outcomeSpec: z.string().min(1),
  /** The app repo checkout to change. Defaults to where the draft was written. */
  targetDir: optional(z.string().min(1)),
  /**
   * The user's yes to leaving the build in hand, which is not published and
   * will not be. Without it extend refuses while that build is open. What was
   * left is kept in the requests record.
   */
  leave: z.boolean().default(false),
  /**
   * The user's yes to adopting an app of ours this model never drafted, such
   * as one built before Factory or from another swamp repo (#231). Without a
   * draft record extend refuses unless it is given, with targetDir the app's
   * checkout. The draft record is then written from the checkout's
   * manifest.yaml and spec/app-spec.json, and says it was adopted. With a
   * draft record it changes nothing.
   */
  adopt: z.boolean().default(false),
  /**
   * What the request needs that is on the app's out-of-scope list today, as
   * the builder judged it (#168). Any item stops extend: agree taking it off
   * with the user first, then run extend again without it.
   */
  needsOutOfScope: z.array(z.string().min(1)).default([]),
  /**
   * The name step 2 recorded the request's assessment under (its `A`). Its
   * closest method and failed checks go in the change plan; one that isn't
   * there, or isn't to extend this app, is refused.
   */
  assessment: optional(z.string().regex(/^[a-z0-9][a-z0-9-]*$/)),
});

type ExtendArgs = z.infer<typeof ExtendArgsSchema>;

const ProfileArgsSchema = z.object({
  /** The name of the app, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /**
   * The app repo checkout to write spec/factory.json into. Defaults to where
   * the draft was written.
   */
  targetDir: optional(z.string().min(1)),
  /**
   * The user's yes to adopting an app of ours this model never drafted, as
   * extend's adopt (#231, Y352). Without a draft record profile refuses
   * unless it is given, with targetDir the app's checkout. With a draft
   * record it changes nothing.
   */
  adopt: z.boolean().default(false),
});

type ProfileArgs = z.infer<typeof ProfileArgsSchema>;

const PlanReviewArgsSchema = z.object({
  /** The app spec's name, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** The build plan the review is of, as an absolute path. */
  plan: z.string().min(1),
  /** The reviewer's verdict, or pending or failed when there is none. */
  verdict: z.enum(["pass", "concerns", "pending", "failed"]),
  /** A file holding the reviewer's reply, or why there is no review. */
  response: optional(z.string().min(1)),
});

type PlanReviewArgs = z.infer<typeof PlanReviewArgsSchema>;

const ReadinessArgsSchema = z.object({
  /** The app spec's name, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** The review report from the publish dry run: absolute, or relative to targetDir. */
  review: z.string().min(1),
  /** https URL of the app's pull request, shown in the summary. */
  pullRequest: optional(z.string()),
  /**
   * https URL of the reviewed commit pushed to the default branch, shown in
   * the summary, for a build delivered by a push. Never with pullRequest.
   */
  pushedCommit: optional(z.string()),
  /** The reviewed commit, shown in the summary. */
  commit: optional(z.string()),
  /**
   * The app repo checkout to check. Defaults to where the draft was written.
   * Either way it must pass the same checks as render's targetDir, against
   * the draft's repository.
   */
  targetDir: optional(z.string().min(1)),
});

type ReadinessArgs = z.infer<typeof ReadinessArgsSchema>;

const PublicationArgsSchema = z.object({
  /** The app spec's name, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** The outcome owner's publication decision. */
  decision: z.enum(["public", "private"]),
  /**
   * Who said yes to making it public, by name. Required for a public
   * decision: it changes the package's visibility, which can't be undone.
   */
  approvedBy: optional(z.string().trim().min(1)),
  /**
   * The full ID of the commit they said yes to, which was published.
   * Required for a public decision: the visibility check must have passed on
   * exactly that commit.
   */
  commit: optional(z.string().regex(/^[0-9a-f]{40}$/)),
  /**
   * The folder to run swamp in. Defaults to the checkout of the build, which
   * may be gone once its pull request is merged. swamp only asks the
   * registry from there, so any folder that exists will do: nothing in it is
   * read or changed.
   */
  targetDir: optional(z.string().min(1)),
}).refine((a) => a.decision === "private" || a.approvedBy !== undefined, {
  path: ["approvedBy"],
  message:
    "approvedBy must name the person who said yes to making it public: " +
    "ask them first, every time.",
}).refine((a) => a.decision === "private" || a.commit !== undefined, {
  path: ["commit"],
  message:
    "commit must be the full ID of the published commit they said yes to.",
});

type PublicationArgs = z.infer<typeof PublicationArgsSchema>;

/** Where the registry says, to anyone not signed in, whether a package is there. */
const REGISTRY_API = "https://swamp-club.com/api/v1/extensions/";
/** How long the registry API has to answer. */
const REGISTRY_SECONDS = 30;
/** Pages of a package's version list read before giving up. */
const REGISTRY_PAGES = 50;

/** A YYYY.MM.DD.N version as its four numbers, or null. */
function calver(version: string): number[] | null {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return m ? m.slice(1).map(Number) : null;
}

/** Whether CalVer `a` is below `b`, compared as numbers part by part. */
function calverBelow(a: number[], b: number[]): boolean {
  for (let i = 0; i < 4; i++) {
    if (a[i] !== b[i]) return a[i] < b[i];
  }
  return false;
}

/**
 * Why the registry doesn't stand behind `version` of `pkg` as published, or
 * null when it does (#161, ADR 0022). A public package must list the version
 * exactly to someone not signed in. A private one is seen only by its own
 * collective, through swamp, which gives its latest version alone: that must
 * be at least `version`, so a version skipped below the latest isn't caught.
 * An answer that can't be had or read is a reason too: nothing is recorded,
 * and the caller runs result again.
 */
async function unpublishedReason(
  pkg: string,
  version: string,
  visibility: "public" | "private",
  swamp: SwampRun,
  cwd: string,
): Promise<string | null> {
  const unclear = (why: string) =>
    `The registry couldn't say whether ${pkg} ${version} was published (${why}). ` +
    "Nothing was recorded: run result again.";
  if (visibility === "public") {
    for (let page = 1; page <= REGISTRY_PAGES; page++) {
      let res: Response;
      try {
        // No login: the public list, as anyone sees it.
        res = await io.fetch(`${REGISTRY_API}${pkg}/versions?page=${page}`, {
          redirect: "manual",
          signal: AbortSignal.timeout(REGISTRY_SECONDS * 1000),
        });
      } catch (e) {
        return unclear(
          (e as Error).name === "TimeoutError"
            ? `no answer within ${REGISTRY_SECONDS} seconds`
            : safeText((e as Error).message),
        );
      }
      if (res.status === 404) {
        await res.body?.cancel();
        return `The registry doesn't show ${pkg} to someone not signed in, so ` +
          `version ${version} isn't published publicly. Pass the visibility it ` +
          "was published with, or publish it first. Nothing was recorded.";
      }
      if (res.status !== 200) {
        await res.body?.cancel();
        return unclear(`the registry API answered ${res.status}`);
      }
      // deno-lint-ignore no-explicit-any
      const body: any = await res.json().catch(() => null);
      const listed = body?.versions;
      const { total, perPage } = body?.meta ?? {};
      if (
        !Array.isArray(listed) ||
        !listed.every((v) => typeof v?.version === "string") ||
        !Number.isInteger(total) || !Number.isInteger(perPage) || perPage < 1
      ) {
        return unclear("its list of versions couldn't be read");
      }
      if (listed.some((v: { version: string }) => v.version === version)) {
        return null;
      }
      if (listed.length === 0 || page * perPage >= total) {
        return `The registry doesn't list version ${version} of ${pkg} to ` +
          "someone not signed in. Only a version that was pushed is recorded " +
          "as published: check publishedVersion and publishedVisibility. " +
          "Nothing was recorded.";
      }
    }
    return unclear(`its list runs past ${REGISTRY_PAGES} pages`);
  }
  const wanted = calver(version);
  if (!wanted) {
    return `publishedVersion ${version} isn't a YYYY.MM.DD.N version, so it ` +
      "can't be compared with what swamp reports. Nothing was recorded.";
  }
  const out = await swamp(["extension", "version", pkg, "--json"], cwd)
    .catch((e: unknown) => ({
      code: -1,
      stdout: "",
      stderr: safeText((e as Error).message),
    }));
  if (out.code !== 0) {
    return unclear(
      `swamp extension version exited ${out.code}: ${
        safeText((out.stderr || out.stdout).trim()).slice(0, 300)
      }`,
    );
  }
  let latest: unknown;
  try {
    latest = JSON.parse(out.stdout)?.currentPublished;
  } catch {
    return unclear("swamp extension version gave no JSON");
  }
  if (latest === null) {
    return `swamp says ${pkg} has no published version, as you are signed in: ` +
      "a private package is seen only by its own collective. Nothing was recorded.";
  }
  const have = typeof latest === "string" ? calver(latest) : null;
  if (!have) return unclear("swamp's latest version couldn't be read");
  if (calverBelow(have, wanted)) {
    return `swamp says the latest published version of ${pkg} is ${latest}, ` +
      `older than ${version}, so ${version} wasn't pushed. Nothing was recorded.`;
  }
  return null;
}

const PublicationSchema = z.object({
  name: z.string(),
  extension: z.string(),
  decision: z.enum(["public", "private"]),
  approvedBy: z.string().optional(),
  /** The commit they said yes to; for a public decision. */
  commit: z.string().optional(),
  /** The later request whose build this step was of, when it was one. */
  request: z.string().optional(),
  /** The visibility swamp reported before and after. */
  before: z.string().nullable(),
  after: z.string().nullable(),
  /** What the registry API answered with no login: 200 public, 404 private. */
  registryStatus: z.number().int().nullable(),
  problems: z.array(z.string()),
  checkedAt: z.string(),
});

const RoundArgsSchema = z.object({
  /** The app spec's name, as drafted by `render` on this instance. */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /**
   * The user said yes to one more round past the limit. It covers this round
   * only: the next one past the limit needs a yes of its own.
   */
  grant: z.boolean().default(false),
  /** The app repo checkout to review. Defaults to where the draft was written. */
  targetDir: optional(z.string().min(1)),
});

type RoundArgs = z.infer<typeof RoundArgsSchema>;

/**
 * The reuse verdicts that write a recipe or workflow into a repo Factory
 * didn't build, with no draft (#183).
 */
const REUSE_VERDICTS = [
  "recipe-in-our-extension",
  "recipe-in-pack",
  "workflow-in-our-extension",
  "workflow-app",
] as const;

/**
 * What readiness doesn't check in a repo Factory didn't build, since Factory's
 * own apps have it from their draft and template (ADR 0007, RU5 c).
 */
const REUSE_NOT_APPLICABLE = [
  "app definition",
  "builder profile",
  "Makefile targets",
];

const ReuseArgsSchema = z.object({
  /**
   * The build's name, which its records and build result carry, as an app
   * spec's would. Not the name of an app this instance drafted.
   */
  name: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  /** The assessment's verdict the user said yes to. */
  verdict: z.enum(REUSE_VERDICTS),
  /** The package the recipe or workflow goes into, such as `@puddleworks/capture`. */
  extension: BuildResultSchema.shape.extension,
  /** The workflow written, by its name, such as `@puddleworks/capture-standup`. */
  entryPointRef: BuildResultSchema.shape.entryPointRef,
  /** https URL of that package's repository. */
  repository: z.string().min(1),
  /** The checkout of it the build is in: a worktree on the build's branch. */
  targetDir: z.string().min(1),
  /**
   * The agreed puddleworks.dev/outcome-spec/v1: a file path, an https URL, or
   * the spec itself as inline JSON.
   */
  outcomeSpec: z.string().min(1),
  /**
   * The folder, outside the checkout, for the outcome spec and the
   * reviewer's acceptance map: the run's scratch folder. An absolute path.
   */
  specDir: z.string().min(1),
});

type ReuseArgs = z.infer<typeof ReuseArgsSchema>;

/** The part of a visibility resource that readiness needs. */
const VisibilityAnswerSchema = VisibilitySchema.pick({
  targetDir: true,
  repoVisibility: true,
  quality: true,
  provisionalQuality: true,
  decision: true,
  privateReason: true,
  commit: true,
  namesFile: true,
});

/** The parts of a visibility resource publication needs. */
const PublicCheckSchema = VisibilitySchema.pick({
  decision: true,
  canBePublic: true,
  problems: true,
  commit: true,
});

/** Directories the visibility check does not read: git, swamp runtime data, dependencies. */
const UNREAD = new Set([".git", ".swamp", "node_modules"]);

/** Where skills live; only those the manifest ships are read. */
const SKILLS_DIR = ".claude/skills";

/** The `version:` of the manifest.yaml at root, or null when none can be read. */
async function manifestVersionIn(root: string): Promise<string | null> {
  try {
    const manifest = parseYaml(
      await Deno.readTextFile(`${root}/manifest.yaml`),
    ) as { version?: unknown } | null;
    return typeof manifest?.version === "string" ? manifest.version : null;
  } catch {
    return null;
  }
}

/** The skills a manifest.yaml at root lists under `skills:`, if any. */
async function shippedSkills(root: string): Promise<Set<string>> {
  try {
    const manifest = parseYaml(
      await Deno.readTextFile(`${root}/manifest.yaml`),
    ) as { skills?: unknown } | null;
    const skills = Array.isArray(manifest?.skills) ? manifest.skills : [];
    return new Set(skills.filter((s): s is string => typeof s === "string"));
  } catch {
    // No manifest, or not YAML: no skill is shipped. Other checks report it.
    return new Set();
  }
}

/**
 * Text files under root, relative paths, skipping UNREAD, symlinks, large
 * files and binaries, and skills the manifest does not ship. `notRead` says
 * what was skipped and why, except git, swamp runtime data and dependencies,
 * which hold nothing the app ships.
 */
async function textFiles(
  root: string,
  dir = "",
  notRead: string[] = [],
  skills?: Set<string>,
): Promise<
  { files: Array<{ path: string; text: string }>; notRead: string[] }
> {
  skills ??= await shippedSkills(root);
  const files: Array<{ path: string; text: string }> = [];
  for await (const e of Deno.readDir(dir ? `${root}/${dir}` : root)) {
    const path = dir ? `${dir}/${e.name}` : e.name;
    if (UNREAD.has(path)) continue;
    if (dir === SKILLS_DIR && !skills.has(e.name)) {
      notRead.push(`${path}${e.isDirectory ? "/" : ""} (not shipped)`);
      continue;
    }
    if (e.isDirectory) {
      files.push(...(await textFiles(root, path, notRead, skills)).files);
    } else if (e.isSymlink) {
      // Not followed: it may point outside the repo, or at a file it lists twice.
      notRead.push(`${path} (symlink)`);
    } else if (e.isFile) {
      const bytes = await Deno.readFile(`${root}/${path}`);
      if (bytes.length > 512 * 1024) notRead.push(`${path} (over 512 KB)`);
      else if (bytes.includes(0)) notRead.push(`${path} (binary)`);
      else files.push({ path, text: new TextDecoder().decode(bytes) });
    }
  }
  return {
    files: files.sort((a, b) => a.path.localeCompare(b.path)),
    notRead: notRead.sort(),
  };
}

/**
 * The commits on HEAD that origin's default branch does not have: what this
 * build adds, whose author, committer and trailers go public with the repo.
 * Every commit on HEAD when origin's branches were never fetched, none before
 * the first commit, and why git could not say, when it could not.
 */
async function newCommits(
  root: string,
  // Never a repo above the checkout, nor another one (#237).
  run: GitRun = checkoutGit(root),
): Promise<CommitPeople[] | { error: string }> {
  const git = async (...args: string[]) => {
    const out = await run(args, root);
    return { code: out.code, out: out.stdout, err: out.stderr.trim() };
  };
  try {
    const head = await git("rev-parse", "--verify", "--quiet", "HEAD");
    // 1 is an unborn branch: nothing is committed yet.
    if (head.code === 1) return [];
    if (head.code !== 0) return { error: head.err || "git rev-parse failed" };
    let base: string | null = null;
    for (
      const ref of ["refs/remotes/origin/HEAD", "refs/remotes/origin/main"]
    ) {
      if ((await git("rev-parse", "--verify", "--quiet", ref)).code === 0) {
        base = ref;
        break;
      }
    }
    const log = await git(
      "log",
      "--no-show-signature",
      "--format=%h%x1f%an <%ae>%x1f%cn <%ce>%x1f%(trailers:only,unfold)%x1e",
      "HEAD",
      ...(base ? ["--not", base] : []),
    );
    if (log.code !== 0) return { error: log.err || "git log failed" };
    return log.out.split("\x1e").map((r) => r.trim()).filter(Boolean).map(
      (r) => {
        const [sha, author, committer, trailers = ""] = r.split("\x1f");
        return {
          sha,
          author,
          committer,
          trailers: trailers.split("\n").map((t) => t.trim()).filter(Boolean),
        };
      },
    );
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** The names in namesFile, or why they can't be read. The path is given, not the names. */
async function readNames(
  root: string,
  file: string | undefined,
): Promise<string[] | { error: string }> {
  if (file === undefined) {
    return {
      error:
        "pass namesFile, a file outside the checkout listing the people, clients and teams not to name",
    };
  }
  try {
    const real = await Deno.realPath(file);
    if (real.startsWith(`${root}/`)) {
      return {
        error:
          "namesFile is inside the checkout, where it could be published: move it out",
      };
    }
    const list = parseNames(await Deno.readTextFile(real));
    return "error" in list ? list : list.names;
  } catch {
    return { error: "namesFile could not be read" };
  }
}

/** What only a public decision is checked for: the history, and the names in it. */
async function publicFacts(
  context: MethodContext,
  root: string,
  args: {
    decision: "public" | "private";
    repoVisibility: "public" | "private" | "unknown";
    namesFile?: string;
  },
) {
  if (args.decision === "private") return {};
  const shipped = await shippedSkills(root);
  const history = await (context.readHistory ?? readHistory)(root, {
    // Unchecked (an Amp project) reads it all, as for a private repo: only a
    // repo known to be public already has its default branch out.
    repoVisibility: args.repoVisibility === "public" ? "public" : "private",
    // Any other skill that was committed goes public with the repo, shipped
    // or not; swamp's own are public text already.
    skip: (path) => {
      if (!path.startsWith(`${SKILLS_DIR}/`)) return false;
      const skill = path.slice(SKILLS_DIR.length + 1).split("/")[0];
      return !shipped.has(skill) && /^swamp(-|$)/.test(skill);
    },
  });
  return { history, names: await readNames(root, args.namesFile) };
}

/** The commit a history was read at; null when there is none. */
const headOf = (facts: { history?: History | { error: string } }) =>
  facts.history && "head" in facts.history ? facts.history.head : null;

/** Where specs are read from. Tests swap these to avoid the network. */
export const io: SpecIo = {
  readTextFile: (path) => Deno.readTextFile(path),
  stat: (path) => Deno.stat(path),
  fetch: (url, init) => fetch(url, init),
};

interface MethodContext {
  globalArgs: {
    typeScope: string;
    ourCollectives?: string[];
    ownFactories?: OwnFactory[];
  };
  logger: {
    debug: (msg: string, props?: Record<string, unknown>) => void;
    info: (msg: string, props?: Record<string, unknown>) => void;
    warning: (msg: string, props?: Record<string, unknown>) => void;
  };
  writeResource: (
    specName: string,
    name: string,
    data: Record<string, unknown>,
  ) => Promise<{ name: string }>;
  readResource?: (
    instanceName: string,
    version?: number,
  ) => Promise<Record<string, unknown> | null>;
  /** Stands in for swamp in tests. */
  runSwamp?: SwampRun;
  /** Runs the app's tests for readiness; defaults to swamp's bundled deno. */
  runTests?: TestRunner;
  /** Stands in for git in tests. */
  runGit?: GitRun;
  /** Stands in for reading the repo's history, with a fetch, in tests. */
  readHistory?: HistoryReader;
}

/** Where a check runs when it is not given a targetDir, as a start log says it. */
const DRAFT_CHECKOUT = "its draft's checkout";

/** Log, as a warning, the files a check did not read, if there are any. */
function warnNotRead(context: MethodContext, notRead: string[]): void {
  if (notRead.length === 0) return;
  context.logger.warning(
    "Not read, so not checked: {notRead}. Check these by hand before publishing.",
    { notRead: notRead.join(", ") },
  );
}

/** The part of swamp's pre-flight check context the checks use. */
interface CheckContext {
  methodName: string;
  modelType: string;
  modelId: string;
  dataRepository: {
    findAllForModel: (
      type: string,
      modelId: string,
    ) => Promise<Array<{ name: string }>>;
  };
}

/** What a pre-flight check returns. */
interface CheckResult {
  pass: boolean;
  errors?: string[];
}

/** Each resource's schema, by its spec name. */
const SCHEMAS: Record<string, z.ZodType> = {
  assessment: AssessmentSchema,
  prefill: PrefillSchema,
  draft: DraftSchema,
  buildResult: AnyBuildResultSchema,
  visibility: VisibilitySchema,
  readiness: ReadinessSchema,
  planReview: PlanReviewSchema,
  reviewRounds: ReviewRoundsSchema,
  requests: RequestsSchema,
  publication: PublicationSchema,
  reuse: ReuseSchema,
  pushCheck: PushCheckSchema,
};

/** The recipe workflows the manifest in a checkout lists. */
async function listedRecipes(root: string): Promise<string[]> {
  const read = (path: string) =>
    Deno.readTextFile(`${root}/${path}`).catch(() => "");
  const found: string[] = [];
  for (const file of listedWorkflows(await read("manifest.yaml"))) {
    if (isRecipeWorkflow(await read(file))) found.push(file);
  }
  return found;
}

/**
 * The request and spec version each shipped recipe's tag names in its
 * `source`, by file: what ships still says which request, at which version
 * of its spec, it was built for (Y335). A tag with no source names none.
 */
async function shippedTags(root: string): Promise<ShippedTag[]> {
  const out: ShippedTag[] = [];
  for (const file of await listedRecipes(root)) {
    try {
      const wf = parseYaml(await Deno.readTextFile(`${root}/${file}`)) as {
        tags?: { puddlerouterRecipe?: unknown };
      };
      const source = JSON.parse(String(wf?.tags?.puddlerouterRecipe))?.source;
      if (typeof source?.url !== "string") continue;
      out.push({
        file,
        url: source.url,
        ...(typeof source.version === "number"
          ? { version: source.version }
          : {}),
      });
    } catch {
      // A tag that can't be read names no version; readiness says why.
    }
  }
  return out;
}

/**
 * The recipe or recipes a published build shipped, for its build result: each
 * tag's `id` and `empty`, and the agreed phrases the latest check found it
 * answers. The files are the recipe workflows the manifest in `root` lists,
 * and the one the draft recorded. Left out, with a warning, when there is no
 * such file, one can't be read, or a phrase can't be given to one recipe.
 */
async function publishedRecipe(
  draft: DraftRecord,
  root: string,
  examples: Array<{ phrase: string; passed: boolean }> | undefined,
  context: MethodContext,
): Promise<
  { recipe: PublishedRecipe } | { recipes: PublishedRecipe[] } | undefined
> {
  const leftOut = (why: string) => {
    context.logger.warning(
      "The build result leaves out the recipe: {why}",
      { why },
    );
    return undefined;
  };
  const paths = [
    ...new Set([
      ...(draft.recipe?.workflow ? [draft.recipe.workflow] : []),
      ...await listedRecipes(root),
    ]),
  ];
  if (paths.length === 0) {
    return leftOut(
      `no workflow listed in ${root}/manifest.yaml has a puddlerouterRecipe tag`,
    );
  }
  const files: Array<{ path: string; text: string }> = [];
  for (const path of paths) {
    try {
      files.push({ path, text: await Deno.readTextFile(`${root}/${path}`) });
    } catch {
      return leftOut(`${path} could not be read in ${root}`);
    }
  }
  const phrases = (examples ?? []).filter((e) => e.passed).map((e) => e.phrase);
  const found = publishedRecipes(files, phrases);
  return "error" in found ? leftOut(found.error) : found;
}

/**
 * The app definition the package ships, for its build result: its file name
 * and text, from the checkout in `root`. Left out, with a warning, when it
 * isn't there or isn't a valid one.
 */
async function shippedDefinition(
  draft: DraftRecord,
  root: string,
  context: MethodContext,
): Promise<{ file: string; text: string } | undefined> {
  const file = appDefinitionFile(draft.name);
  const leftOut = (why: string) => {
    context.logger.warning(
      "The build result leaves out the app definition: {why}",
      { why },
    );
    return undefined;
  };
  let text: string;
  try {
    text = await Deno.readTextFile(`${root}/${file}`);
  } catch {
    return leftOut(`${file} could not be read in ${root}`);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return leftOut(`${file} is not JSON`);
  }
  const parsed = parseAppDefinition(value);
  if (!parsed.ok) return leftOut(`${file}: ${parsed.problems.join("; ")}`);
  return { file, text };
}

/**
 * A resource as `safeData` gives it, or an error when that does not match
 * the resource's schema. A method that also writes a file checks first, so
 * it writes neither.
 */
function checkedResource<T>(specName: string, data: T): T {
  const clean = safeData(data);
  const checked = SCHEMAS[specName]?.safeParse(clean);
  if (!checked?.success) {
    throw new Error(
      `The Factory built a ${specName} resource that does not match its schema, ` +
        `so it was not written: ${
          safeText(checked?.error.message ?? "no schema")
        }. Report this as a Factory bug.`,
    );
  }
  return clean;
}

/**
 * The context as a method uses it: every log line and resource as `safeText`
 * gives it, so a token in an argument, a spec or a file is never kept, and a
 * resource that does not match its schema refused rather than written.
 * Exported for tests.
 */
export function guarded(context: MethodContext): MethodContext {
  return {
    ...context,
    logger: {
      debug: (msg, props) =>
        context.logger.debug(safeText(msg), props && safeData(props)),
      info: (msg, props) =>
        context.logger.info(safeText(msg), props && safeData(props)),
      warning: (msg, props) =>
        context.logger.warning(safeText(msg), props && safeData(props)),
    },
    writeResource: (specName, name, data) => {
      try {
        return context.writeResource(
          specName,
          name,
          checkedResource(specName, data),
        );
      } catch (e) {
        return Promise.reject(e);
      }
    },
  };
}

/** An error as it may be shown: its message and stack as `safeText` gives them. */
function safeError(e: unknown): Error {
  if (!(e instanceof Error)) return new Error(safeText(String(e)));
  e.message = safeText(e.message);
  if (e.stack) e.stack = safeText(e.stack);
  if (e.cause !== undefined) e.cause = safeError(e.cause);
  return e;
}

/**
 * A method's execute, run with a guarded context, so what it logs, records
 * and throws keeps no secret. Every method first refuses an instance with no
 * usable typeScope, before it reads, writes or calls anything: swamp accepts
 * a model created or saved without typeScope, so every method checks it;
 * swamp itself rejects a malformed value.
 */
function method<A>(
  run: (args: A, context: MethodContext) => Promise<{ dataHandles: unknown[] }>,
) {
  return async (args: A, context: MethodContext) => {
    try {
      scopeOf(context.globalArgs?.typeScope);
      return await run(args, guarded(context));
    } catch (e) {
      throw safeError(e);
    }
  };
}

/**
 * Check a checkout against the repository its draft was rendered for, as
 * render checked it. A draft recorded before render took a repository has
 * nothing to check the origin against, so it is refused.
 */
async function checkDraftTarget(
  root: string,
  draft: { name: string; repository?: string },
): Promise<void> {
  if (draft.repository === undefined) {
    throw new Error(
      `The draft of "${draft.name}" was recorded without its repository, so ` +
        `${root} can't be shown to be its checkout. Run ` +
        "@puddleworks/puddleworks-factory-build for it again with repository set.",
    );
  }
  await checkTarget(root, draft.repository);
}

/**
 * Write text to path, creating its directory first when it names one. With
 * createNew, a file already at path is an AlreadyExists error, not replaced.
 */
async function writeFileIn(
  path: string,
  text: string,
  options: { createNew?: boolean } = {},
): Promise<void> {
  const slash = path.lastIndexOf("/");
  if (slash > 0) await Deno.mkdir(path.slice(0, slash), { recursive: true });
  await Deno.writeTextFile(path, text, options);
}

/** A JSON file holding a list, each item checked against schema. */
async function readList<T extends z.ZodType>(
  path: string,
  schema: T,
  what: string,
): Promise<z.infer<T>[]> {
  if (!(await exists(path))) {
    throw new Error(`Could not read the ${what}: ${path} does not exist.`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(await Deno.readTextFile(path));
  } catch {
    throw new Error(`${path} is not JSON.`);
  }
  const parsed = z.array(schema).safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `${path} is not a list of ${what}: ${parsed.error.message}`,
    );
  }
  return parsed.data;
}

/** `sha256:` and the hex digest of text, as the plan review records it. */
async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return "sha256:" + [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** A text file of a checkout, by its path relative to the checkout. */
interface RepoFile {
  path: string;
  text: string;
}

/**
 * The starter builder profile, as the file's text, for an app laid out as the
 * draft lays it out (#232): render writes it with the draft, and extend for an
 * app that has none.
 */
function starterText(input: AppSpec, scope: string, serves: string[]): string {
  const ref = input.delivery.entryPointRef ?? input.name;
  const slug = ref.startsWith(`${scope}/`) ? ref.slice(scope.length + 1) : ref;
  const base = `extensions/models/${input.name.replaceAll("-", "_")}`;
  const fit = recipeFit(input.specification);
  const profile = starterProfile(input, {
    extension: `${scope}/${input.name}`,
    model: `${base}.ts`,
    tests: `${base}_test.ts`,
    workflow: `workflows/workflow-${slug}.yaml`,
    ...(fit && "pattern" in fit
      ? { recipe: `workflows/${recipeFileName({ slug })}` }
      : {}),
  }, [...new Set(serves)]);
  return JSON.stringify(profile, null, 2) + "\n";
}

/**
 * The app's builder profile as extend finds it: the starter to write when the
 * checkout has none, and what the change plan says of it (#232, Y338).
 */
async function profileFor(
  root: string,
  files: RepoFile[],
  app: AppSpec,
  { scope, serves }: { scope: string; serves: string[] },
): Promise<{ starter: string | null; plan: PlanProfile }> {
  const there = files.find((f) => f.path === PROFILE_FILE);
  let present = there !== undefined;
  if (!present) {
    try {
      await Deno.lstat(`${root}/${PROFILE_FILE}`);
      present = true; // there, but not a file read: readiness says why
    } catch { /* none */ }
  }
  if (!present) {
    const starter = starterText(app, scope, serves);
    const parsed = parseFactoryProfile(JSON.parse(starter));
    return {
      starter,
      plan: parsed.ok
        ? { kind: "starter", profile: parsed.profile }
        : { kind: "broken" },
    };
  }
  let value: unknown = null;
  try {
    value = JSON.parse(there?.text ?? "");
  } catch { /* broken */ }
  const parsed = parseFactoryProfile(value);
  return {
    starter: null,
    plan: parsed.ok ? { kind: "kept", profile: parsed.profile } : {
      kind: "broken",
    },
  };
}

/**
 * Readiness's facts about the builder profile: what blocks, and whether the
 * app has none though its draft, from before render wrote one, needs none.
 */
async function profileFacts(
  root: string,
  files: RepoFile[],
  drafted: string[] | undefined,
): Promise<{ profile: string[]; noProfile?: true }> {
  const required = (drafted ?? []).includes(PROFILE_FILE);
  const { blockers, missing } = await profileBlockers(root, files, {
    required,
  });
  return {
    profile: blockers,
    ...(missing && !required ? { noProfile: true } : {}),
  };
}

/**
 * The request of the highest-version outcome spec in a checkout's spec folders, as a
 * list for a starter profile's `serves`: none when there is no outcome spec
 * with a version and a request id (#232, Y336).
 */
function newestRequest(files: RepoFile[]): string[] {
  let best: { version: number; id: string } | null = null;
  for (const f of files) {
    if (!/(^|\/)outcome-spec\.[^/]*\.json$/.test(f.path)) continue;
    let value: {
      specification?: { version?: unknown };
      request?: { id?: unknown };
    };
    try {
      value = JSON.parse(f.text);
    } catch {
      continue;
    }
    const version = Number(value?.specification?.version);
    const id = value?.request?.id;
    if (!Number.isFinite(version) || typeof id !== "string" || !id) continue;
    if (!best || version > best.version) best = { version, id };
  }
  return best ? [best.id] : [];
}

/**
 * The files of a checkout's spec/ folder and of each request's folder under
 * spec/requests/, with paths relative to the checkout. A folder that isn't
 * there has none.
 */
async function specFiles(root: string): Promise<RepoFile[]> {
  const files: RepoFile[] = [];
  const entries = async (dir: string): Promise<Deno.DirEntry[]> => {
    try {
      return await Array.fromAsync(Deno.readDir(`${root}/${dir}`));
    } catch (e) {
      if (
        e instanceof Deno.errors.NotFound ||
        e instanceof Deno.errors.NotADirectory
      ) return [];
      throw e;
    }
  };
  const filesIn = async (dir: string) => {
    for (const e of await entries(dir)) {
      if (!e.isFile) continue;
      const path = `${dir}/${e.name}`;
      files.push({ path, text: await Deno.readTextFile(`${root}/${path}`) });
    }
  };
  await filesIn(FLAT_DIR);
  for (const e of await entries(REQUESTS_DIR)) {
    if (e.isDirectory) await filesIn(`${REQUESTS_DIR}/${e.name}`);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}

/**
 * The highest agreed version of the outcome spec in one request's folder, or
 * null when it holds none that parses.
 */
function latestAgreed(
  files: RepoFile[],
  dir: string,
): { path: string; spec: OutcomeSpec; raw: OutcomeSpec } | null {
  // raw is the copy as read, with the fields parsing drops.
  let best: { path: string; spec: OutcomeSpec; raw: OutcomeSpec } | null = null;
  for (const f of files) {
    if (!f.path.startsWith(`${dir}/`)) continue;
    if (!/^outcome-spec\.[^/]*\.json$/.test(f.path.slice(dir.length + 1))) {
      continue;
    }
    let value: unknown;
    try {
      value = JSON.parse(f.text);
    } catch {
      continue;
    }
    const parsed = parseOutcomeSpec(value);
    if (!parsed.ok) continue;
    if (
      !best ||
      parsed.spec.specification.version > best.spec.specification.version
    ) {
      best = { path: f.path, spec: parsed.spec, raw: value as OutcomeSpec };
    }
  }
  return best;
}

/**
 * Where step 2's assessment says the change goes (#168): the extension, its
 * closest method (null to add one) and the checks that method failed. Null
 * when no assessment was named. One that isn't there, can't be read, or
 * isn't to extend `extension`, this app's whole package name, is refused.
 */
async function assessedChange(
  context: MethodContext,
  args: { name: string; assessment?: string },
  extension: string,
): Promise<ChangeAt | null> {
  if (args.assessment === undefined) return null;
  const instance = `${RESOURCE_PREFIX.assessment}${args.assessment}`;
  const parsed = AssessmentSchema.safeParse(
    await context.readResource?.(instance),
  );
  if (!parsed.success) {
    throw new Error(
      `No assessment can be read from ${instance}: run step 2's assess with ` +
        `name=${args.assessment}, or leave assessment blank. Nothing was written.`,
    );
  }
  const { verdict, chosen, candidates } = parsed.data;
  // The whole name: the same app name in another collective is another
  // extension.
  if (
    verdict !== "extend-our-extension" || !chosen ||
    chosen.extension !== extension
  ) {
    throw new Error(
      `${instance} is ${verdict}${
        chosen ? ` of ${chosen.extension}` : ""
      }, not to extend ${args.name}: name the assessment of this request ` +
        "for this app. Nothing was written.",
    );
  }
  const row = candidates.find((c) =>
    c.extension === chosen.extension && c.method === chosen.method
  );
  return {
    extension: chosen.extension,
    method: chosen.method,
    failed: chosen.method ? row?.failed ?? [] : [],
  };
}

/** An app's requests record, or null when no later request has changed it. */
async function requestsOf(
  context: MethodContext,
  name: string,
): Promise<RequestsRecord | null> {
  const instance = `${RESOURCE_PREFIX.requests}${name}`;
  const held = await context.readResource?.(instance);
  if (held === null || held === undefined) return null;
  const parsed = RequestsSchema.safeParse(held);
  if (parsed.success) return parsed.data;
  // Taking it as none would file this request's records as the first's.
  throw new Error(
    `${instance} can't be read: ${parsed.error.issues[0]?.message}. ` +
      "Nothing was written or recorded. Look at that record before going on.",
  );
}

/**
 * The build a method works on: the app's draft as the request being built
 * sees it, and where that request's records are.
 */
interface Build {
  /**
   * The draft. For a later request its source, phrases, checkout and time
   * are that request's, as extend or revise recorded them.
   */
  draft: DraftRecord;
  /** The later request being built, or null for the request the app was built for. */
  later: LaterRequest | null;
  /** The app's requests record, when a later request has changed it. */
  recorded: RequestsRecord | null;
  /** Each request's source as recorded: the first request's, then each later one's. */
  sources: SpecSource[];
  /** The instance name of one of this request's records. */
  record: (prefix: string) => string;
}

/**
 * The build in hand for an app. With no requests record, or one that says
 * the first request is being built, it is the draft itself and the records
 * keep the app's own names, as they did before an app could have a later
 * request.
 */
async function buildOf(
  context: MethodContext,
  draft: DraftRecord,
): Promise<Build> {
  const recorded = await requestsOf(context, draft.name);
  const id = recorded?.building ?? null;
  const later = recorded?.requests.find((r) => r.id === id) ?? null;
  if (id !== null && later === null) {
    throw new Error(
      `The requests record of "${draft.name}" says request ${id} is being ` +
        "built but does not hold it. Run " +
        "@puddleworks/puddleworks-factory-extend with that request's outcome " +
        "spec again.",
    );
  }
  const record = (prefix: string) => recordName(prefix, draft.name, id);
  const sources = [
    ...(draft.source ? [draft.source] : []),
    ...(recorded?.requests ?? []).map((r) => r.source),
  ];
  if (later === null) return { draft, later, recorded, sources, record };
  const { recipe: _first, source: _source, ...app } = draft;
  return {
    draft: {
      ...app,
      source: later.source,
      targetDir: later.targetDir,
      renderedAt: later.recordedAt,
      // The draft's recipe answers the first request's phrases. This
      // request's are answered by whatever the builder adds for them.
      ...(later.examples.length
        ? {
          recipe: {
            examples: later.examples,
            pieces: later.pieces,
            reason:
              "This request changes an app that is already built, so no recipe was drafted for its phrases.",
          },
        }
        : {}),
    },
    later,
    recorded,
    sources,
    record,
  };
}

/** The reuse record of `name`, or null when there is none that parses. */
async function reuseOf(
  context: MethodContext,
  name: string,
): Promise<ReuseRecord | null> {
  const parsed = ReuseSchema.safeParse(
    await context.readResource?.(`${RESOURCE_PREFIX.reuse}${name}`),
  );
  return parsed.success ? parsed.data : null;
}

/**
 * The build visibility, round, readiness, publication and result work on: the app's draft, as
 * buildOf has it, or, on a reuse path with no draft, the reuse record
 * standing in for one. A reuse build has no later requests, and its records
 * carry its name as an app's do.
 */
async function anchorOf(
  context: MethodContext,
  name: string,
): Promise<{ build: Build; reuse: ReuseRecord | null }> {
  const raw = context.readResource ? await context.readResource(name) : null;
  const draft = raw ? DraftSchema.safeParse(raw) : null;
  if (draft?.success) {
    return { build: await buildOf(context, draft.data), reuse: null };
  }
  const reuse = await reuseOf(context, name);
  if (!reuse) {
    throw new Error(
      `No draft of "${name}" has been rendered by this model instance. ` +
        "Run @puddleworks/puddleworks-factory-build for the spec first, or, " +
        "for a recipe or workflow written into a repo Factory didn't build, " +
        "@puddleworks/puddleworks-factory-reuse.",
    );
  }
  return {
    build: {
      draft: {
        name,
        specSource:
          `${reuse.specDir}/outcome-spec.v${reuse.source.version}.json`,
        source: reuse.source,
        targetDir: reuse.targetDir,
        repository: reuse.repository,
        modelType: reuse.extension,
        entryPointRef: reuse.entryPointRef,
        files: [],
        overwrote: [],
        renderedAt: reuse.recordedAt,
      },
      later: null,
      recorded: null,
      sources: [reuse.source],
      record: (prefix: string) => recordName(prefix, name, null),
    },
    reuse,
  };
}

/**
 * A reuse build's outcome spec, at the version recorded, and acceptance map,
 * from its scratch folder. They are named as in a folder called `specDir`,
 * the reuse record's name for it: its real path is on the builder's machine,
 * and readiness's summary goes into the pull request. Without a readable
 * outcome spec there is nothing to check the build against, so it blocks.
 */
async function scratchSpec(
  reuse: ReuseRecord,
): Promise<{ dir: string; files: RepoFile[] } | { problem: string }> {
  const dir = "specDir";
  const spec = `outcome-spec.v${reuse.source.version}.json`;
  const files: RepoFile[] = [];
  for (const name of [spec, "acceptance.json"]) {
    const text = await Deno.readTextFile(`${reuse.specDir}/${name}`)
      .catch(() => null);
    if (text !== null) files.push({ path: `${dir}/${name}`, text });
  }
  return latestOutcome(files, dir) ? { dir, files } : {
    problem: `${dir}/${spec}, the agreed outcome spec the reuse workflow ` +
      "wrote to the scratch folder, is missing or can't be read, so there " +
      "are no acceptance criteria to check: put it back.",
  };
}

/**
 * The folder, in a checkout, of the outcome spec and acceptance map of the
 * request being built, given the checkout's spec files (lib/requests.ts).
 */
function specDirFor(
  files: RepoFile[],
  build: { later: LaterRequest | null; recorded: RequestsRecord | null },
): string {
  const found = specDirOf(
    files,
    build.later?.id ?? null,
    build.recorded ? build.recorded.first : undefined,
  );
  if ("problem" in found) throw new Error(found.problem);
  return found.dir;
}

/**
 * Why a checkout is not the one to build the request in hand in, or null when
 * nothing says so. Which request is being built is a pointer on the model,
 * and round, readiness and result take only the app's name, so each asks this
 * before it files anything under that request.
 *
 * A later request's checkout holds its outcome spec, at the version and hash
 * recorded: extend and revise always write it. And a checkout that holds
 * another later request never published is that request's work, since a
 * request's files reach other branches only once it is published and merged.
 */
function checkoutProblem(
  name: string,
  files: RepoFile[],
  build: {
    draft: DraftRecord;
    later: LaterRequest | null;
    recorded: RequestsRecord | null;
  },
): string | null {
  const turn = `If this checkout is for another request of ${name}, run ` +
    "@puddleworks/puddleworks-factory-revise with that request's outcome " +
    "spec first, which makes it the one being built.";
  const later = build.later;
  if (later) {
    const dir = requestDir(later.id);
    const held = latestAgreed(files, dir);
    const what = `${name} is being changed for request ${later.id}, at ` +
      `version ${later.source.version} of its spec, and what is found here ` +
      "would be filed under that request";
    if (!held || held.spec.request.id !== later.id) {
      return `${what}, but ${dir} has no outcome spec of it in this ` +
        "checkout, so this is not that request's work. Check out the " +
        `branch it is being changed on. ${turn}`;
    }
    if (held.spec.specification.version !== later.source.version) {
      return `${what}, but ${dir} holds version ` +
        `${held.spec.specification.version} of its outcome spec in this ` +
        "checkout. Check out the branch with the version recorded; a newer " +
        "agreed version is taken up with " +
        `@puddleworks/puddleworks-factory-revise. ${turn}`;
    }
    if (held.spec.agreement.specHash !== later.source.specHash) {
      return `${what}, but ${held.path} is not the one recorded for that ` +
        "version: its specHash differs. Put back the agreed outcome spec, " +
        "or take up the changed one with " +
        `@puddleworks/puddleworks-factory-revise. ${turn}`;
    }
  }
  // The request the app was built for: the build result takes its source
  // from the draft record, so a checkout moved to another version of the
  // spec by hand would be published as one version and recorded as another,
  // which Capture refuses only after the publish (#225).
  const mismatch = later ? null : sourceMismatch(name, files, build);
  if (mismatch) return mismatch;
  const other = heldUnpublished(files, build.recorded, later?.id ?? null);
  if (other) {
    return `This checkout holds request ${other.id} ` +
      `(${requestDir(other.id)}), which ${name} ` +
      "was being changed for and which has not been published, but the " +
      `request being built is ${
        later ? later.id : "the one the app was built for"
      }: what is found here would be filed under the wrong request. To ` +
      `build request ${other.id} here, run ` +
      "@puddleworks/puddleworks-factory-revise with its outcome spec, which " +
      "makes it the one being built again. Otherwise use a checkout " +
      "without that request's work.";
  }
  return null;
}

/**
 * Why the checkout's spec is not the version the draft record holds, for the
 * request the app was built for, or null when they agree. The build result
 * takes its source from the record, while readiness checks the criteria of
 * the highest outcome spec in the request's folder, agreed or not, so a checkout
 * moved to another version by hand would be published as one version and
 * recorded as another, which Capture refuses only after the publish (#225).
 * A source on one side and none on the other is a mismatch too.
 */
function sourceMismatch(
  name: string,
  files: RepoFile[],
  build: { draft: DraftRecord; recorded: RequestsRecord | null },
): string | null {
  const recorded = build.draft.source;
  const way = "Take the checkout's version up with " +
    "@puddleworks/puddleworks-factory-revise and that version's outcome " +
    "spec, which records it";
  const appSpecText = files.find((f) => f.path === "spec/app-spec.json")?.text;
  let app: { version?: unknown; specHash?: unknown } | null | undefined;
  try {
    const value = appSpecText === undefined
      ? undefined
      : JSON.parse(appSpecText);
    app = value && typeof value === "object" ? value.source ?? null : undefined;
  } catch { /* not JSON: the checks that read the app spec say so */ }
  if (!recorded) {
    if (app && typeof app === "object") {
      return `${name}'s draft record has no source, but spec/app-spec.json ` +
        `in this checkout names version ${app.version} of a spec, so the ` +
        `build result would name none. ${way}.`;
    }
    return null;
  }
  const was = recorded.version;
  if (app === null) {
    return `${name}'s draft record is at version ${was} of its spec, but ` +
      "spec/app-spec.json has no source, so nothing in this checkout says " +
      `which version it is of. ${way}, or put back the app spec of version ${was}.`;
  }
  if (
    app && (app.version !== was || app.specHash !== recorded.specHash)
  ) {
    return `${name}'s draft record is at version ${was} of its spec, but ` +
      `spec/app-spec.json in this checkout names version ${app.version}` +
      (app.version === was ? " with another specHash" : "") +
      `, so the build result would name a version this build is not of. ${way}, ` +
      `or put back the app spec of version ${was}.`;
  }
  const where = specDirOf(files, null, build.recorded?.first);
  const held = "dir" in where ? latestAgreed(files, where.dir) : null;
  if (
    held &&
    (held.spec.specification.version !== was ||
      held.spec.agreement.specHash !== recorded.specHash)
  ) {
    const at = held.spec.specification.version;
    return `${name}'s draft record is at version ${was} of its spec, but ` +
      `${held.path} is version ${at}` +
      (at === was ? " with another specHash" : "") +
      ", and readiness would check its criteria, so the build result would " +
      `name a version this build is not of. ${way}, or remove ${held.path} ` +
      "if it was not agreed.";
  }
  // Readiness reads any copy with a numeric version, agreed or not (D1).
  const read = "dir" in where ? latestOutcome(files, where.dir) : null;
  if (read && read.version !== was) {
    return `${name}'s draft record is at version ${was} of its spec, but ` +
      `${read.path} is version ${read.version}, and readiness would check ` +
      "its criteria, so the build result would name a version this build " +
      `is not of. ${way}, or remove ${read.path} if it was not agreed.`;
  }
  return null;
}

/**
 * A later request, other than `except`, that was never published and whose
 * outcome spec this checkout holds at the version and hash recorded: the
 * checkout is that request's work.
 */
function heldUnpublished(
  files: RepoFile[],
  recorded: RequestsRecord | null,
  except: string | null,
): LaterRequest | null {
  for (const other of recorded?.requests ?? []) {
    if (other.id === except || other.published !== undefined) continue;
    const held = latestAgreed(files, requestDir(other.id));
    if (
      held?.spec.request.id === other.id &&
      held.spec.specification.version === other.source.version &&
      held.spec.agreement.specHash === other.source.specHash
    ) return other;
  }
  return null;
}

/**
 * Refuse a request id the records would not hold as it is given. A request's
 * folder is named from its id as given, and every record holds the id as the
 * redactor leaves it, so an id the redactor changes would have a folder no
 * record names, and two such ids could share one record.
 */
function keptId(id: string, where: string, advice = NEW_ID): void {
  const long = overLong(id);
  if (long !== null) {
    throw new Error(
      `${where} is too long to name a folder and records: ${long} ` +
        `characters as a name, ${MAX_KEY} at most, where a character other ` +
        "than a lower-case letter, digit, hyphen or underscore counts three " +
        `for each of its bytes. Nothing was written. ${advice}`,
    );
  }
  const kept = safeText(id);
  if (kept === id) return;
  throw new Error(
    `${where} can't be used as it is. The Factory hides part of it wherever ` +
      "it records it (what looks like a secret, or the part of a link a " +
      `secret may be pasted into), so its records would hold "${kept}" ` +
      "while the request's folder is named from the id as given, and the " +
      `two would not match. Nothing was written. ${advice}`,
  );
}

/** What to do about a request whose id `keptId` refuses, before it is built. */
const NEW_ID = "Ask for the request to be exported again under an id of " +
  "lower-case letters, digits, hyphens and underscores, which the records " +
  `always keep whole, ${MAX_KEY} characters at most, then run this again ` +
  "with that export.";

/**
 * Refuse the id of the request an app was built for, found at `at`, when a
 * record is about to hold it. That request is built and its id can't change,
 * so the advice is what can still be done with the app.
 */
function keptFirstId(
  name: string,
  first: { spec: OutcomeSpec } | null,
  at: string | null,
  id: string,
): void {
  if (!first) return;
  keptId(
    first.spec.request.id,
    `${at ?? "The outcome spec"}'s request.id, the id of the request ` +
      `${name} was built for,`,
    `${name} can still be revised for the request it was built for while ` +
      "it has no other request, since nothing is then named or recorded " +
      `by that id, but it can't be changed for another one. Build request ` +
      `${id} as an app of its own.`,
  );
}

/**
 * Refuse a checkout that holds a later request never published, other than
 * the one `to` (null for the request the app was built for) that is about to
 * be the one being built: round, readiness and result refuse it there.
 */
function refuseHeld(
  name: string,
  files: RepoFile[],
  recorded: RequestsRecord | null,
  to: string | null,
): void {
  const other = heldUnpublished(files, recorded, to);
  if (!other) return;
  throw new Error(
    `This checkout holds request ${other.id} ` +
      `(${requestDir(other.id)}), which ${name} was being changed for and ` +
      `which has not been published, so ${
        to === null ? "the request the app was built for" : `request ${to}`
      } can't be built in this checkout: round, readiness and result would ` +
      "refuse what they find here. Nothing was written or recorded. Use a " +
      "branch from main, in a checkout without that request's work, and " +
      "run this again there. If that request's work is already on main " +
      "because it was published, record its publish instead: run " +
      "@puddleworks/puddleworks-factory-result with publishedVersion for " +
      `request ${other.id}, then run this again.`,
  );
}

/**
 * Refuse a request given at another version or hash than the records hold
 * for it. What is on record changes only by a revision, which writes what
 * changed; extend and a revise that only turns to a request would otherwise
 * set the record to, or build at, whatever a checkout holds.
 */
function asRecorded(
  name: string,
  id: string,
  held: { version?: number; specHash?: string } | undefined,
  given: { version: number; specHash: string },
  checkout: { dir: string; version: number } | null,
  /** Where the record of it is, for the message. */
  where?: string,
): void {
  if (held?.version === undefined) return;
  const version = held.version !== given.version;
  if (!version && (held.specHash ?? given.specHash) === given.specHash) return;
  throw new Error(
    `${name} already has version ${held.version} of request ${id}'s spec, ` +
      `on record${where ? ` (${where})` : ""}${
        checkout
          ? `, though ${checkout.dir} in this checkout holds version ` +
            `${checkout.version}`
          : ""
      }; this is ${
        version ? `version ${given.version}` : "another spec at that version"
      }. A request's spec changes only by a revision, to a newer version ` +
      `than the one on record: on the branch that holds version ` +
      `${held.version} as recorded, run ` +
      "@puddleworks/puddleworks-factory-revise with the version to build.",
  );
}

/**
 * The builds left so far, once `method` has made `to` the request being built
 * (null for the request the app was built for). Turning away from an open
 * build would have the rest of it filed under `to`, so that is refused, or,
 * on the user's explicit yes (`leave`), recorded as left.
 */
async function leftOnTurning(
  context: MethodContext,
  method: "extend" | "revise",
  draft: DraftRecord,
  recorded: RequestsRecord | null,
  first: { spec: OutcomeSpec } | null,
  to: string | null,
  leave: boolean,
): Promise<RequestsRecord["left"]> {
  const inHand = recorded?.building ?? null;
  const open = inHand === to ? null : await openBuild(context, draft, recorded);
  if (!open) return recorded?.left;
  const of = inHand ?? first?.spec.request.id ?? recorded?.first ?? null;
  if (!leave) {
    throw new Error(
      `${draft.name}'s build${of === null ? "" : ` for request ${of}`} ` +
        `is not finished: ${open.why}. ${method} makes ${
          to === null ? "the request the app was built for" : `request ${to}`
        } the one being built, and the rest of that build would be filed ` +
        "under it. If it is published, record that first " +
        "(@puddleworks/puddleworks-factory-result with " +
        "publishedVersion and publishedVisibility), then run this " +
        "again. If it will not be published, run this again with " +
        "leave=true, the user's yes to leaving it: what was left is " +
        "kept in the requests record.",
    );
  }
  const version = inHand === null
    ? first?.spec.specification.version ?? draft.source?.version
    : recorded?.requests.find((r) => r.id === inHand)?.source.version;
  return [...(recorded?.left ?? []), {
    request: inHand,
    ...(version === undefined ? {} : { version }),
    rounds: open.rounds,
    why: open.why,
    for: to,
    leftAt: new Date().toISOString(),
  }];
}

/** Say that a build was left, once the record that says so is written. */
function logLeft(
  context: MethodContext,
  name: string,
  before: RequestsRecord["left"],
  after: RequestsRecord["left"],
): void {
  const entry = after?.at(-1);
  if (!entry || (after?.length ?? 0) <= (before?.length ?? 0)) return;
  context.logger.info(
    "Left {name}'s build for {request}, on leave=true: {why}",
    {
      name,
      request: entry.request === null
        ? "the request it was built for"
        : `request ${entry.request}`,
      why: entry.why,
    },
  );
}

/**
 * Why the records say the build in hand is open, with its review rounds
 * since its last publish, or null when they say it is finished. extend would
 * take an open build over: round, readiness and result would file the rest
 * of it under the new request.
 *
 * The first request's build is open when no published build result is
 * recorded, or the draft was rendered or revised after it (the viewer's own
 * test of a release). A later request's is open until `result` records its
 * publish on its entry. Either is open while it has review rounds since its
 * last publish.
 */
async function openBuild(
  context: MethodContext,
  draft: DraftRecord,
  recorded: RequestsRecord | null,
): Promise<{ rounds: number; why: string } | null> {
  const inHand = recorded?.building ?? null;
  const reviewed = await reviewRounds(
    context,
    recordName(RESOURCE_PREFIX.reviewRounds, draft.name, inHand),
  );
  const rounds = reviewed
    ? buildRounds(
      reviewed.rounds,
      reviewed.published ?? null,
      reviewed.endedAfter,
    ).length
    : 0;
  const why: string[] = [];
  if (rounds) {
    why.push(
      `it has ${rounds} review round${
        rounds === 1 ? "" : "s"
      } and is not published yet`,
    );
  }
  // An adopted app Factory never drafted has no build of its own in hand,
  // only what is published (#231).
  if (inHand === null && draft.renderedAt !== undefined) {
    const result = AnyBuildResultSchema.safeParse(
      await context.readResource?.(
        `${RESOURCE_PREFIX.buildResult}${draft.name}`,
      ),
    );
    const published = result.success && result.data.published
      ? result.data
      : null;
    if (!published) {
      why.push("no published build result is recorded for it");
    } else if (draft.renderedAt > published.builtAt) {
      why.push(
        `it was drafted or revised (${draft.renderedAt}) after its last ` +
          `published build result (${published.builtAt})`,
      );
    }
  } else {
    const entry = recorded?.requests.find((r) => r.id === inHand);
    if (entry && entry.published === undefined) {
      why.push(
        `it has not been published at version ${entry.source.version} of ` +
          "its spec",
      );
    }
  }
  return why.length ? { rounds, why: why.join(", and ") } : null;
}

/**
 * The request an app was built for, as extend and revise find it: its folder,
 * its newest agreed outcome spec, and the moves that put every file of it
 * still in spec/ into that folder. `files` is the checkout's spec files as
 * they will be once moved.
 *
 * An app built before requests had folders has all of them in spec/. A move
 * that stopped part way has left some there, beside the folder; they are the
 * first request's too, and an outcome spec among them may be its newest.
 */
function firstRequest(
  name: string,
  files: RepoFile[],
  recorded: RequestsRecord | null,
): {
  first: { path: string; spec: OutcomeSpec; raw: OutcomeSpec } | null;
  /** Where the first request's outcome spec is now, before any move. */
  at: string | null;
  moves: Array<[string, string]>;
  files: RepoFile[];
} {
  const found = firstDirOf(files, recorded ? recorded.first : undefined);
  if ("problem" in found) throw new Error(found.problem);
  const held = latestAgreed(files, found.dir);
  if (held) {
    // An id too long to name a folder: its files stay in spec/, as before
    // requests had folders. Whether that will do is the caller's to say.
    const long = overLong(held.spec.request.id);
    if (long !== null && found.dir === FLAT_DIR) {
      return { first: held, at: held.path, moves: [], files };
    }
    if (long !== null) {
      throw new Error(
        `${found.dir} holds the outcome spec of the request ${name} was ` +
          `built for, whose id is too long to name a folder (${long} ` +
          `characters as a name, ${MAX_KEY} at most). Such a request keeps ` +
          `its files in ${FLAT_DIR}/ itself: move them there (git mv), then ` +
          "run this again.",
      );
    }
    // A folder made by hand under the plain id, where the id is written
    // another way, is not the one this request's files are written to.
    const named = requestDir(held.spec.request.id);
    if (found.dir !== FLAT_DIR && found.dir !== named) {
      throw new Error(
        `${found.dir} holds the outcome spec of request ` +
          `${held.spec.request.id}, which ${name} was built for, but that ` +
          `request's folder is ${named}: a folder is named from the request ` +
          "id, with every character other than a lower-case letter, digit, " +
          "hyphen or underscore written as ~ and its bytes in hex, and that " +
          "is where the request's files are read and written. Nothing was " +
          `written. Rename it (git mv ${found.dir} ${named}), then run this ` +
          "again.",
      );
    }
  }
  const left = flatFiles(files);
  const id = held?.spec.request.id ??
    (found.dir === FLAT_DIR ? null : recorded?.first ?? null);
  const at = held?.path ?? null;
  if (id === null || !left.length) {
    return { first: held, at, moves: [], files };
  }
  const dir = requestDir(id);
  for (const path of left) {
    let other: unknown;
    try {
      other = JSON.parse(files.find((f) => f.path === path)!.text);
    } catch {
      continue;
    }
    const parsed = path.endsWith(".json") ? parseOutcomeSpec(other) : null;
    if (parsed?.ok && parsed.spec.request.id !== id) {
      throw new Error(
        `${path} is for request ${parsed.spec.request.id}, not request ` +
          `${id}, which ${name} was built for, so it can't be moved into ` +
          `${dir} with that request's files. Move it to its own request's ` +
          `folder under ${REQUESTS_DIR}/, or remove it, then run this again.`,
      );
    }
  }
  const moves = left.map((path): [string, string] => [
    path,
    `${dir}/${path.slice(FLAT_DIR.length + 1)}`,
  ]);
  const to = new Map(moves);
  const moved = files.map((f) => ({ ...f, path: to.get(f.path) ?? f.path }));
  return { first: latestAgreed(moved, dir), at, moves, files: moved };
}

/**
 * An app spec's `requests` with one request's entry brought up to its
 * source: in its place when it is listed, at the end when it is not.
 */
function listedWith(
  listed: unknown,
  id: string,
  source: { url: string; version: number; specHash: string },
): unknown[] {
  const list = Array.isArray(listed) ? listed : [];
  const entry = { id, ...source };
  return list.some((r) => r?.id === id)
    ? list.map((r) => r?.id === id ? entry : r)
    : [...list, entry];
}

/**
 * Stop before anything is written when the spec updates an extension that
 * has a factory of its own: that factory builds it (ADR 0036, Y1588 a).
 */
function handOff(outcome: OutcomeSpec, factories: OwnFactory[] = []): void {
  const { factory, extension } = routeOf(outcome, factories);
  if (factory) {
    throw new Error(
      `${ownFactoryAt(extension!, factory)} Nothing was written.`,
    );
  }
}

/** A requests record's list with one request recorded: in its place, or last. */
function withRequest(
  requests: LaterRequest[],
  entry: LaterRequest,
): LaterRequest[] {
  return requests.some((r) => r.id === entry.id)
    ? requests.map((r) => r.id === entry.id ? entry : r)
    : [...requests, entry];
}

/**
 * spec/app-spec.json of a checkout as a JSON object, or an error saying what
 * is wrong with it and which method to run again.
 */
async function appSpecObject(
  root: string,
  method: string,
  // deno-lint-ignore no-explicit-any
): Promise<{ path: string; value: Record<string, any> }> {
  const path = `${root}/spec/app-spec.json`;
  if (!(await exists(path))) {
    throw new Error(`Could not read ${path}: it does not exist.`);
  }
  let value;
  try {
    value = JSON.parse(await Deno.readTextFile(path));
  } catch (e) {
    throw new Error(
      `${path} is not valid JSON (${
        e instanceof Error ? e.message : String(e)
      }). Fix it, then run ${method} again.`,
    );
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(
      `${path} is not a JSON object, so it is not an app spec. ` +
        `Fix it, then run ${method} again.`,
    );
  }
  return { path, value };
}

/**
 * The draft record extend or profile adopts an app of ours with when this
 * model never drafted it (#231, ADR 0025; #234, Y352): from the checkout's
 * manifest.yaml and agreed spec/app-spec.json, saying where each field came
 * from. With no app spec it writes a starter from the manifest and README,
 * for the builder to complete and the user to agree, and stops; `method`
 * names the one to run again.
 */
async function adoptedDraft(
  root: string,
  name: string,
  typeScope: string,
  method: "extend" | "profile",
): Promise<DraftRecord> {
  const modelType = `${typeScope}/${name}`;
  // Before it is read here, ahead of checkTarget (#236, #238).
  await refuseManifestProblem(root);
  let manifest: Record<string, unknown> | null = null;
  try {
    const read = parseYaml(await Deno.readTextFile(`${root}/manifest.yaml`));
    if (read && typeof read === "object") {
      manifest = read as Record<string, unknown>;
    }
  } catch { /* said below */ }
  const text = (key: string) =>
    typeof manifest?.[key] === "string" ? manifest[key] as string : null;
  if (!manifest) {
    throw new Error(
      `${root}/manifest.yaml can't be read as YAML, so ${name} can't be ` +
        "adopted from it. Nothing was written.",
    );
  }
  if (text("name") !== modelType) {
    throw new Error(
      `${root}/manifest.yaml names ${
        JSON.stringify(manifest.name ?? null)
      }, not ${modelType}, so this checkout is not ${name}'s and can't be ` +
        "adopted as it. Nothing was written.",
    );
  }
  const version = text("version");
  const repository = text("repository");
  if (!version || !repository) {
    throw new Error(
      `${root}/manifest.yaml has no ${
        version ? "repository" : "version"
      }, which adopting ${name} takes from it. Nothing was written.`,
    );
  }
  checkLink("repository", repository, REPO_EXAMPLE);
  await checkTarget(root, repository);
  const appSpecPath = `${root}/spec/app-spec.json`;
  if (!(await exists(appSpecPath))) {
    const readme = await exists(`${root}/README.md`)
      ? await Deno.readTextFile(`${root}/README.md`)
      : "";
    const title = readme.match(/^# (.+)$/m)?.[1].trim();
    const paragraph = readme.split(/\n\s*\n/).map((p) => p.trim()).find((p) =>
      p !== "" && !/^[#<!|`>-]/.test(p)
    )?.replace(/\s+/g, " ");
    const starter = {
      apiVersion: APP_SPEC_V1,
      kind: "AppSpec",
      name,
      title: title ?? name,
      starter:
        `Written by ${method} from manifest.yaml and README.md. Complete ` +
        `it with what ${name} does today, agree it with the user, then ` +
        "delete this line.",
      specification: {
        purpose: text("description") ?? paragraph ?? "",
        inputs: [],
        output: "",
        outOfScope: [],
        recordedBy: "",
        recordedAt: "",
      },
      delivery: { method: "" },
    };
    await writeSpec(root, [], [[
      "spec/app-spec.json",
      JSON.stringify(starter, null, 2) + "\n",
    ]]);
    throw new Error(
      `${name} has no spec/app-spec.json, so ${method} wrote a starter one ` +
        "there from manifest.yaml and README.md. Complete it with what " +
        `${name} does today, agree it with the user (recordedBy and ` +
        'recordedAt are theirs), delete its "starter" line, commit it, then ' +
        `run ${method} again with adopt=true. Nothing was recorded.`,
    );
  }
  const { value } = await appSpecObject(root, method);
  if ("starter" in value) {
    throw new Error(
      `${appSpecPath} is still the starter ${method} wrote: complete it, ` +
        'agree it with the user, delete its "starter" line, then run ' +
        `${method} again with adopt=true. Nothing was recorded.`,
    );
  }
  const checked = parseAppSpec(value);
  if (!checked.ok) {
    throw new Error(
      `${appSpecPath} is not a valid app spec, so ${name} can't be adopted ` +
        `from it. Nothing was recorded:\n- ${checked.problems.join("\n- ")}`,
    );
  }
  if (checked.spec.name !== name) {
    throw new Error(
      `${appSpecPath} is the app spec of ${checked.spec.name}, not ${name}. ` +
        "Nothing was recorded.",
    );
  }
  const visibility = manifest.visibility === "public" ||
      manifest.visibility === "private"
    ? manifest.visibility
    : undefined;
  const { source } = checked.spec;
  const entryPointRef = checked.spec.delivery.entryPointRef;
  // Scoped as render scopes it: a slug, or one already under the scope.
  const ref = entryPointRef ?? name;
  const slug = ref.startsWith(`${typeScope}/`)
    ? ref.slice(typeScope.length + 1)
    : ref;
  if (!SLUG.test(slug)) {
    throw new Error(
      `${appSpecPath}'s delivery.entryPointRef "${ref}" must be a slug or ` +
        `${typeScope}/<slug>. Nothing was recorded.`,
    );
  }
  return {
    name,
    specSource: appSpecPath,
    ...(source ? { source } : {}),
    targetDir: root,
    repository,
    ...(visibility ? { visibility } : {}),
    modelType,
    entryPointRef: `${typeScope}/${slug}`,
    files: [],
    overwrote: [],
    adopted: {
      adoptedAt: new Date().toISOString(),
      version,
      from: {
        name: "manifest.yaml",
        targetDir: "targetDir",
        version: "manifest.yaml",
        repository: "manifest.yaml",
        ...(visibility ? { visibility: "manifest.yaml" } : {}),
        modelType: "typeScope and name",
        entryPointRef: entryPointRef ? "spec/app-spec.json" : "name",
        ...(source ? { source: "spec/app-spec.json" } : {}),
      },
    },
  };
}

/**
 * The app's draft record here, or with none, on adopt=true and targetDir its
 * checkout, the one extend or profile adopts it with (#231, ADR 0025; #234,
 * Y352). `adopted` is that record, which the caller writes once it has
 * written the rest. `method` names the one to run again.
 */
async function recordOrAdopted(
  context: MethodContext,
  args: { name: string; targetDir?: string; adopt: boolean },
  method: "extend" | "profile",
): Promise<{ draft: DraftRecord; adopted: DraftRecord | null }> {
  const raw = context.readResource
    ? await context.readResource(args.name)
    : null;
  const found = raw ? DraftSchema.safeParse(raw) : null;
  if (found?.success) return { draft: found.data, adopted: null };
  if (raw || !args.adopt) {
    throw new Error(
      `No draft of "${args.name}" has been rendered by this model instance. ` +
        "Run @puddleworks/puddleworks-factory-build for the spec first. " +
        (raw ? "" : "If it is one of our extensions built before " +
          `Factory or from another swamp repo, run ${method} again with ` +
          "targetDir its checkout and adopt=true, the user's yes to " +
          "adopting it: the draft record is then written from the " +
          "checkout's manifest.yaml and spec/app-spec.json."),
    );
  }
  if (!args.targetDir) {
    throw new Error(
      `Adopting ${args.name} needs targetDir, its checkout, since there ` +
        "is no draft record to take it from. Nothing was written.",
    );
  }
  // Adopted on the user's yes when this model never drafted it (#231). Its
  // record goes under the app's own name, so a name the store or the Factory
  // keeps is refused before anything is written, starter included.
  const reserved = reservedPrefix(args.name);
  if (reserved) {
    throw new Error(
      `${reservedNameProblem(args.name, reserved)} Nothing was written.`,
    );
  }
  const adopted = await adoptedDraft(
    args.targetDir.replace(/\/+$/, ""),
    args.name,
    scopeOf(context.globalArgs?.typeScope),
    method,
  );
  return { draft: adopted, adopted };
}

/**
 * Move, then write, files of a checkout's spec/ folder, by paths relative to
 * the checkout. Every path is checked first, so one that would land outside
 * the checkout, or a move onto a file that is there, changes nothing. A move
 * is a plain rename, so git shows it as one.
 */
async function writeSpec(
  root: string,
  moves: Array<[string, string]>,
  writes: Array<[string, string]>,
): Promise<void> {
  for (const [from, to] of moves) {
    await checkOutputPath(root, from);
    await checkOutputPath(root, to);
    if (await exists(`${root}/${to}`)) {
      throw new Error(
        `${to} is already there, so ${from} can't be moved to it. Remove ` +
          "whichever is not the agreed one, then run this again.",
      );
    }
  }
  for (const [path] of writes) await checkOutputPath(root, path);
  for (const [from, to] of moves) {
    await Deno.mkdir(`${root}/${to.slice(0, to.lastIndexOf("/"))}`, {
      recursive: true,
    });
    await Deno.rename(`${root}/${from}`, `${root}/${to}`);
  }
  for (const [path, text] of writes) {
    await writeFileIn(`${root}/${path}`, text);
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await Deno.stat(path);
    return true;
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) return false;
    throw e;
  }
}

/**
 * The rounds record once `version` is published. Publishing ends the build:
 * at a version no round reviewed, `endedAfter` says where (RF3 of #180).
 */
function endedAt(
  recorded: ReviewRoundsRecord,
  version: string,
): ReviewRoundsRecord {
  const { endedAfter: _old, ...rest } = recorded;
  return recorded.rounds.some((r) => r.version === version)
    ? { ...rest, published: version }
    : { ...rest, published: version, endedAfter: recorded.rounds.length };
}

/**
 * The review rounds in the record of that instance name, oldest first, with
 * the version last published. Null when none is recorded yet.
 */
async function reviewRounds(
  context: MethodContext,
  record: string,
): Promise<ReviewRoundsRecord | null> {
  const raw = await context.readResource?.(record);
  const parsed = ReviewRoundsSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** A file's text at a commit, or null when it isn't there. */
async function textAt(
  run: GitRun,
  root: string,
  commit: string,
  path: string,
): Promise<string | null> {
  const out = await run(["show", `${commit}:${path}`], root);
  return out.code === 0 ? out.stdout : null;
}

/**
 * Copy dir to a new temp directory, leaving out git, swamp data and
 * dependencies. Null, with nothing left behind, when a file can't be copied.
 */
async function copyCheckout(root: string): Promise<string | null> {
  const to = await Deno.makeTempDir({ prefix: "factory-carry-" });
  const walk = async (rel: string) => {
    for await (const e of Deno.readDir(rel ? `${root}/${rel}` : root)) {
      const path = rel ? `${rel}/${e.name}` : e.name;
      if (UNREAD.has(path)) continue;
      if (e.isDirectory) {
        await Deno.mkdir(`${to}/${path}`);
        await walk(path);
      } else if (e.isFile) {
        await Deno.copyFile(`${root}/${path}`, `${to}/${path}`);
      }
    }
  };
  try {
    await walk("");
  } catch {
    await Deno.remove(to, { recursive: true });
    return null;
  }
  return to;
}

/**
 * The committed review a version-only change carries over, or null. A
 * complete report of another version, committed in HEAD, qualifies when
 * undoing each file's bump to that version (lib/rounds.ts `onlyBumped`) in a
 * copy of the checkout gives the content hash the report was written for:
 * swamp itself then says nothing else that ships has changed. `counts` says
 * which reports the review rounds stand behind.
 */
async function carriedReview(
  root: string,
  pkg: string,
  version: string,
  run: GitRun,
  swamp: SwampRun,
  counts: (version: string, contentHash: string) => boolean,
): Promise<{ text: string; version: string; contentHash: string } | null> {
  const listed = await run(
    ["ls-tree", "--name-only", "HEAD", "swamp-extension-review/"],
    root,
  );
  if (listed.code !== 0) return null;
  for (const file of listed.stdout.split("\n").filter(Boolean).reverse()) {
    const oldHash = file.match(/-([0-9a-f]{64})\.json$/)?.[1];
    const text = await textAt(run, root, "HEAD", file);
    const oldVersion = text &&
      completeReportVersion(text, pkg, REVIEW_DIMENSIONS);
    if (!oldHash || !text || !oldVersion || oldVersion === version) continue;
    if (!counts(oldVersion, oldHash)) continue;
    const since =
      (await git(run, ["log", "-n1", "--format=%H", "HEAD", "--", file], root))
        .trim();
    const changed =
      (await git(run, ["diff", "--name-only", since, "HEAD"], root))
        .split("\n").filter(Boolean);
    // Without a copy nothing can show the content is the reviewed one, so
    // there is no review to carry.
    const copy = await copyCheckout(root);
    if (copy === null) return null;
    try {
      for (const path of changed) {
        const before = await textAt(run, root, since, path);
        if (before === null || !(await exists(`${root}/${path}`))) continue;
        const after = await Deno.readTextFile(`${root}/${path}`);
        if (onlyBumped(before, after, oldVersion, version)) {
          await Deno.writeTextFile(`${copy}/${path}`, before);
        }
      }
      const quality = await qualityOf(copy, swamp);
      if ("contentHash" in quality && quality.contentHash === oldHash) {
        const report = JSON.parse(text);
        return {
          text: JSON.stringify({ ...report, version }, null, 2) + "\n",
          version: oldVersion,
          contentHash: oldHash,
        };
      }
    } finally {
      await Deno.remove(copy, { recursive: true });
    }
  }
  return null;
}

/**
 * What picks the repo, work tree, index, objects or refs git uses (Y350 c):
 * with one set, the push would read or move something other than the checkout
 * pushCheck checks.
 */
const PUSH_REPO_VARIABLES = [
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_COMMON_DIR",
  "GIT_INDEX_FILE",
  "GIT_OBJECT_DIRECTORY",
  "GIT_NAMESPACE",
];

/** pushCheck's work: see its description. */
async function checkPush(args: PushCheckArgs, context: MethodContext) {
  // Before anything reads the checkout, and naming only the variable: its
  // value is a path.
  const set = PUSH_REPO_VARIABLES.find((name) =>
    Deno.env.get(name) !== undefined
  );
  if (set !== undefined) {
    throw new Error(
      `${set} is set, so git would use another repo, work tree, index or ` +
        "refs than the checkout pushCheck checks. Unset it and run pushCheck " +
        "again. Nothing was recorded.",
    );
  }
  const { build } = await anchorOf(context, args.name);
  const root = (args.targetDir ?? build.draft.targetDir).replace(
    /\/+$/,
    "",
  );
  await checkDraftTarget(root, build.draft);
  const repository = build.draft.repository;
  if (repository === undefined) {
    throw new Error("The draft has no approved repository.");
  }
  // An https URL must carry no login, and no URL a password; ssh and scp
  // forms name the git user.
  const url = URL.canParse(args.destination) ? new URL(args.destination) : null;
  const destination = repoIdentity(args.destination);
  if (
    url?.password || (url?.protocol === "https:" && url.username) ||
    destination === null || destination !== repoIdentity(repository)
  ) {
    throw new Error(
      "The push destination is not the approved repository.",
    );
  }
  // Not checkoutGit (#237, Y350 c): this checks the push the builder will
  // run, with their own environment, so git resolves the destination as that
  // push will; only the variables above are refused.
  await checkPushRequest(context.runGit ?? realGit, root, args);
  // Git compared the raw URL above; the record keeps only its identity, so
  // an ssh user name is never mistaken for a secret, or recorded.
  const record = {
    ...args,
    targetDir: root,
    repository,
    destination,
    checkedAt: new Date().toISOString(),
  };
  if (JSON.stringify(safeData(record)) !== JSON.stringify(record)) {
    throw new Error(
      "The push request cannot be recorded exactly without exposing sensitive data.",
    );
  }
  const handle = await context.writeResource(
    "pushCheck",
    `${RESOURCE_PREFIX.pushCheck}${args.name}`,
    record,
  );
  context.logger.info(
    "The push request for {name} matches the checkout, branch {branch} and head {head}",
    { name: args.name, branch: args.branch, head: args.head },
  );
  return { dataHandles: [handle] };
}

/**
 * The `@puddleworks/puddleworks-factory/draft` model: `assess` decides whether
 * an existing extension already does the job, `prefill` starts an app spec
 * from an outcome spec, `render` writes a first draft from an app spec,
 * `revise` takes an app already built to a newly agreed version of its spec,
 * `planReview` records a review of the build plan against the spec,
 * `visibility` checks whether it can go public, `readiness`
 * says whether the reviewed app is ready to publish, and `result` says where
 * that build went.
 */
export const model = {
  type: "@puddleworks/puddleworks-factory/draft",
  version: "2026.12.29.1",
  upgrades: [
    {
      toVersion: "2026.10.16.2",
      description:
        "Adds the result method and the buildResult resource (build-result/v1). " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.22.1",
      description:
        "Adds the prefill method and resource (outcome-spec/v1 in), and an optional " +
        "source on the draft resource. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.23.1",
      description:
        "Moves to the @puddleworks collective. Drafted READMEs no longer point at " +
        "puddle, scheduled drafts say how to set the schedule, and generated tests " +
        "pin @std versions. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.26.1",
      description:
        "render drafts into the root of the app's own repo (manifest, README, LICENSE " +
        "and a CLAUDE.md section, no puddles/<name>/ folder), takes a required " +
        "repository, writes license and repository into the manifest, and drafts " +
        "private by default. The draft resource records repository and visibility, " +
        "and result defaults its repository to the draft's. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.26.2",
      description:
        "Adds the visibility method and resource (recommend public or private before " +
        "publishing), and publishedVersion and publishedVisibility on result, recorded " +
        "as the build result's published field. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.26.3",
      description:
        "Adds the readiness method and resource (is the independent review complete, " +
        "is every acceptance criterion checked, and a one-screen summary to confirm " +
        "publishing against). No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.27.1",
      description:
        "Deprecates delivery method workflow_form: render drafts it as packaged_script " +
        "(the user guide gives a one-line command) and prefill no longer offers it. " +
        "Specs that use it still parse. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.27.2",
      description:
        "render refuses app names that start with prefill-, build-result-, visibility- " +
        "or readiness-, which would share an instance name with another app's resource, " +
        "and prefill flags a suggested name that does. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.10.30.1",
      description:
        "visibility findings hold only what matched, never the line, so no secret is " +
        "repeated, and an email is kept as its domain; user:password@host, with or " +
        "without a scheme, sk-ant- keys and labelled AWS secret keys count as secrets; " +
        "a password with no user, and a token as a URL's user, count as secrets; " +
        "check details hide any secret they copy; the repository check fails, and " +
        "render and result refuse, a repository that is not a plain https URL (a " +
        "login, query or fragment in it); result and readiness refuse such a " +
        "pullRequest; the secrets check says which files and symlinks it did not " +
        "read. prefill and render follow a spec URL's redirects themselves, refusing " +
        "a hop off https before it is requested, more than 5 hops, or over 30 " +
        "seconds (body included) or 1 MB, and record, log and show the URL without " +
        "its login or query. Every method logs what it starts on. The viewer hides " +
        "secrets and URL logins and queries in records written before this version, " +
        "and says when it cannot read the records. Every log line and resource, the " +
        "build result file, and a spec's link back to where it was agreed, are kept " +
        "with URLs of any scheme stripped of their login and query, and with secrets " +
        "hidden, now also Stripe, Google, GitLab, npm, OpenAI and Slack webhook " +
        "tokens, JWTs, NAME_PASSWORD=… lines and user:password@localhost. readiness " +
        "runs the visibility checks again on the files as they are, so a secret added " +
        "after the visibility check blocks public, and asks for the check again when " +
        "it was for another checkout or by an older Factory. render refuses a " +
        "CLAUDE.md with the Factory's begin marker but no end marker. A secret is " +
        "found by its name on its own and in any case, also in code, headers and " +
        "connection strings, and as a Bearer token; a whole private key, PGP " +
        "included, is hidden; a URL password that looks like a port is hidden, a " +
        "hidden secret or a bracket no longer ends a URL early, and a placeholder " +
        "only excuses the password itself, not the user; placeholders, names of " +
        "secrets and references to where a secret lives are no longer taken for " +
        "secrets, nor is a value without quotes in source code, outside a string " +
        "or comment. " +
        "A URL " +
        "keeps a query parameter that holds no secret. An outcome spec's request " +
        "link must be http or https, and its specHash not empty. Every resource is " +
        "checked against its schema before it, or any file with it, is written, and " +
        "errors hide any secret they repeat. readiness needs a review verdict for " +
        "every dimension, and does not count a commented-out or ignored test, or a " +
        "step inside one. render and prefill refuse or flag an app name, entry point " +
        "or checkout path that reads as a secret, since every record would hide it, " +
        "and render checks its record before it writes any file. visibility and " +
        "readiness log what they did not read as a warning, and the viewer logs a " +
        "failed read as one. readiness says when a manifest's visibility: is empty " +
        "or neither private nor public. visibility and readiness take a manifest " +
        "with no visibility: line as public, since the registry publishes it so. " +
        "A draft-rendered pre-flight check (label " +
        "policy) stops result, visibility and readiness on an instance with no " +
        "draft. render writes every file beside its target first and moves them " +
        "into place only when all are written, so a failed write changes no file, " +
        "and a failed move says which files it already moved. result logs where " +
        "it wrote its out file. visibility and readiness read the skills the " +
        "manifest ships under skills:, and list the others as not shipped. render " +
        "writes .github/workflows/ci.yml (the tests and a publish dry run with the " +
        "manifest's visibility) unless the repo already has one. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.06.1",
      description:
        "An app spec may have a specification.recipe. prefill carries it over from " +
        "an outcome spec, render drafts a recipe workflow from it, with the spec's " +
        "source url and version in the recipe's tag, and readiness checks that each " +
        "phrase reaches the app, in a throwaway repo. readiness also blocks a recipe " +
        "whose app is too slow for the router, when it can run that app, and an app " +
        "with several steps and no recipe. A build result may list how each example " +
        "phrase went. A secret in a test file goes to a separate secrets-in-tests " +
        "check for a person to look at, not the secrets check. The draft record lists " +
        "only the files render wrote, so not a LICENSE or ci.yml it kept. Each " +
        "method logs its start before any I/O. A secret in config beside the tests, " +
        "like tests/.env, fails the secrets check. An app spec's recipe pieces must " +
        "have different names. readiness accepts no recipe only when a required " +
        "input is free text, and blocks otherwise. result leaves out examples from " +
        "a readiness check older than the latest render. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.10.1",
      description:
        "Adds assess, which checks for an existing extension or recipe before " +
        "anything is built, revise, which takes an app already built to a newly " +
        "agreed version of its spec with a change plan, and planReview, which " +
        "records a review of the build plan with the plan's hash. assess and " +
        "planReview each keep a record of their own. render writes only into the " +
        "approved app checkout, refuses a spec whose SHA-256 isn't the specDigest " +
        "a person approved, refuses an app name a built-in recipe has, writes " +
        "TypeScript deno fmt leaves as it is, pins new drafts to puddle-tooling " +
        "v0.2.3, and tells the app that a web UI is Preact rendered on the " +
        "server. visibility, readiness and revise refuse a checkout whose origin " +
        "isn't the draft's repository, and a draft recorded without one. revise " +
        "writes only inside the checkout and, if stopped before its record, can " +
        "be run again to finish. readiness scores and tests the checkout itself, " +
        "takes the review only for the content hash as it is now, says what each " +
        "passed example checked and why the engine dropped a recipe, and blocks " +
        "a recipe with no empty answer. result writes build-result/v2, with the " +
        "recipe (id, the phrases it answers, empty) once published and no router " +
        "evidence on examples; results stored as v1 still read. The " +
        "factory-build skill runs its steps 1 to 13 in order, passes the " +
        "published commit as buildRef, checks the request is still at its agreed " +
        "version before building and publishing, and takes Capture's commands " +
        "from builder-workbench's QUICKSTART.md. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.11.1",
      description:
        "readiness runs the app's tests with the deno permission flags (-A, " +
        "--allow-*, --deny-*) from the tests: line in the app's ci.yml, and " +
        "drops every other word on that line; with no such line they run with " +
        "no permissions, as before. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.12.1",
      description:
        "Every build is held to the public checks: readiness blocks on any " +
        "failed required visibility check, private apps included. emails is a " +
        "new required check, of the files and of each commit origin's default " +
        "branch lacks (origin/HEAD, else origin/main; every commit when neither " +
        "was fetched), and internal-details is now required. revise keeps the " +
        "outcome spec with each person's email blank, an app spec's recordedBy " +
        "is a name, and the readiness summary hides addresses. The new round " +
        "method and round workflow start and record every review round: a build " +
        "has two until it is published, a third needs grant=true, a round starts " +
        "only on a committed checkout whose publish dry run warns of nothing but " +
        "the review, version drift and what ci.yml's accepted-warnings names, " +
        "and a change that only bumps the version carries the last committed " +
        "review over. result with publishedVersion records that version on the " +
        "review rounds, which is where the next build's count starts. readiness " +
        "blocks content with no recorded round. An app can't be named " +
        "review-rounds-*. readiness and round read the tests and " +
        "accepted-warnings inputs of a job in ci.yml as YAML, not the first line " +
        "that looks like one, and the short permission flags -R, -W, -N, -E, -S " +
        "and -I carry over to the test run. revise, run again after it stopped " +
        "before its record, now writes spec/app-spec.json again: until now it " +
        "could record the new version over an old app spec, though the " +
        "2026.11.10.1 note said it finished. That note also said render " +
        "refuses a spec whose SHA-256 isn't the approved specDigest; it does " +
        "so only when specDigest is given. The factory-build skill " +
        "uses the round count in steps 10 to 12, and with its engine setting at " +
        "stagecraft drives a Stagecraft work item on the definition this " +
        "release ships. No data migration required. An app built before this " +
        "release keeps people's addresses in spec/outcome-spec.v*.json, which " +
        "the emails check now fails, private apps included: blank each email " +
        "there, as the skill's step 3 does for a new build, and commit.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.13.1",
      description:
        "round holds a report committed by hand to the limit of two review " +
        "rounds. Once a build has a round, a complete report committed for the " +
        "content counts only when a recorded round is of that content: round no " +
        "longer records it as committed, and a change that only bumps the " +
        "version no longer carries it over. Until now, committing such a report " +
        "after round 2 let changed content through with no third round and no " +
        "grant. A report committed before the build's first round still needs " +
        "no round. No data migration required: recorded rounds are read as " +
        "before.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.23.1",
      description:
        "readiness runs an app's tests with the permissions CI's deno test " +
        "gets, read from the tests input of the ci.yml job that calls " +
        "puddle-tooling's publish.yml, or of the first job that gives it when " +
        "no job calls publish.yml; accepted-warnings is read the same way. " +
        "Only the deno test command's own flags count, not other commands' in " +
        "the same line; combined short flags (-RW), -P/--permission-set and " +
        "--ignore-* are passed as written, and the value of an option such as " +
        "--filter is never a permission. The line is split as sh (which CI " +
        "uses) splits literal text, without running a shell; a carriage " +
        "return is part of a word. When it can't be read that way (a $ or " +
        "backtick outside single quotes, an unmatched quote, a subshell, a " +
        "here-document, &>, a flag-like word the shell could expand, more " +
        "than one deno test, a cd before it, grouped flags like -qR, or -P " +
        "with --config or --no-config), the tests don't run and readiness " +
        "says why. readiness trusts a permission set (-P, --permission-set, " +
        "and so the deno.json test permissions) only from a single plain deno " +
        "test command: one command, with no other command, separator, " +
        "redirection or variable set for it; any other line with -P is " +
        "refused, even a harmless one. When the tests input names a command but no deno test " +
        "(deno task test, say), the tests run with no permissions and the " +
        "summary's new Tests: line says so; until now a permission flag of " +
        "any command in the input was passed on. An app whose " +
        "tests command readiness now refuses must write it as plain deno test " +
        "flags in ci.yml. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.03.1",
      description:
        "render refuses to run without specDigest, the SHA-256 of the spec a " +
        "person approved, and always compares it; the build workflow requires " +
        "the input. assess, prefill and revise recompute an outcome spec's " +
        "specHash from the spec as read and refuse a mismatch. The " +
        "outcome-spec/v1 copy takes Capture's optional specification.kind, " +
        "risk, complexity, security, approvers, environment and " +
        "operationalExpectations; nothing acts on them yet. revise writes its " +
        "outcome-spec copy as read, with emails blanked, so it keeps fields " +
        "Factory doesn't know and still matches its specHash. When the draft " +
        "record names no recipe, result takes the one tagged workflow the " +
        "manifest lists, and logs why whenever it still leaves the recipe " +
        "out. The factory-build skill no longer uses a separate worktree " +
        "manager, and has a " +
        "reviewers setting: subagent, the default, or herdr, which starts a " +
        "fresh read-only Herdr reviewer per round in steps 6 and 10 and " +
        "records its verdict in the agent exchange. No data migration " +
        "required. A build workflow run without specDigest now fails: pass " +
        "the digest, as the skill's step 5 does.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.03.2",
      description:
        'A manual check in spec/acceptance.json may say "after": "publish" ' +
        "when it can only run on the published version. With no passed yet, " +
        "readiness lists it in afterPublish and the summary instead of " +
        "blocking, and result with publishedVersion refuses until the map " +
        "says each one readiness listed passed on that version, with its " +
        "check, by and version. Readiness keeps listing one until it passes " +
        "on the version it checks. Any other after value blocks. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.04.1",
      description:
        "A published build result carries every recipe the app published. " +
        "With several recipe workflows (each one the manifest lists with a " +
        "puddlerouterRecipe tag, and the draft's), it writes recipes: each " +
        "recipe with the agreed phrases its pattern matches, where it left " +
        "the recipe out before. One recipe still goes in recipe. " +
        "build-result/v2 gains the optional recipes field. No data migration " +
        "required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.04.2",
      description:
        "assess counts this model's typeScope among our collectives, with " +
        "@puddleworks and @mesgme. " +
        "Every build ships an app definition, and the first push is always " +
        "private (ADR 0004). render writes <name>.app-definition.json, a " +
        "puddleworks.dev/app-definition/v1 of the spec's settings, and lists " +
        "it in the manifest's additionalFiles; readiness blocks when it is " +
        "missing, not shipped, for another package or disagrees with the " +
        "type's global arguments, and now starts swamp to load the type for " +
        "every app; build results gain optional appDefinition, and result " +
        "writes a copy beside out. Adds the publication method, workflow and " +
        "resource (publication-<name>): after the private push it makes the " +
        "package public only with approvedBy, then asks the registry with no " +
        "login, which has 30 seconds to answer; a step that gave no answer " +
        "is a recorded problem that says whether the package may already be " +
        "public. Its optional targetDir is the folder swamp runs in, the " +
        "build's checkout when left out, and a folder that is gone is " +
        "refused before anything is set. A build result's " +
        "published.visibility is who can see the package after that step: " +
        "result refuses a publishedVisibility that differs from the after " +
        "of the build's publication record, when there is one. A later " +
        "version of a package that is already public is the one case not " +
        "pushed private first, since the registry refuses that: the " +
        "factory-build skill and the Stagecraft definition push it public. " +
        "An app built before this release has no app definition: " +
        "readiness blocks its next build until one is written and listed in " +
        "additionalFiles, as revise's and extend's change plans say. " +
        "A new request can change an app another request built. Adds the " +
        "extend method and workflow: it writes the request's outcome spec " +
        "and a change plan, lists it in the app spec's new optional " +
        "requests, and records it as the request being built in the new " +
        "requests resource (requests-<name>), touching no code. assess " +
        "takes an optional extend naming one of our extensions and may " +
        "give the verdict extend-our-extension, whose chosen.method is " +
        "null and chosen.type may be. Each request's outcome spec, " +
        "acceptance map and change plans are read from " +
        "spec/requests/<request id>/ in the app's repo; an app with them in " +
        "spec/ itself is read as before, and extend and revise move them " +
        "with plain renames. A later request has records of its own, named " +
        "<record>-<name>.<request id>, for round, readiness, result, " +
        "visibility and planReview, with its own two review rounds, and " +
        "its build result names it as source; the first request's records " +
        "keep their names and are not rewritten. Review rounds records gain " +
        "optional request and specDir, readiness records optional request, " +
        "and a later request's entry in the requests record optional " +
        "published, which result sets. A later request's build result names " +
        "the app definition in its own checkout, and its publication is a " +
        "record of its own, with the request in its new optional request. " +
        "revise also takes a later request to " +
        "a newer version, and makes the request it is given the one being " +
        "built. round and result refuse, and readiness blocks, a checkout " +
        "that is not the request's being built, and extend refuses while " +
        "the records say the build in hand is open: review rounds since " +
        "its last publish, no published build result, drafted or revised " +
        "since, or a later request not published. revise refuses the same " +
        "way when it would turn to another request than the one being " +
        "built. extend's and revise's optional leave, the user's yes, " +
        "leaves such a build, and the requests record keeps what was left " +
        "in its optional left. extend and revise also refuse a checkout " +
        "that holds another later request never published, and a request " +
        "given at another version or spec hash than the records hold: " +
        "extend always, revise when it only turns to that request; revise " +
        "also refuses a version below the one on record, and another spec " +
        "at that version. A " +
        "request's folder and records are named from its id, 120 characters " +
        "at most as a name, where a character other than a lower-case " +
        "letter, digit, hyphen or underscore counts three for each byte. " +
        "extend, and revise once the app has a later request, refuse a " +
        "request id that is longer, and one the records would not keep as " +
        "it is given, one the redactor changes; an app with no later " +
        "request is revised whatever its request's id, in spec/ when the id " +
        "is too long to name a folder. Both " +
        "refuse a first request whose folder is not named as its id is " +
        "written; the requests record lists a request once. round carries " +
        "no review, and leaves no copy in the temp folder, when the " +
        "checkout can't be copied. render " +
        "refuses an app name starting requests- or publication-. No data migration " +
        "required: records written before are read as before.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.09.1",
      description:
        "Adds the ourCollectives setting: the collectives besides typeScope " +
        "whose extensions assess counts as our own. A new instance has none, " +
        "so @puddleworks and @mesgme are no longer ours for every team. This " +
        "upgrade gives an existing instance that has no ourCollectives none " +
        "(since 2026.12.24.1; before, @puddleworks and @mesgme), so only its " +
        "own typeScope is ours. " +
        "revise and extend hide an email written anywhere in the outcome " +
        "spec's free text as (email hidden) in the copy and the change " +
        "plan; revise compares the two copies as kept, so its plan lists " +
        "every field that changed, recipe answers and fields this copy of " +
        "the contract doesn't name included, and says when one it can't " +
        "show did. readiness blocks an agreed phrase whose email the copy " +
        "hides when spec/app-spec.json's recipe examples don't carry it. " +
        "render's refusal of an inline spec says its digest is of the text " +
        "exactly as passed. The factory-build skill finds a re-draft's " +
        "branch on origin, as a local branch or in a worktree, and checks " +
        "the app spec for an email before anything is committed.",
      upgradeAttributes: (old: Record<string, unknown>) =>
        "ourCollectives" in old ? old : { ...old, ourCollectives: [] },
    },
    {
      toVersion: "2026.12.22.1",
      description:
        "New extensions go public on one yes, asked before the first push. " +
        "render drafts visibility: public unless told private. visibility " +
        "takes the decision, public by default: a public one also needs the " +
        "whole git history clean and namesFile, a list of names not to " +
        "publish, and a private one needs privateReason, privateUntil and " +
        "publicWhen. readiness blocks a private manifest without them, and " +
        "a public decision checked at another commit. publication needs " +
        "commit for a public decision, and refuses unless the visibility " +
        "check passed for it. No data migration required: visibility and " +
        "readiness records written before are still read, and readiness " +
        "asks for the visibility check again. prefill records who agreed a " +
        "spec as Owner, and revise, extend and reuse keep the outcome spec " +
        "with each person's role in place of their name.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.1",
      description:
        "typeScope is required, with no default: every method of an " +
        "instance without a usable typeScope stops before it reads, writes " +
        "or calls anything, with a message saying how to add it (swamp " +
        "model edit), rather than naming apps for @puddleworks. An instance " +
        "upgraded from before 2026.12.09.1 gets no ourCollectives, where it " +
        "was given @puddleworks and @mesgme (ADR 0009). render, prefill and " +
        "reuse refuse the app name latest, which swamp keeps, before " +
        "anything is written. The factory-build skill stops on a " +
        "factory-build.json without org, template or collective, and on a " +
        "model whose typeScope isn't the collective. No data migration " +
        "required: " +
        "records written before are read as before.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.2",
      description:
        "An instance whose ourCollectives is exactly @puddleworks and " +
        "@mesgme, the list the 2026.12.09.1 upgrade gave it before " +
        "2026.12.24.1, loses that setting, so only its own typeScope is " +
        "ours (ADR 0009). Any other ourCollectives, the same two in another " +
        "order included, is kept. Stored records are read as before.",
      upgradeAttributes: (old: Record<string, unknown>) => {
        const ours = old.ourCollectives;
        if (
          !Array.isArray(ours) || ours.length !== 2 ||
          ours[0] !== "@puddleworks" || ours[1] !== "@mesgme"
        ) return old;
        const { ourCollectives: _given, ...kept } = old;
        return kept;
      },
    },
    {
      toVersion: "2026.12.24.3",
      description:
        "A generated repo piece no longer takes a closing full stop (#229). " +
        "render adds /models/ to the app's .gitignore, so a real run's model " +
        "instance stays out of the repo and doesn't stop round (#222). round " +
        "keeps the round before's report as previous, then removes an " +
        "earlier round's uncommitted report itself, and changed lists a " +
        "committed acceptance map (#221). readiness blocks skeleton " +
        "leftovers in an app's models; the skeleton's run returns the " +
        "result's item type, and its shipped README leaves out a local spec " +
        "address and the CLAUDE.md link (#219). The skill checks a new " +
        "repo's Initial commit for a real address (#230). No data migration " +
        "required: records written before are read as before.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.4",
      description:
        "readiness runs the app's tests in their own process group, stops " +
        "the whole group when they time out, and logs the flags it ran " +
        "them with (#147). A test reaches step 4's no-worktree guard " +
        "(#182). readiness finds the skeleton's stub sentence wherever the " +
        "comment wraps, the shipped README leaves out more local spec " +
        "addresses (IPv4 written as IPv6, ::, a trailing dot, a name with " +
        "no dot, 100.64/10), and the skill's Initial-commit check hides " +
        "only GitHub's no-reply addresses. No data migration required: " +
        "records written before are read as before.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.5",
      description:
        "assess extends the home candidate of ours with the fewest failed " +
        "checks when nothing fits exactly, with no extend input needed; an " +
        "extend input must name a home extension when there is one (#168). " +
        "readiness checks the phrases of every request an app serves. extend " +
        "takes needsOutOfScope, which stops it, and assessment, whose closest " +
        "method and failed checks go in the change plan, which also lists " +
        "what stays compatible and the app's invariants. No data migration " +
        "required: a recorded assessment's candidates read home as false.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.6",
      description:
        "Two behaviour changes. result checks the registry before it " +
        "records a publishedVersion (Y226, ADR 0022), and refuses, saying to " +
        "run it again, when the registry can't be reached or its answer is " +
        "unclear; it also refuses a version that isn't the build's own. readiness takes the tests' permissions from the first CI " +
        "step that runs deno test on extensions/models when ci.yml gives no " +
        "tests input, in every repo, passing over a step CI doesn't run from " +
        "the repo root in bash or sh, and saying so. Also: readiness runs for a reuse build " +
        "from its reuse record (#197); revise keeps what was published on " +
        "record (#144, #179); round logs a committed report it passes over " +
        "(#161); extend names the assessment's whole package; readiness " +
        "keeps no address (#157). No data migration required: records " +
        "written before are read as before.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.7",
      description:
        "readiness passes the tests command's --no-config and --config " +
        "(also -c and --config=) through to deno, so it reads the config CI " +
        "does, and refuses an ambiguous form rather than guess: -qc, " +
        "-cci.json, -c with no file or before --, and a config path the shell " +
        "would expand (#147, ADR 0023). It reads a no-break space or " +
        "byte-order mark in that command as sh does, as part of its word. " +
        "render's shipped README also leaves out more local spec addresses: " +
        "0.0.0.0/8, IPv4 written as [::a.b.c.d] or behind the NAT64 prefix " +
        "64:ff9b::, and the local-use NAT64 block 64:ff9b:1::/48. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.8",
      description:
        "Supersedes 2026.12.24.6 and .7, which were not published, and " +
        "carries their changes. Factory's own CI creates its draft behavior " +
        "with a typeScope, so the sandbox dry run and the Stagecraft drive " +
        "run again; nothing a user runs changes. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.25.1",
      description:
        "readiness and result take pushedCommit, the URL of the reviewed " +
        "commit pushed to the default branch, for a build delivered without " +
        "a pull request (#228); readiness records it and the build result " +
        "carries it. extend takes adopt, the user's yes to adopting an app " +
        "this model never drafted (#231): the draft resource gains adopted, " +
        "and an adopted app's record has no renderedAt. Existing records are " +
        "valid as they are: no data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.25.2",
      description:
        "One release for #220, #232, #225 part 2, #233, #235 and #236. " +
        "Supports approved Amp project origins and adds pushCheck, checks " +
        "the checkout again when recording a result, and records unchecked " +
        "repo visibility (#220). render and extend write a starter builder " +
        "profile, spec/factory.json, which readiness checks (#232). round " +
        "and readiness get back to ready at the published version when only " +
        "spec/ changed (#225 part 2). The spec copy leaves the request's own " +
        "words on its page (#233). result records a published version only " +
        "for a ready build at buildRef's content (#235). A folder at " +
        "manifest.yaml is refused in plain words (#236). Existing records " +
        "are valid as they are: no data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.1",
      description:
        "One release for #238, #240, #237 with #239, and #234. Anything at " +
        "manifest.yaml that isn't a readable file, and a spec that isn't a " +
        "file, are refused in plain words (#238). Every git the Factory " +
        "runs gets a cleared environment: the local reads ignore global and " +
        "system git config, the history check keeps it, the clean check's " +
        "refusal keeps git's whole reason, and pushCheck refuses while " +
        "GIT_DIR, GIT_WORK_TREE, GIT_COMMON_DIR, GIT_INDEX_FILE, " +
        "GIT_OBJECT_DIRECTORY or GIT_NAMESPACE is set (#237, #239). A file " +
        "ignored only in global git config now counts as uncommitted. A new " +
        "profile method and profile workflow write the starter builder " +
        "profile for an app nobody is extending (#234). #240 and the L1 fix " +
        "change only the tests; L3 and M1 correct the docs. Because the " +
        "local reads ignore global config, safe.directory no longer applies " +
        "to them: a checkout owned by another user is refused, and git's " +
        "advice won't help, so run the Factory as the checkout's owner or " +
        "clone it again as yourself. An unreadable manifest.yaml in a " +
        "folder above the checkout is refused too (#238). Existing records " +
        "are valid as they are: no data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.2",
      description:
        "When git refuses a local checkout read because another user owns " +
        "it, Factory now says so in its own words, naming only the folder " +
        "(#242). The history check's local reads do the same: they no longer " +
        "show git's safe.directory advice or the full path. A global " +
        "safe.directory no longer lets the history check read another " +
        "user's checkout, because its local reads now ignore global config " +
        "(#241). Its network calls keep git's words, still use " +
        "global config for connections, and run no hooks or fsmonitor " +
        "commands (#241). The test helpers' git ignores the user's global, " +
        "XDG and system git config, including their hooks and fsmonitor " +
        "settings (#241). " +
        "GIT_CONFIG_COUNT and GIT_CONFIG_PARAMETERS can still reach those " +
        "helpers (#244). Existing records are valid as they are: no data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.3",
      description:
        "2026.12.26.2 was never published: its changes (#241 and #242) ship " +
        "first in 2026.12.26.3, with this release's. When git refuses a " +
        "local checkout read because another user owns it, Factory now also " +
        "needs git's own advice line straight after the fatal line before " +
        "saying so, so an echoed config value no longer fakes the refusal, " +
        "unless it is crafted to echo git's advice line too (#243). " +
        "On Windows with git 2.38 or later, and for a checkout whose path " +
        "holds a line break, the refusal shows git's own message. The test " +
        "helpers' git no longer reads GIT_CONFIG_COUNT or " +
        "GIT_CONFIG_PARAMETERS from the environment, which closes the gap " +
        "named in the 2026.12.26.2 upgrade note above (#244). The Stagecraft " +
        "definition no longer declares spec in two stages, which Stagecraft " +
        "refused in 2026.12.25.2 and 2026.12.26.1, and the unpublished " +
        "2026.12.26.2 build (#246): a lead records a revised app spec as " +
        "revised-spec at implement, and the pr gate and code-review read " +
        "revised-spec when it is recorded and intake's spec otherwise. " +
        "Existing records are valid as they are: no data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.4",
      description:
        "No change to this behavior; the version moves with the package, which adds the gate behavior. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.29.1",
      description:
        "Records which factory builds each request: prefill reads specification.change, " +
        "an update to an extension named in ownFactories is handed to that extension's own " +
        "factory before adoption writes a starter, and any other update is built here and " +
        "recorded as needing a factory of its own; revise records the route too. " +
        "Existing records are valid as they are: no data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
  ],
  globalArguments: GlobalArgsSchema,
  resources: {
    assessment: {
      description:
        "The last check of what an outcome needs built: each existing extension method looked at, whose it is, the fit checks it passed and failed, and the verdict.",
      schema: AssessmentSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    prefill: {
      description:
        "The last starter app spec prefilled from an outcome spec: where it was written and what the builder still has to decide.",
      schema: PrefillSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    draft: {
      description:
        "The last first draft rendered for an app spec: which files were written where.",
      schema: DraftSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    pushCheck: {
      description:
        "A read-only check of the requested checkout, branch, head and effective push destination. This does not approve or perform a push.",
      schema: PushCheckSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    buildResult: {
      description:
        `A ${BUILD_RESULT_V2} (or, recorded before it, v1): what a build produced and where it is, for anyone to read.`,
      schema: AnyBuildResultSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    visibility: {
      description:
        "The last public-or-private check of an app's repo before publishing: the recommendation, each check and what it found.",
      schema: VisibilitySchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    planReview: {
      description:
        "The last review of an app's build plan against its spec: which version of the plan, the verdict and the reviewer's reply. Earlier versions keep the reviews of earlier plans.",
      schema: PlanReviewSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    readiness: {
      description:
        "The last check that an app is ready to publish: the review's verdicts, each acceptance criterion and its tests, the blockers, and a one-screen summary.",
      schema: ReadinessSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    reviewRounds: {
      description:
        "Every adversarial review round of an app, by version and content hash, and what the latest one's reviewer needs: the report skeleton, the round before, the files changed since and the folder of the request's spec. A later request that changes the app has a record of its own.",
      schema: ReviewRoundsSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    requests: {
      description:
        "The requests that changed an app after it was built, as extend and revise recorded them, and which one is being built: its plan review, visibility, review rounds, readiness and build result are records of their own, named <record>-<app>.<request>.",
      schema: RequestsSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    reuse: {
      description:
        "A build that writes a recipe or workflow into a repo Factory didn't build: what stands in for its draft, so visibility, round, publication and result can work from it. Written once.",
      schema: ReuseSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
    publication: {
      description:
        "The last publication step of an app: the decision, who said yes to it, the visibility swamp reported before and after, and what the registry answered someone not signed in. A later request that changes the app has a record of its own.",
      schema: PublicationSchema,
      lifetime: "infinite" as const,
      garbageCollection: 20,
    },
  },
  checks: {
    "draft-rendered": {
      description:
        "Before result, revise, extend, planReview, visibility, round, readiness and publication: this instance has rendered a draft, " +
        "or recorded a reuse build that stands in for one. " +
        "Which app's draft is the method's own check, since checks get no arguments.",
      labels: ["policy"],
      appliesTo: [
        "result",
        "revise",
        "extend",
        "planReview",
        "visibility",
        "round",
        "readiness",
        "publication",
      ],
      execute: async (context: CheckContext): Promise<CheckResult> => {
        let names: string[];
        try {
          names = (await context.dataRepository.findAllForModel(
            context.modelType,
            context.modelId,
          )).map((d) => d.name);
        } catch {
          // The method reads the records too, and says what went wrong.
          return { pass: true };
        }
        const prefixes = Object.values(RESOURCE_PREFIX);
        // A reuse record stands in for a draft (#183).
        if (
          names.some((n) =>
            n.startsWith(RESOURCE_PREFIX.reuse) ||
            !prefixes.some((p) => n.startsWith(p))
          )
        ) {
          return { pass: true };
        }
        return {
          pass: false,
          errors: [
            `No draft has been rendered by this model instance yet, so ${context.methodName} has nothing to work on. ` +
            "Run @puddleworks/puddleworks-factory-build for the spec first.",
          ],
        };
      },
    },
  },
  methods: {
    pushCheck: {
      description:
        "Check an exact proposed push against the draft's approved repository, the current checkout, branch, HEAD and Git's single effective origin push URL, and refuse a checkout with a push refspec or mirror set for origin. Records the checked request; it neither approves nor performs a push, and must be repeated immediately before any separately authorized push.",
      arguments: PushCheckArgsSchema,
      execute: method(async (args: PushCheckArgs, context: MethodContext) => {
        // No URL is logged: a configured push URL can hold a credential.
        const where = { name: args.name, branch: args.branch, head: args.head };
        context.logger.info(
          "Checking the push request for {name}: branch {branch} at {head}",
          where,
        );
        try {
          return await checkPush(args, context);
        } catch (e) {
          context.logger.warning(
            "The push request for {name} was refused; nothing was recorded",
            where,
          );
          throw e;
        }
      }),
    },
    assess: {
      description:
        "Before anything is built, decide from the candidate methods the builder found " +
        "whether one fits an agreed outcome spec exactly: a recipe (or, for a schedule, a " +
        "workflow) in our own extension's repo or in an external pack or app repo. When " +
        "none fits, the verdict is extend-our-extension if a candidate of ours is the " +
        "request's home (the one with the fewest failed checks, then the first listed, " +
        "at its closest method) or extend names one of our own extensions that the " +
        "request changes, and build-functionality if not. Our own " +
        "are those of this model's typeScope and ourCollectives. Changes " +
        "nothing; records the assessment resource.",
      arguments: AssessArgsSchema,
      execute: method(async (args: AssessArgs, context: MethodContext) => {
        const from = sourceLabel(args.outcomeSpec);
        context.logger.info("Assessing what {source} needs built", {
          source: from,
        });
        const { spec: outcome } = await loadOutcomeSpec(args.outcomeSpec, io);
        const candidates = await readList(
          args.candidates,
          CandidateSchema,
          "candidates",
        );
        const matches = args.matches
          ? await readList(args.matches, MatchSchema, "matches")
          : [];
        const phrases = (outcome.specification.recipe?.examples ?? []).map((
          e,
        ) => e.phrase);
        const missing = phrases.filter((p) =>
          !matches.some((m) => m.phrase === p)
        );
        if (missing.length) {
          throw new Error(
            `No match result for ${
              missing.map((p) => `"${p}"`).join(", ")
            }: run match with every example phrasing in the spec.`,
          );
        }
        const name = args.name ?? slugFrom(outcome.request.title);
        // Ours are the collective this model publishes under, which the
        // README has each user set to their own, and any ourCollectives
        // names. Another team's are not (#186).
        const { typeScope, ourCollectives = [] } = context.globalArgs;
        const assessment = assess(
          candidates,
          args.delivery,
          matches,
          [...new Set([...ourCollectives, typeScope])],
          args.extend,
        );
        const record = checkedResource("assessment", {
          name,
          specSource: from,
          delivery: args.delivery,
          ...assessment,
          assessedAt: new Date().toISOString(),
        });
        context.logger.info("Assessment for {name}: {verdict}", {
          name,
          verdict: assessment.verdict,
        });
        const handle = await context.writeResource(
          "assessment",
          `${RESOURCE_PREFIX.assessment}${name}`,
          record,
        );
        return { dataHandles: [handle] };
      }),
    },
    prefill: {
      description:
        "Write a starter app spec from an agreed outcome spec (puddleworks.dev/outcome-spec/v1), " +
        "read from a file, an https URL or inline JSON: what can be copied across, a link back to " +
        "where it was agreed, and blanks for the builder's decisions, which are listed in the " +
        "prefill resource. Refuses to replace out unless overwrite=true.",
      arguments: PrefillArgsSchema,
      execute: method(async (args: PrefillArgs, context: MethodContext) => {
        const from = sourceLabel(args.outcomeSpec);
        context.logger.info("Prefilling from {source} into {out}", {
          source: from,
          out: args.out,
        });
        context.logger.debug("Reading the outcome spec from {source}", {
          source: from,
        });
        const { spec: outcome, source } = await loadOutcomeSpec(
          args.outcomeSpec,
          io,
        );
        if ((await exists(args.out)) && !args.overwrite) {
          throw new Error(
            `Refusing to replace ${args.out}: it may hold the builder's edits. ` +
              "Pass overwrite=true to replace it.",
          );
        }
        const { spec, route, toDecide, warnings } = prefillAppSpec(
          outcome,
          context.globalArgs.ownFactories,
        );
        // swamp keeps the name latest, so a draft could never be recorded
        // under it; refuse before the starter spec is written.
        if (spec.name === SWAMP_RESERVED_NAME) {
          throw new Error(reservedNameProblem(spec.name, SWAMP_RESERVED_NAME));
        }
        const record = checkedResource("prefill", {
          name: spec.name,
          specSource: source,
          out: args.out,
          source: spec.source,
          toDecide,
          warnings,
          route,
          prefilledAt: new Date().toISOString(),
        });
        await writeFileIn(args.out, JSON.stringify(spec, null, 2) + "\n");
        context.logger.info("Prefilled {name} from {source} into {out}", {
          name: spec.name,
          source,
          out: args.out,
        });
        const handle = await context.writeResource(
          "prefill",
          `${RESOURCE_PREFIX.prefill}${spec.name}`,
          record,
        );
        return { dataHandles: [handle] };
      }),
    },
    render: {
      description:
        "Write a first draft (extension, tests, workflow, manifest, README, LICENSE, " +
        "CLAUDE.md section, a starter spec/factory.json, and ci.yml for a GitHub repo or factory-test.json for an Amp project) " +
        "for an app spec, read from a file, an https URL or " +
        "inline JSON, into the root of the app's own repo checkout. The manifest and " +
        "ci.yml say public unless visibility=private; nothing is published. An " +
        "existing LICENSE, ci.yml, factory-test.json or spec/factory.json is kept, but for ci.yml's visibility: line; other files are not " +
        "overwritten unless overwrite=true.",
      arguments: RenderArgsSchema,
      execute: method(async (args: RenderArgs, context: MethodContext) => {
        const { typeScope } = context.globalArgs;
        const from = sourceLabel(args.spec);
        const root = args.targetDir.replace(/\/+$/, "");
        context.logger.info("Drafting from {source} into {targetDir}", {
          source: from,
          targetDir: root,
        });
        if (safeText(root) !== root) {
          throw new Error(
            "The targetDir path reads as a secret, so every record would hide it. " +
              "Use a checkout path without it.",
          );
        }
        context.logger.debug("Checking {targetDir} is the app's checkout", {
          targetDir: root,
        });
        await checkTarget(root, args.repository, args.branch);

        context.logger.debug("Reading the app spec from {source}", {
          source: from,
        });
        const { spec, source, digest } = await loadAppSpec(args.spec, io);
        if (digest !== args.specDigest) {
          // `$(cat FILE)` drops the file's last newline, so an inline spec
          // never has the file's sha256sum.
          const inline = source === "inline"
            ? " An inline spec is hashed exactly as passed, and " +
              '"spec=$(cat FILE)" drops the file\'s last newline: pass the ' +
              "file's path instead, or take the digest with " +
              'S=$(cat FILE); printf %s "$S" | sha256sum.'
            : "";
          throw new Error(
            `The spec at ${from} has changed since it was approved: its SHA-256 is ` +
              `${digest}, not ${args.specDigest}. Agree and approve it again, then render.` +
              inline,
          );
        }
        const files = renderDraft(spec, {
          now: new Date(),
          uuid: crypto.randomUUID(),
          repository: args.repository,
          typeScope,
          visibility: args.visibility,
          serves: newestRequest(await specFiles(root)),
        });

        // What each file's text becomes, or null to leave it as it is.
        const writes: Array<
          { file: string; path: string; text: string | null }
        > = [];
        const present: string[] = [];
        for (const f of files) {
          await checkOutputPath(root, f.path);
          const path = `${root}/${f.path}`;
          const there = await Deno.lstat(path).catch((e) => {
            if (e instanceof Deno.errors.NotFound) return null;
            throw e;
          });
          if (there?.isDirectory) {
            throw new Error(
              `${f.path} is a folder in the checkout, where the draft writes a ` +
                "file. Move it out of the way, then render again. Nothing was " +
                "written.",
            );
          }
          const old = there ? await Deno.readTextFile(path) : null;
          const mode = f.existing ?? "replace";
          if (mode === "lines") {
            const have = new Set((old ?? "").split("\n"));
            const needed = f.content.split("\n")
              .filter((l) => l && !l.startsWith("#"));
            const text = old === null
              ? f.content
              : needed.every((l) => have.has(l))
              ? null
              : `${old}${
                old.endsWith("\n") || old === "" ? "" : "\n"
              }${f.content}`;
            writes.push({ file: f.path, path, text });
          } else if (mode === "section") {
            const placed = placeSection(old, f.content);
            if (placed.replaced) present.push(f.path);
            writes.push({ file: f.path, path, text: placed.text });
          } else if (old !== null && mode === "keep") {
            // The template's ci.yml has a visibility of its own, and CI's
            // publish dry run refuses one the manifest doesn't say.
            const text = f.path === CI_FILE
              ? withCiVisibility(old, args.visibility)
              : old;
            writes.push({
              file: f.path,
              path,
              text: text === old ? null : text,
            });
          } else {
            if (old !== null) present.push(f.path);
            writes.push({ file: f.path, path, text: f.content });
          }
        }
        if (present.length > 0 && !args.overwrite) {
          throw new Error(
            `Refusing to overwrite files that already exist: ${
              present.join(", ")
            }. ` +
              "Pass overwrite=true to replace them.",
          );
        }

        // The record is built and checked before any file is written, so a
        // draft the Factory could not record leaves the checkout as it was.
        const workflow = files[2].path;
        const fit = recipeFit(spec.specification);
        const record = {
          name: spec.name,
          specSource: source,
          ...(spec.source ? { source: spec.source } : {}),
          targetDir: root,
          repository: args.repository,
          visibility: args.visibility,
          modelType: `${typeScope}/${spec.name}`,
          entryPointRef: `${typeScope}/${
            workflow.slice("workflows/workflow-".length, -".yaml".length)
          }`,
          files: writes.filter((w) => w.text !== null).map((w) => w.file),
          overwrote: present,
          ...(fit
            ? {
              recipe: {
                examples: (spec.specification.recipe?.examples ?? []).map((e) =>
                  e.phrase
                ),
                pieces: (spec.specification.recipe?.pieces ?? []).map((p) =>
                  p.name
                ),
                ...("reason" in fit ? { reason: fit.reason } : {
                  workflow: files.at(-1)!.path,
                }),
              },
            }
            : {}),
          renderedAt: new Date().toISOString(),
        };
        const checked = checkedResource("draft", record);
        const hidden =
          (["name", "targetDir", "modelType", "entryPointRef"] as const)
            .filter((k) => checked[k] !== record[k]);
        if (hidden.length > 0) {
          throw new Error(
            `The draft's ${
              hidden.join(", ")
            } would be hidden as a secret in its record, ` +
              "so nothing was written; pick another name.",
          );
        }

        // Each file is written beside its target first and moved into place
        // only once every one is written, so a write that fails part way
        // leaves the checkout as it was.
        const staged: Array<{ tmp: string; path: string }> = [];
        const stamp = crypto.randomUUID();
        try {
          for (const { path, text } of writes) {
            if (text === null) continue;
            const tmp = `${path}.factory-${stamp}.tmp`;
            staged.push({ tmp, path });
            await writeFileIn(tmp, text);
          }
        } catch (e) {
          await Promise.all(
            staged.map(({ tmp }) => Deno.remove(tmp).catch(() => {})),
          );
          throw new Error(
            `Could not write the draft, so no file was changed: ${
              e instanceof Error ? e.message : String(e)
            }`,
          );
        }
        const moved: string[] = [];
        for (const { tmp, path } of staged) {
          try {
            await Deno.rename(tmp, path);
          } catch (e) {
            await Promise.all(
              staged.map(({ tmp }) => Deno.remove(tmp).catch(() => {})),
            );
            throw new Error(
              `Could not move ${path.slice(root.length + 1)} into place: ${
                e instanceof Error ? e.message : String(e)
              }. Already written: ${
                moved.join(", ") || "nothing"
              }. Nothing was recorded.`,
            );
          }
          moved.push(path.slice(root.length + 1));
        }

        context.logger.info("Drafted {name} from {source} into {targetDir}", {
          name: spec.name,
          source,
          targetDir: root,
        });
        const handle = await context.writeResource("draft", spec.name, checked);
        return { dataHandles: [handle] };
      }),
    },
    result: {
      description:
        `Write a ${BUILD_RESULT_V2} for the last draft of an app spec: the extension, ` +
        "its entry point, the repository, the branch or commit, the pull request, " +
        "how each recipe example went and, once published, the recipe it published " +
        "(recipes, each with the phrases it answers, when there are several). " +
        "Records it as a resource and, with out, as a JSON file. With publishedVersion " +
        "it also records that version on the app's review rounds, if it has any: the " +
        "next build's rounds count from there. When the app is being changed for " +
        "a later request (extend), the result is that request's: its source, the " +
        "recipes that answer its phrases, and a record of its own, and its " +
        "publishedVersion is kept on the requests record. publishedVisibility is who " +
        "can see the package once the build is done, not how it was pushed: one that " +
        "differs from what the build's publication record holds as after is refused. " +
        "Refuses a checkout that is not the request's being built, as round does. " +
        "Records a publishedVersion only when the latest readiness check since " +
        "the latest render is at that version, ready, and records the content " +
        "hash it checked (otherwise it names the blockers and records nothing); " +
        "when the checkout readiness checked is at the commit buildRef names, " +
        "with no change on top but what a reviewer writes, and " +
        "swamp extension quality scores it with that content hash; " +
        "and when the registry stands behind it: a " +
        "public package's version list, read with no login, must have it exactly, " +
        "and for a private one swamp extension version must report a latest version " +
        "at least as new, so a version skipped below the latest isn't caught. When " +
        "the registry can't be asked or its answer can't be read, records nothing " +
        "and says to run it again.",
      arguments: ResultArgsSchema,
      execute: method(async (args: ResultArgs, context: MethodContext) => {
        context.logger.info("Recording the build result for {name}", {
          name: args.name,
        });
        if (!args.publishedVersion !== !args.publishedVisibility) {
          throw new Error(
            "Pass publishedVersion and publishedVisibility together, or neither.",
          );
        }
        // The request being built: the one the app was built for, or the
        // later one extend recorded, with records of its own. On a reuse
        // path, the reuse record stands in for the draft (#183).
        const { build, reuse } = await anchorOf(context, args.name);
        const built = build.draft;
        // published.visibility is who can see the package once the build is
        // done. The publication step asked swamp that: what it was told is
        // not contradicted here. A record where swamp gave no answer, or no
        // record at all, decides nothing.
        if (args.publishedVisibility) {
          const publication = PublicationSchema.safeParse(
            await context.readResource?.(
              build.record(RESOURCE_PREFIX.publication),
            ),
          );
          const seen = publication.success ? publication.data.after : null;
          if (
            (seen === "public" || seen === "private") &&
            seen !== args.publishedVisibility
          ) {
            throw new Error(
              `publishedVisibility is ${args.publishedVisibility}, but ` +
                `${build.record(RESOURCE_PREFIX.publication)} says ` +
                `${built.modelType} is ${seen}, as swamp answered at ` +
                `${publication.data!.checkedAt}. A build result's ` +
                "published.visibility is who can see the package once the " +
                "build is done, not how it was pushed: pass " +
                `publishedVisibility=${seen}. If the package has changed ` +
                "since, run @puddleworks/puddleworks-factory-publication " +
                "again first. Nothing was recorded.",
            );
          }
        }
        const repository = args.repository ?? built.repository;
        if (!repository) {
          throw new Error(
            `The draft of "${args.name}" records no repository. Pass repository.`,
          );
        }
        checkLink("repository", repository, REPO_EXAMPLE);
        // Once published, buildRef is the commit that was pushed.
        checkDelivery({ ...args, commit: args.buildRef }, repository);
        // What readiness found, unless the builder says otherwise.
        const readiness = ReadinessSchema.safeParse(
          await context.readResource?.(
            build.record(RESOURCE_PREFIX.readiness),
          ),
        );
        // A check from before the latest render, or the adoption, was of
        // other phrases.
        const checkedNow = readiness.data &&
          readiness.data.assessedAt >
            (built.renderedAt ?? built.adopted?.adoptedAt ?? "");
        const examples = args.examples?.length
          ? args.examples
          : checkedNow
          ? readiness.data?.examples
          : undefined;
        const checkout = args.targetDir ??
          (checkedNow ? readiness.data!.targetDir : built.targetDir);
        // Recheck both the draft's approved repository and any result override
        // against the checkout before reading from it or recording a result.
        if (built.repository) await checkDraftTarget(checkout, built);
        await checkTarget(checkout, repository);
        // A replacement checkout is read in place of the one recorded. Its
        // origin alone doesn't say what it holds: only a clean checkout of
        // the commit this result names does (adb5274 review P1).
        if (args.targetDir !== undefined) {
          const run = context.runGit ?? checkoutGit(checkout);
          if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(args.buildRef)) {
            throw new Error(
              `With targetDir, buildRef must be the full commit this result is for, not ${args.buildRef}: a branch can move. Nothing was recorded.`,
            );
          }
          const head =
            (await git(run, ["rev-parse", "--verify", "HEAD"], checkout))
              .trim();
          if (head !== args.buildRef) {
            throw new Error(
              `${checkout} has ${head} checked out, not ${args.buildRef}: check out the commit this result is for. Nothing was recorded.`,
            );
          }
          const changed = await gitStatus(run, checkout);
          if (changed.length) {
            throw new Error(
              `${checkout} has uncommitted changes, so its files are not ${args.buildRef}'s: ${
                changed.slice(0, 5).map((e) => e.paths[0]).join(", ")
              }${changed.length > 5 ? ", …" : ""}. Nothing was recorded.`,
            );
          }
        }
        // A result is filed under the request being built, so the checkout
        // it is of must be that request's. A reuse build's spec is in its
        // scratch folder, not the checkout.
        const specs = build.recorded ? await specFiles(checkout) : [];
        const wrong = reuse ? null : checkoutProblem(args.name, specs, build);
        if (wrong) throw new Error(wrong);
        // A published version is recorded only once each check that could
        // only run on it has passed: each one readiness listed, and each one
        // the map still marks for after publishing.
        if (args.publishedVersion) {
          // A published version is recorded only for a build readiness
          // found ready since the latest render, at that version, with the
          // content hash it checked (#235). The registry alone only says
          // that some version exists (ADR 0022).
          const why = readyProblem(
            args.name,
            checkedNow ? readiness.data! : null,
            args.publishedVersion,
          );
          if (why) throw new Error(why);
          // And of the content buildRef names (Q235-TIE a): the checkout
          // readiness checked is at buildRef, and swamp scores it with the
          // content hash readiness recorded.
          const tie = await tieProblem(
            checkout,
            args.buildRef,
            readiness.data!.contentHash!,
            context.runGit ?? checkoutGit(checkout),
            context.runSwamp ?? realSwamp,
          );
          if (tie) throw new Error(tie);
          const mapPath = reuse
            ? `${reuse.specDir}/acceptance.json`
            : `${checkout}/${
              acceptancePath(
                specDirFor(
                  build.recorded ? specs : await specFiles(checkout),
                  build,
                ),
              )
            }`;
          const map = await Deno.readTextFile(mapPath).catch(() => null);
          // What readiness listed for this version.
          const pending = afterPublishPending(
            map,
            readiness.data!.afterPublish ?? [],
            args.publishedVersion,
          );
          if (pending.length) {
            throw new Error(
              `${pending.join(", ")} ${
                pending.length === 1 ? "is" : "are"
              } checked by hand after publishing, and ${mapPath} ` +
                `${
                  map === null ? "can't be read" : "doesn't say it passed yet"
                } for this version. Run the check on the published version, ` +
                `have it recorded there with "passed": true, what was checked ` +
                `("check") by whom ("by") and "version": ` +
                `"${args.publishedVersion}", then run this again.`,
            );
          }
        }
        // Once published, the recipe as the checkout's tag says: what the
        // tool the spec came from compares with the agreed spec, read from
        // the checkout readiness last checked, or the one the draft or its
        // latest revision was made in.
        // The registry must stand behind the version before it ends the
        // build's rounds (#161, ADR 0022).
        if (args.publishedVersion && args.publishedVisibility) {
          const reason = await unpublishedReason(
            built.modelType,
            args.publishedVersion,
            args.publishedVisibility,
            context.runSwamp ?? realSwamp,
            checkout,
          );
          if (reason) throw new Error(reason);
        }
        const published = args.publishedVersion
          ? await publishedRecipe(
            built,
            checkout,
            examples,
            context,
          )
          : undefined;
        // The app definition is the app's, in the checkout this build is of.
        // A recipe or workflow in an existing extension adds none.
        const definition = reuse
          ? undefined
          : await shippedDefinition(built, checkout, context);
        const candidate: BuildResultV2 = {
          apiVersion: BUILD_RESULT_V2,
          kind: "BuildResult",
          name: args.name,
          extension: built.modelType,
          entryPointRef: built.entryPointRef,
          repository,
          buildRef: args.buildRef,
          ...(args.pullRequest ? { pullRequest: args.pullRequest } : {}),
          ...(args.pushedCommit ? { pushedCommit: args.pushedCommit } : {}),
          ...(built.source ? { source: built.source } : {}),
          ...(args.publishedVersion && args.publishedVisibility
            ? {
              published: {
                version: args.publishedVersion,
                visibility: args.publishedVisibility,
              },
            }
            : {}),
          ...(examples?.length
            ? {
              examples: examples.map(({ phrase, passed, detail }) => ({
                phrase,
                passed,
                ...(detail === undefined ? {} : { detail }),
              })),
            }
            : {}),
          ...published,
          ...(definition ? { appDefinition: definition.file } : {}),
          builtAt: new Date().toISOString(),
        };
        const parsed = parseBuildResultV2(candidate);
        if (!parsed.ok) {
          throw new Error(
            `The build result is not a valid ${BUILD_RESULT_V2}:\n- ${
              parsed.problems.join("\n- ")
            }`,
          );
        }

        // What the builder passed, like buildRef, may hold a token.
        const result = checkedResource("buildResult", parsed.result);
        if (args.out) {
          await writeFileIn(args.out, JSON.stringify(result, null, 2) + "\n");
          if (definition) {
            await writeFileIn(
              `${args.out.replace(/[^/]*$/, "")}${definition.file}`,
              definition.text,
            );
          }
          context.logger.info("Wrote the build result for {name} to {out}", {
            name: args.name,
            out: args.out,
          });
        }
        context.logger.info("Build result for {name}: {buildRef}", {
          name: args.name,
          buildRef: args.buildRef,
        });
        const handles = [
          await context.writeResource(
            "buildResult",
            build.record(RESOURCE_PREFIX.buildResult),
            result,
          ),
        ];
        // Publishing ends the build. The rounds record keeps that, because
        // the next build's first result has nothing published, and its
        // rounds must still count from here.
        const recorded = args.publishedVersion
          ? await reviewRounds(
            context,
            build.record(RESOURCE_PREFIX.reviewRounds),
          )
          : null;
        if (recorded) {
          handles.push(
            await context.writeResource(
              "reviewRounds",
              build.record(RESOURCE_PREFIX.reviewRounds),
              endedAt(recorded, args.publishedVersion!),
            ),
          );
        }
        // A later request is published at this version of its spec: a
        // checkout that holds it may from now on be another request's.
        if (args.publishedVersion && build.later && build.recorded) {
          handles.push(
            await context.writeResource(
              "requests",
              `${RESOURCE_PREFIX.requests}${args.name}`,
              checkedResource("requests", {
                ...build.recorded,
                requests: withRequest(build.recorded.requests, {
                  ...build.later,
                  published: args.publishedVersion,
                }),
              }),
            ),
          );
        }
        return { dataHandles: handles };
      }),
    },
    revise: {
      description:
        "Take an app already built to a newly agreed version of an outcome spec it was " +
        "built or changed for, for the same request: write the new outcome spec and " +
        "change-plan.vN.md (what changed and what it affects) into that request's folder, " +
        "spec/requests/<request id>/, moving the request's files there from spec/ in an app " +
        "built before requests had folders. For the request the app was built for, bring " +
        "spec/app-spec.json's source, out of scope and recipe phrases up to it and record " +
        "the new source on the draft; for a later request, its entry in the app spec's " +
        "requests and in the requests record. That request is then the one being built: " +
        "when that turns away from another request's build that the records say is open, " +
        "it refuses as extend does, and leave=true, the user's yes, leaves that build and " +
        "records it. Refuses a checkout that holds another later request never published, " +
        "a turn to a request at another version or spec hash than the records hold, " +
        "a version below the one on record and another spec at that version, " +
        "a first request whose folder is not named as its id is written and, once the app " +
        "has a later request, a request id too long to name a folder (120 characters as a " +
        "name) or that the records would not keep as it is given. It " +
        "never touches the app's code, tests, manifest or docs: the builder works from the plan.",
      arguments: ReviseArgsSchema,
      execute: method(async (args: ReviseArgs, context: MethodContext) => {
        context.logger.info("Revising {name} from {source}", {
          name: args.name,
          source: sourceLabel(args.outcomeSpec),
        });
        const raw = context.readResource
          ? await context.readResource(args.name)
          : null;
        const draft = raw ? DraftSchema.safeParse(raw) : null;
        if (!draft?.success) {
          throw new Error(
            `No draft of "${args.name}" has been rendered by this model instance. ` +
              "Run @puddleworks/puddleworks-factory-build for the spec first.",
          );
        }
        const recorded = await requestsOf(context, args.name);
        // A later request may have been recorded in a checkout of its own,
        // which only the outcome spec's request id can tell. Otherwise the
        // checkout is checked before anything is read.
        const known = args.targetDir ??
          (recorded?.requests.length ? undefined : draft.data.targetDir);
        if (known !== undefined) {
          await checkDraftTarget(known.replace(/\/+$/, ""), draft.data);
        }
        const { spec: now, raw: agreed } = await loadOutcomeSpec(
          args.outcomeSpec,
          io,
        );
        handOff(now, context.globalArgs.ownFactories);
        const id = now.request.id;
        const entry = recorded?.requests.find((r) => r.id === id) ?? null;
        const root = (known ?? entry?.targetDir ?? draft.data.targetDir)
          .replace(/\/+$/, "");
        if (known === undefined) await checkDraftTarget(root, draft.data);
        const { first, at, moves, files } = firstRequest(
          args.name,
          await specFiles(root),
          recorded,
        );
        const firstId = first?.spec.request.id ?? recorded?.first ?? null;
        // The request the app was built for, or a later one extend recorded.
        const later = firstId !== id;
        // An app with no later request has no record that holds a request
        // id, so there any id will do, as it did before requests had folders.
        if (later || recorded) {
          keptId(id, "The outcome spec's request.id");
          keptFirstId(args.name, first, at, id);
        }
        // The first request's files are in its folder by now, or still in
        // spec/ when its id is too long to name one.
        const dir = !later && first
          ? first.path.slice(0, first.path.lastIndexOf("/"))
          : requestDir(id);
        const old = later ? latestAgreed(files, dir) : first;
        if (!old) {
          if (first) {
            throw new Error(
              `The outcome spec is for request ${id}, but ${args.name} was built ` +
                `for request ${first.spec.request.id}. To change ${args.name} for ` +
                "another request, run @puddleworks/puddleworks-factory-extend.",
            );
          }
          throw new Error(
            `${root}/spec has no outcome-spec.v*.json, so there is no agreed version to ` +
              "revise from. Build it from the outcome spec instead.",
          );
        }
        const from = old.spec.specification.version;
        const to = now.specification.version;
        const same = to === from &&
          old.spec.agreement.specHash === now.agreement.specHash;
        const metVersion = later
          ? entry?.source.version ?? 0
          : draft.data.source?.version ?? 0;
        // Only revise and extend write the change plan, before the outcome
        // spec, so an outcome spec at this version with its plan beside it
        // and no record of it means the last run stopped before its record.
        // A draft rendered without a source has none to compare, so the plan
        // alone decides.
        const planPath = old.path.replace(
          /outcome-spec\.[^/]*\.json$/,
          `change-plan.v${to}.md`,
        );
        const finishing = same && metVersion < to &&
          files.some((f) => f.path === planPath);
        // The version is met and recorded, but another request is the one
        // being built: only say this one is again.
        const turning = same && !finishing && recorded !== null &&
          recorded.building !== (later ? id : null) &&
          (!later || entry !== null);
        // A stopped run whose plan was deleted since, or a checkout moved to
        // this version by hand: the outcome spec is at this version but
        // nothing records it, so it isn't met (#144, #225).
        // A v1 file with no version on record is the build's own, which has
        // no plan.
        if (
          same && metVersion < to && (metVersion > 0 || to > 1) &&
          !finishing && !turning
        ) {
          throw new Error(
            `${old.path} is at version ${to}, but ${args.name} is recorded at ${
              metVersion ? `version ${metVersion}` : "no version"
            } ` +
              `and ${planPath} is missing, so it was left by a run that stopped before its record, ` +
              `or was written by hand, and can't be finished. Delete ${old.path} and run revise again; nothing was written.`,
          );
        }
        if (to <= from && !finishing && !turning) {
          throw new Error(
            `${args.name} already meets version ${from} of the spec; this is version ${to}.`,
          );
        }
        // Turning says this request is being built again, as the records
        // hold it: not at whatever version this checkout happens to hold.
        // And a revision is to a newer version than the records hold, which
        // a checkout that holds an older one can't tell: at the version on
        // record only the spec on record is taken, and below it none.
        const held = later ? entry?.source : draft.data.source;
        if (turning || (held?.version ?? 0) >= to) {
          asRecorded(
            args.name,
            id,
            held,
            { version: to, specHash: now.agreement.specHash },
            { dir, version: from },
            later ? `recorded in ${entry?.targetDir}` : "the draft's record",
          );
        }
        // Turning to another request than the one in hand leaves that
        // build, as extend does: refused while it is open, or left on the
        // user's explicit yes.
        const left = await leftOnTurning(
          context,
          "revise",
          draft.data,
          recorded,
          first,
          later ? id : null,
          args.leave,
        );
        refuseHeld(args.name, files, recorded, later ? id : null);
        const { path: appSpecPath, value: appSpec } = await appSpecObject(
          root,
          "revise",
        );
        // The old copy has its emails and names hidden, so compare it with the new one
        // hidden the same way: an unchanged item then stays unchanged, and nobody
        // reaches the change plan.
        const shownOld = withoutPeople(old.raw);
        const shownNow = withoutPeople(agreed);
        const changes = specChanges(shownOld, shownNow);
        const source = {
          url: now.request.url,
          version: to,
          specHash: now.agreement.specHash,
        };
        const examples = now.specification.recipe?.examples ?? [];
        const s = appSpec.specification ?? {};
        // deno-lint-ignore no-explicit-any
        const revised: Record<string, any> = later
          ? { ...appSpec, requests: listedWith(appSpec.requests, id, source) }
          : {
            ...appSpec,
            specification: {
              ...s,
              outOfScope: now.specification.scope.out,
              ...(examples.length
                ? {
                  recipe: {
                    ...(s.recipe ?? {}),
                    examples,
                    whenEmpty: now.specification.recipe?.whenEmpty ??
                      s.recipe?.whenEmpty ?? "",
                  },
                }
                : {}),
            },
            source,
          };
        if (!later && !examples.length) delete revised.specification.recipe;
        const checked = parseAppSpec(revised);
        if (!checked.ok) {
          throw new Error(
            `${appSpecPath} brought up to version ${to} is not a valid app spec, ` +
              `so nothing was written:\n- ${checked.problems.join("\n- ")}`,
          );
        }
        const recordedAt = new Date().toISOString();
        // The spec on record, given again in a checkout that had fallen
        // behind: the same build, so what was published of it still is, as
        // extend keeps it (#179). asRecorded above has refused another spec
        // at that version.
        const onRecord = held?.version === to;
        const draftRecord = later || turning ? null : checkedResource("draft", {
          ...draft.data,
          source,
          // The checkout the revision was made in, as a later request's entry
          // records it: result reads it until readiness checks another.
          targetDir: root,
          ...(draft.data.recipe
            ? {
              recipe: {
                ...draft.data.recipe,
                examples: examples.map((e) => e.phrase),
              },
            }
            : {}),
          // A readiness check from before now was of the old phrases. At the
          // version on record nothing was drafted or revised since.
          renderedAt: onRecord ? draft.data.renderedAt : recordedAt,
        });
        // The requests record says which request is being built. An app no
        // later request has changed has none, and needs none.
        const requestsRecord = later || recorded
          ? checkedResource("requests", {
            name: args.name,
            first: firstId,
            building: later ? id : null,
            requests: later && !turning
              ? withRequest(recorded?.requests ?? [], {
                id,
                source,
                examples: examples.map((e) => e.phrase),
                pieces: (now.specification.recipe?.pieces ?? []).map((p) =>
                  p.name
                ),
                targetDir: root,
                recordedAt,
                route: routeOf(now, context.globalArgs.ownFactories),
                ...(onRecord && entry?.published !== undefined
                  ? { published: entry.published }
                  : {}),
              })
              : recorded?.requests ?? [],
            ...(left ? { left } : {}),
          })
          : null;
        // The app spec is written again when finishing too, since a restore
        // or stash may have put the old one back. The outcome spec goes
        // last: until it is written, a rerun starts over.
        const appSpecFile: [string, string] = [
          "spec/app-spec.json",
          JSON.stringify(revised, null, 2) + "\n",
        ];
        const writes: Array<[string, string]> = turning
          ? []
          : finishing
          ? [appSpecFile]
          : [
            appSpecFile,
            [
              `${dir}/change-plan.v${to}.md`,
              changePlan(args.name, shownOld, shownNow, changes, { later }),
            ],
            [
              `${dir}/outcome-spec.v${to}.json`,
              JSON.stringify(withoutPeople(agreed), null, 2) + "\n",
            ],
          ];
        await writeSpec(root, moves, writes);
        const handles = [];
        if (draftRecord) {
          handles.push(
            await context.writeResource("draft", args.name, draftRecord),
          );
        }
        if (requestsRecord) {
          handles.push(
            await context.writeResource(
              "requests",
              `${RESOURCE_PREFIX.requests}${args.name}`,
              requestsRecord,
            ),
          );
        }
        logLeft(context, args.name, recorded?.left, left);
        context.logger.info(
          turning
            ? "{name} is being built for request {id} again, at version {to}"
            : finishing
            ? "Recorded {name} at version {to}, whose files the last run wrote"
            : "Revised {name} from version {from} to {to}",
          { name: args.name, from, to, id },
        );
        return { dataHandles: handles };
      }),
    },
    extend: {
      description:
        "Change an app already built for another request than the one it was built " +
        "for, without drafting it again: write the request's agreed outcome spec, with " +
        "email addresses removed, and change-plan.vN.md (what the request asks and what " +
        "that means for the app as it is) into spec/requests/<request id>/, list the " +
        "request in spec/app-spec.json's requests, and record it as the request being " +
        "built, so round, readiness, result, visibility and planReview keep records of " +
        "its own for it. An app built before requests had folders has its first " +
        "request's files moved from spec/ into that request's folder. Refuses the " +
        "request the app was built for, and a newer version of a request it already " +
        "has: that is revise. Refuses while the records say the build in hand is " +
        "open (review rounds since its last publish, no published build result, " +
        "drafted or revised since, or a later request not published), since round, " +
        "readiness and result file what they find under the request being built; " +
        "leave=true, the user's yes, leaves that build and records it. Refuses a " +
        "checkout that holds a later request never published, a request the records " +
        "hold at another version or spec hash, a request id too long to name a folder " +
        "(120 characters as a name) or that the records would not keep as it is " +
        "given, and a first request whose folder is not named as its id is written. " +
        "Stops, writing nothing, when needsOutOfScope lists anything the request " +
        "needs that the app rules out. With assessment, the name step 2 recorded " +
        "the request's assessment under, the plan names the closest method and the " +
        "fit checks it failed; it also lists what must stay compatible and the " +
        "app's invariants, each needing a test. " +
        "With no draft record here, adopt=true, the user's yes, and targetDir " +
        "the app's checkout adopt one of our apps this model never drafted: " +
        "its draft record is written from the checkout's manifest.yaml and " +
        "spec/app-spec.json and says where each field came from; with no app " +
        "spec, a starter is written there and extend stops until it is agreed. " +
        "It never touches the app's code, " +
        "tests, manifest or docs: the builder works from the plan.",
      arguments: ExtendArgsSchema,
      execute: method(async (args: ExtendArgs, context: MethodContext) => {
        context.logger.info("Changing {name} for the request in {source}", {
          name: args.name,
          source: sourceLabel(args.outcomeSpec),
        });
        // An update another factory builds is handed there before anything
        // is read from the checkout or written, adoption's starter included.
        const { spec: now, raw: agreed } = await loadOutcomeSpec(
          args.outcomeSpec,
          io,
        );
        handOff(now, context.globalArgs.ownFactories);
        const { draft: data, adopted } = await recordOrAdopted(
          context,
          args,
          "extend",
        );
        const draft = { data };
        const root = (args.targetDir ?? draft.data.targetDir).replace(
          /\/+$/,
          "",
        );
        await checkDraftTarget(root, draft.data);
        const id = now.request.id;
        if (args.needsOutOfScope.length) {
          throw new Error(
            `Request ${id} needs what ${args.name} rules out today: ${
              args.needsOutOfScope.map((o) => JSON.stringify(o)).join(", ")
            }. Agree with the user taking each off spec/app-spec.json's ` +
              "outOfScope, or narrowing the request, then run extend again " +
              "without needsOutOfScope. Nothing was written.",
          );
        }
        const where = await assessedChange(
          context,
          args,
          draft.data.modelType,
        );
        keptId(id, "The outcome spec's request.id");
        const dir = requestDir(id);
        const to = now.specification.version;
        const recorded = await requestsOf(context, args.name);
        const { first, at, moves, files } = firstRequest(
          args.name,
          await specFiles(root),
          recorded,
        );
        keptFirstId(args.name, first, at, id);
        const firstId = first?.spec.request.id ?? recorded?.first ?? null;
        if (firstId === id) {
          throw new Error(
            `The outcome spec is for request ${id}, which ${args.name} was built ` +
              "for. A new version of the same request is a revision: run " +
              "@puddleworks/puddleworks-factory-revise.",
          );
        }
        const entry = recorded?.requests.find((r) => r.id === id) ?? null;
        const old = latestAgreed(files, dir);
        const from = old?.spec.specification.version ?? 0;
        if (
          old &&
          (to !== from ||
            old.spec.agreement.specHash !== now.agreement.specHash)
        ) {
          throw new Error(
            `${args.name} already has version ${from} of request ${id}'s spec, in ` +
              `${dir}; this is ${
                to === from ? "another spec at that version" : `version ${to}`
              }. A new version of a request is a revision: run ` +
              "@puddleworks/puddleworks-factory-revise.",
          );
        }
        // The version on record changes only by a revision, which writes
        // what changed: this would set the record to another, older or newer.
        asRecorded(
          args.name,
          id,
          entry?.source,
          { version: to, specHash: now.agreement.specHash },
          old ? { dir, version: from } : null,
        );
        const met = entry?.source.version === to;
        if (old && met && recorded?.building === id) {
          throw new Error(
            `${args.name} is already being changed for request ${id}, at version ` +
              `${to} of its spec. Carry on from ${dir}/change-plan.v${to}.md.`,
          );
        }
        // One request is built at a time, and round, readiness and result
        // file what they find under it. An open build that this turned away
        // from would have the rest of it filed under this request, so it is
        // published first, or left on the user's explicit yes.
        const left = await leftOnTurning(
          context,
          "extend",
          draft.data,
          recorded,
          first,
          id,
          args.leave,
        );
        refuseHeld(args.name, files, recorded, id);
        const { path: appSpecPath, value: appSpec } = await appSpecObject(
          root,
          "extend",
        );
        const source = {
          url: now.request.url,
          version: to,
          specHash: now.agreement.specHash,
        };
        const extended = {
          ...appSpec,
          requests: listedWith(appSpec.requests, id, source),
        };
        const checked = parseAppSpec(extended);
        if (!checked.ok) {
          throw new Error(
            `${appSpecPath} with request ${id} listed is not a valid app spec, ` +
              `so nothing was written:\n- ${checked.problems.join("\n- ")}`,
          );
        }
        // The builder profile (#232): a starter for an app with none, the
        // first thing on the branch, which the plan says to complete first;
        // one already there is the builder's, and the plan quotes it (Y338).
        const profile = await profileFor(root, files, checked.spec, {
          scope: draft.data.modelType.split("/")[0],
          serves: [
            ...(firstId ? [firstId] : []),
            ...(checked.spec.requests ?? []).map((r) => r.id),
          ],
        });
        const examples = now.specification.recipe?.examples ?? [];
        const record = checkedResource("requests", {
          name: args.name,
          first: firstId,
          building: id,
          // Met already, and another request was being built since: the
          // record of this one stands, with the time it was made.
          requests: old && met && entry
            ? recorded?.requests ?? []
            : withRequest(recorded?.requests ?? [], {
              id,
              source,
              examples: examples.map((e) => e.phrase),
              pieces: (now.specification.recipe?.pieces ?? []).map((p) =>
                p.name
              ),
              targetDir: root,
              recordedAt: new Date().toISOString(),
              route: routeOf(now, context.globalArgs.ownFactories),
              // Started again where its folder is missing: what was
              // published at this version and hash still is.
              ...(met && entry?.published !== undefined
                ? { published: entry.published }
                : {}),
            }),
          ...(left ? { left } : {}),
        });
        // The outcome spec goes last: one that is there with no record of it
        // means the last run stopped before its record, and this run finishes
        // it. The app spec is written again then too, since a restore or
        // stash may have put the old one back.
        const planPath = `${dir}/change-plan.v${to}.md`;
        const writes: Array<[string, string]> = [
          ["spec/app-spec.json", JSON.stringify(extended, null, 2) + "\n"],
        ];
        if (!old || !files.some((f) => f.path === planPath)) {
          writes.push([
            planPath,
            extensionPlan(
              args.name,
              {
                purpose: checked.spec.specification.purpose,
                outOfScope: checked.spec.specification.outOfScope,
                inputs: checked.spec.specification.inputs.map((i) => i.name),
                settings: (checked.spec.specification.settings ?? []).map((
                  x,
                ) => x.name),
                extension: draft.data.modelType,
                // The plan goes in the app's repo, so it shows the request's
                // text without people in it, as the copy beside it does.
              },
              withoutPeople(now),
              where,
              profile.plan,
            ),
          ]);
        }
        if (profile.starter) writes.unshift([PROFILE_FILE, profile.starter]);
        if (!old) {
          writes.push([
            `${dir}/outcome-spec.v${to}.json`,
            JSON.stringify(withoutPeople(agreed), null, 2) + "\n",
          ]);
        }
        await writeSpec(root, moves, writes);
        const handles = [];
        // A starter extend wrote is required from now on (Y337), as one
        // render wrote is: the draft record lists it.
        const listed = profile.starter &&
            !draft.data.files.includes(PROFILE_FILE)
          ? { ...draft.data, files: [...draft.data.files, PROFILE_FILE] }
          : null;
        if (adopted || listed) {
          handles.push(
            await context.writeResource(
              "draft",
              args.name,
              checkedResource("draft", listed ?? adopted!),
            ),
          );
        }
        if (adopted) {
          context.logger.info(
            "Adopted {name} from {targetDir}, on adopt=true: its draft record " +
              "is from the checkout's manifest.yaml and spec/app-spec.json",
            { name: args.name, targetDir: root },
          );
        }
        handles.push(
          await context.writeResource(
            "requests",
            `${RESOURCE_PREFIX.requests}${args.name}`,
            record,
          ),
        );
        logLeft(context, args.name, recorded?.left, left);
        context.logger.info(
          old
            ? "Recorded {name} as being changed for request {id}, whose files are in {dir}"
            : "Wrote request {id}'s spec and plan for {name} to {dir}",
          { name: args.name, id, dir },
        );
        return { dataHandles: handles };
      }),
    },
    profile: {
      description:
        "Write the starter builder profile extend writes, spec/factory.json, " +
        "into the checkout of an app nobody is extending, and list it in the " +
        "app's draft record, so readiness checks it and needs it from then " +
        "on (#234). It serves every request of the app: each outcome spec's " +
        "request.id in the checkout and each request in spec/app-spec.json. " +
        "A usable profile already there is kept as it is, and nothing is " +
        "written or recorded; one readiness would still block is kept too, " +
        "and readiness names what to fix. One that is a folder, a symlink, " +
        "not JSON or not puddleworks.dev/factory-profile/v1 is refused with " +
        "readiness's reason, writing nothing. The checkout is checked as the " +
        "other methods check it first. With no draft record here, adopt=true, " +
        "the user's yes, and targetDir the app's checkout adopt the app as " +
        "extend does, then write the starter. It never touches the app's " +
        "code, tests, manifest or docs, and records no request.",
      arguments: ProfileArgsSchema,
      execute: method(async (args: ProfileArgs, context: MethodContext) => {
        context.logger.info("Writing a starter builder profile for {name}", {
          name: args.name,
        });
        const { draft, adopted } = await recordOrAdopted(
          context,
          args,
          "profile",
        );
        const root = (args.targetDir ?? draft.targetDir).replace(/\/+$/, "");
        await checkDraftTarget(root, draft);
        const files = await specFiles(root);
        const { blockers, missing } = await profileBlockers(root, files);
        let starter: string | null = null;
        if (missing) {
          const { value } = await appSpecObject(root, "profile");
          const checked = parseAppSpec(value);
          if (!checked.ok) {
            // By its path in the checkout, so the checkout's own isn't shown.
            throw new Error(
              "spec/app-spec.json is not a valid app spec, so no starter can " +
                `be made from it. Nothing was written:\n- ${
                  checked.problems.join("\n- ")
                }`,
            );
          }
          // Every request readiness needs in some serves (Y354).
          starter = starterText(
            checked.spec,
            draft.modelType.split("/")[0],
            requestIds(files).ids,
          );
          // Never over one that appeared since the check (Y361).
          await checkOutputPath(root, PROFILE_FILE);
          try {
            await writeFileIn(`${root}/${PROFILE_FILE}`, starter, {
              createNew: true,
            });
          } catch (e) {
            if (!(e instanceof Deno.errors.AlreadyExists)) throw e;
            throw new Error(
              `${PROFILE_FILE} appeared while profile was running; nothing ` +
                "was written, run profile again.",
            );
          }
        } else {
          // One that parses is the builder's, even when readiness blocks it
          // (Y355); anything else is refused with readiness's reason (Y353).
          const text = files.find((f) => f.path === PROFILE_FILE)?.text;
          let value: unknown;
          try {
            value = JSON.parse(text ?? "");
          } catch { /* readiness says why */ }
          if (text === undefined || !parseFactoryProfile(value).ok) {
            throw new Error(
              `${PROFILE_FILE} is there but can't be used as a builder ` +
                `profile, so profile kept it:\n- ${blockers.join("\n- ")}\n` +
                "Fix it, or move it out of the way, then run profile again. " +
                "Nothing was written.",
            );
          }
        }
        // A starter profile wrote is required from now on (Y337), as one
        // render or extend wrote is; one already there stays as the record
        // has it (Y356).
        const listed = starter && !draft.files.includes(PROFILE_FILE)
          ? { ...draft, files: [...draft.files, PROFILE_FILE] }
          : null;
        const record = listed ?? adopted;
        const handles = record
          ? [
            await context.writeResource(
              "draft",
              args.name,
              checkedResource("draft", record),
            ),
          ]
          : [];
        if (adopted) {
          context.logger.info(
            "Adopted {name} from {targetDir}, on adopt=true: its draft record " +
              "is from the checkout's manifest.yaml and spec/app-spec.json",
            { name: args.name, targetDir: root },
          );
        }
        if (starter) {
          context.logger.info(
            `Wrote a starter ${PROFILE_FILE} for {name} in {targetDir}, ` +
              "listed in its draft record: complete it as the Factory's " +
              "docs/contracts/factory-profile.md says",
            { name: args.name, targetDir: root },
          );
        } else {
          context.logger.info(
            `{name} already has a usable ${PROFILE_FILE}, so profile kept ` +
              `it as it is${
                blockers.length
                  ? ". It doesn't pass readiness yet: readiness will name " +
                    "what to fix"
                  : ""
              }`,
            { name: args.name },
          );
        }
        return { dataHandles: handles };
      }),
    },
    planReview: {
      description:
        "Record a review of an app's build plan against its agreed spec, by a reviewer " +
        "that did not write the plan: the verdict (pass, concerns, pending or failed), " +
        "the reply, and the plan's hash, so a review stays with the version it was of. " +
        "Advisory: it blocks nothing. Records the planReview resource, one for each " +
        "request the app is built or changed for.",
      arguments: PlanReviewArgsSchema,
      execute: method(async (args: PlanReviewArgs, context: MethodContext) => {
        context.logger.info("Recording the plan review for {name}: {verdict}", {
          name: args.name,
          verdict: args.verdict,
        });
        const raw = context.readResource
          ? await context.readResource(args.name)
          : null;
        const draft = raw ? DraftSchema.safeParse(raw) : null;
        if (!draft?.success) {
          throw new Error(
            `No draft of "${args.name}" has been rendered by this model instance. ` +
              "Run @puddleworks/puddleworks-factory-build for the spec first.",
          );
        }
        const build = await buildOf(context, draft.data);
        if (!(await exists(args.plan))) {
          throw new Error(
            `Could not read the plan: ${args.plan} does not exist.`,
          );
        }
        const plan = await Deno.readTextFile(args.plan);
        if (args.response && !(await exists(args.response))) {
          throw new Error(
            `Could not read the response: ${args.response} does not exist.`,
          );
        }
        const response = args.response
          ? (await Deno.readTextFile(args.response)).trim()
          : "";
        if (
          !response && (args.verdict === "pass" || args.verdict === "concerns")
        ) {
          throw new Error(
            `A ${args.verdict} verdict needs the reviewer's reply: pass response.`,
          );
        }
        const record = checkedResource("planReview", {
          name: args.name,
          plan: args.plan,
          planHash: await sha256(plan),
          verdict: args.verdict,
          response,
          reviewedAt: new Date().toISOString(),
        });
        const handle = await context.writeResource(
          "planReview",
          build.record(RESOURCE_PREFIX.planReview),
          record,
        );
        context.logger.info("Recorded the plan review for {name}: {verdict}", {
          name: args.name,
          verdict: args.verdict,
        });
        return { dataHandles: [handle] };
      }),
    },
    reuse: {
      description:
        "For a reuse verdict that writes a recipe or workflow into a repo Factory didn't " +
        "build (recipe-in-our-extension, recipe-in-pack, workflow-in-our-extension, " +
        "workflow-app), record what stands in for a draft: the package, the workflow, " +
        "the repository and checkout, the request and the scratch folder outside the " +
        "checkout that holds its outcome spec and acceptance map. Writes the agreed " +
        "outcome spec, with email addresses removed, to that folder, and nothing into " +
        "the repo. visibility, round, readiness, publication and result then work from it. Written once: the same again changes nothing, anything " +
        "else is refused, as is a name this instance drafted an app under.",
      arguments: ReuseArgsSchema,
      execute: method(async (args: ReuseArgs, context: MethodContext) => {
        context.logger.info(
          "Recording the reuse build {name} in {extension}",
          { name: args.name, extension: args.extension },
        );
        const reserved = reservedPrefix(args.name);
        if (reserved) throw new Error(reservedNameProblem(args.name, reserved));
        if (await context.readResource?.(args.name)) {
          throw new Error(
            `This instance already has a draft of "${args.name}", an app Factory ` +
              "built. Give the reuse build a name of its own.",
          );
        }
        checkLink("repository", args.repository, REPO_EXAMPLE);
        const root = args.targetDir.replace(/\/+$/, "");
        await checkTarget(root, args.repository);
        const specDir = args.specDir.replace(/\/+$/, "");
        if (!specDir.startsWith("/")) {
          throw new Error(
            `specDir must be an absolute path; ${specDir} is relative.`,
          );
        }
        if (specDir === root || specDir.startsWith(`${root}/`)) {
          throw new Error(
            `specDir ${specDir} is inside the checkout ${root}. Keep the outcome ` +
              "spec and acceptance map in the run's scratch folder, outside the " +
              "checkout, so nothing is added to a repo Factory didn't build.",
          );
        }
        const { spec, raw } = await loadOutcomeSpec(args.outcomeSpec, io);
        const source = {
          url: spec.request.url,
          version: spec.specification.version,
          specHash: spec.agreement.specHash,
        };
        const record = {
          name: args.name,
          verdict: args.verdict,
          extension: args.extension,
          entryPointRef: args.entryPointRef,
          repository: args.repository,
          targetDir: root,
          specDir,
          request: spec.request.id,
          source,
        };
        const held = await reuseOf(context, args.name);
        if (held) {
          const { recordedAt: _at, ...was } = held;
          if (JSON.stringify(was) !== JSON.stringify(record)) {
            throw new Error(
              `"${args.name}" already has a reuse record, written at ` +
                `${held.recordedAt}, that differs from this one. It is written ` +
                "once; use another name for another build. Nothing was written.",
            );
          }
          context.logger.info("The reuse record of {name} is unchanged", {
            name: args.name,
          });
          return { dataHandles: [] };
        }
        await Deno.mkdir(specDir, { recursive: true });
        await Deno.writeTextFile(
          `${specDir}/outcome-spec.v${source.version}.json`,
          JSON.stringify(withoutPeople(raw), null, 2) + "\n",
        );
        const handle = await context.writeResource(
          "reuse",
          `${RESOURCE_PREFIX.reuse}${args.name}`,
          checkedResource("reuse", {
            ...record,
            recordedAt: new Date().toISOString(),
          }),
        );
        return { dataHandles: [handle] };
      }),
    },
    visibility: {
      description:
        "Check the app's repo before it goes public, which is the normal outcome (ADR " +
        "0008). Every app " +
        "is checked as if public, since a private repo can be made public later: licence, " +
        "repository, quality, no secrets, no email addresses in the files or the commits " +
        "main does not have yet (other than example, no-reply and tool ones), and no home " +
        "paths, internal hosts or private IPs must pass, and readiness holds a private app " +
        "to them too. For decision=public, the default, none of that may be in the git " +
        "history either (every branch, tag and pull request on origin, which are " +
        "fetched first; in a repo that is public already, the commits its default " +
        "branch lacks), nor any name in namesFile, and everything must be committed. " +
        "A private decision, or a private manifest, needs privateReason, privateUntil " +
        "and publicWhen. Spec wording about who the app is for, a secret in test code, " +
        "or an address on a commit main has, is shown for a person to look at. Secrets " +
        "and names are never repeated; emails are kept as their domain. " +
        "Records the visibility resource, one for each request the app is built or " +
        "changed for.",
      arguments: VisibilityArgsSchema,
      execute: method(async (args: VisibilityArgs, context: MethodContext) => {
        context.logger.info(
          "Checking whether {name} can be public, in {targetDir}",
          { name: args.name, targetDir: args.targetDir ?? DRAFT_CHECKOUT },
        );
        // On a reuse path the reuse record stands in for the draft, and the
        // whole repo is checked, as for an app Factory built (#183).
        const { build } = await anchorOf(context, args.name);
        const root = (args.targetDir ?? build.draft.targetDir).replace(
          /\/+$/,
          "",
        );
        await checkDraftTarget(root, build.draft);
        context.logger.debug("Scanning {targetDir}", { targetDir: root });
        const { files, notRead } = await textFiles(root);
        warnNotRead(context, notRead);
        const forPublic = await publicFacts(context, root, args);
        const given = [args.privateReason, args.privateUntil, args.publicWhen];
        const privateReason = given.some((p) => p !== undefined)
          ? {
            reason: args.privateReason ?? "",
            until: args.privateUntil ?? "",
            publicWhen: args.publicWhen ?? "",
          }
          : undefined;
        const assessment = assessVisibility({
          files,
          notRead,
          commits: await newCommits(root, context.runGit),
          quality: args.quality,
          provisionalQuality: args.provisionalQuality,
          repoVisibility: args.repoVisibility,
          decision: args.decision,
          privateReason,
          ...forPublic,
        });
        context.logger.info(
          "Visibility for {name}: decided {decision}, every required check passed: {passed}",
          {
            name: args.name,
            decision: args.decision,
            passed: assessment.canBePublic,
          },
        );
        const handle = await context.writeResource(
          "visibility",
          build.record(RESOURCE_PREFIX.visibility),
          {
            name: args.name,
            targetDir: root,
            repoVisibility: args.repoVisibility,
            quality: args.quality,
            provisionalQuality: args.provisionalQuality,
            decision: args.decision,
            ...(privateReason ? { privateReason } : {}),
            ...(args.decision === "public"
              ? { commit: headOf(forPublic) }
              : {}),
            ...(args.namesFile ? { namesFile: args.namesFile } : {}),
            ...assessment,
            assessedAt: new Date().toISOString(),
          },
        );
        return { dataHandles: [handle] };
      }),
    },
    round: {
      description:
        "Start an adversarial review round, or say why none may start, and record it. " +
        "The checkout must be committed (but for the reviewer's own files), and the " +
        "publish dry run clean but for the review: every other warning, and a version " +
        "already published, is fixed first. A build has at most eight rounds; a ninth " +
        "needs grant=true, the user's yes to that round. The same content as a round " +
        "already recorded is that round again. A complete report already committed " +
        "for this content needs no round, but only before the build's first round: " +
        "after it, a committed report counts only when a recorded round is of its " +
        "content. A change that only bumps the version " +
        "carries the last committed review over, with no round: the method writes it " +
        "to the new report path once the content hash, with the bump undone in a " +
        "copy, is the one that review was for. Round 2 and later name the round " +
        "before, its report and the files changed since. Starts swamp and git. " +
        "Records the reviewRounds resource: one for the request the app was built " +
        "for, and one of its own for each later request, with its own eight rounds. " +
        "Refuses a checkout that is not the request's being built: one without a " +
        "later request's outcome spec as recorded, one that holds another later " +
        "request never published, or one whose spec/app-spec.json source, or " +
        "newest outcome spec, disagrees with the draft record's source.",
      arguments: RoundArgsSchema,
      execute: method(async (args: RoundArgs, context: MethodContext) => {
        context.logger.info(
          "Asking for a review round of {name}, in {targetDir}",
          {
            name: args.name,
            targetDir: args.targetDir ?? DRAFT_CHECKOUT,
          },
        );
        const { build, reuse } = await anchorOf(context, args.name);
        const root = (args.targetDir ?? build.draft.targetDir).replace(
          /\/+$/,
          "",
        );
        await checkDraftTarget(root, build.draft);
        const run = context.runGit ?? checkoutGit(root);
        const swamp = context.runSwamp ?? realSwamp;
        // A round is filed under the request being built, so the checkout
        // must be that request's. Its reviewer writes its acceptance map in
        // the request's folder: on a reuse path, the scratch folder outside
        // the repo.
        let specDir: string;
        if (reuse) {
          specDir = reuse.specDir;
        } else {
          const specs = await specFiles(root);
          const wrong = checkoutProblem(args.name, specs, build);
          if (wrong) throw new Error(wrong);
          specDir = specDirFor(specs, build);
        }

        // A round is of one commit, so what it reviews can be shown later.
        const dirty = (await gitStatus(run, root)).flatMap((e) => e.paths)
          .filter((path) => !REVIEW_OUTPUT.test(path));
        if (dirty.length) {
          throw new Error(
            `Commit these before a review round, so it reviews a commit: ${
              dirty.slice(0, 5).join(", ")
            }${dirty.length > 5 ? ", ..." : ""}.`,
          );
        }
        const commit = (await git(run, ["rev-parse", "HEAD"], root)).trim();
        let manifest: Record<string, unknown> | null = null;
        try {
          manifest = parseYaml(
            await Deno.readTextFile(`${root}/manifest.yaml`),
          ) as Record<string, unknown> | null;
        } catch {
          manifest = null;
        }
        const pkg = typeof manifest?.name === "string" ? manifest.name : "";
        const version = typeof manifest?.version === "string"
          ? manifest.version
          : "";
        if (!pkg || !version) {
          throw new Error(
            `${root}/manifest.yaml has no name and version to review.`,
          );
        }

        // Everything publishing would stop on is fixed before the round, so
        // fixing it can't need another.
        let accepted: string[];
        if (githubRepo(build.draft.repository ?? "")) {
          const ci = await exists(`${root}/.github/workflows/ci.yml`)
            ? await Deno.readTextFile(`${root}/.github/workflows/ci.yml`)
            : null;
          accepted = acceptedWarnings(ci);
        } else {
          const local = await localTestContract(root);
          if ("error" in local) throw new Error(local.error);
          // Non-GitHub apps use the acceptances understood by Swamp itself.
          // Do not waive warning IDs only for this round's dry run.
          accepted = [];
        }
        const push = [
          "extension",
          "push",
          "manifest.yaml",
          "--dry-run",
          "--json",
        ];
        const pushed = await swamp(push, root);
        const dry = readDryRun(pushed.stdout, accepted);
        const recorded = await reviewRounds(
          context,
          build.record(RESOURCE_PREFIX.reviewRounds),
        );
        const rounds = recorded?.rounds ?? [];
        const published = recorded?.published ?? null;
        const endedAfter = recorded?.endedAfter;
        // After a publish, when only spec/ changed, the round it was
        // published from answers, so the records can be brought back to
        // ready at that version (#225 part 2, ADR 0029). Only when being
        // published is the dry run's one blocker, and what ships names each
        // request at the spec version on record.
        const again = dry.contentHash && dry.versionExists &&
            dry.blockers.length === 1
          ? publishedRound({
            rounds,
            published,
            version,
            contentHash: dry.contentHash,
            tags: await shippedTags(root),
            sources: build.sources,
          })
          : null;
        if ((dry.blockers.length && !again?.round) || !dry.contentHash) {
          // With no hash the push itself failed, and only swamp says why.
          const why = dry.contentHash
            ? dry.blockers
            : [...dry.blockers, failure(push, pushed)];
          const stale = again && !again.round && again.stale.length
            ? [
              `${version} is published with this content, but ${
                again.stale.map((t) => {
                  const held = build.sources.find((s) => s.url === t.url);
                  return held
                    ? `${t.file} names version ${t.version} of the spec, ` +
                      `and its request is recorded at ${
                        held.version === undefined
                          ? "no version"
                          : `version ${held.version}`
                      }`
                    : `${t.file} names a request that is not on record`;
                }).join(", ")
              }: what ships must change, so it needs the next version.`,
            ]
            : [];
          throw new Error(
            "Fix what the publish dry run says before a review round, then " +
              `commit and ask again: ${[...stale, ...why].join(" | ")}`,
          );
        }
        const contentHash = dry.contentHash;
        const file = reportFile(pkg, contentHash);
        const decision = decideRound({
          rounds,
          version,
          contentHash,
          published,
          endedAfter,
          grant: args.grant,
        });
        const base = {
          version,
          contentHash,
          commit,
          file,
          base: null,
          changed: [] as string[],
          granted: false,
          carriedFrom: null,
          startedAt: new Date().toISOString(),
        };
        let round: ReviewRound;
        let fresh = true;
        let previous: unknown = null;
        // A committed report counts when a recorded round is of its content,
        // or the build has no round yet: it was then reviewed before this
        // record began. Once the build has a round, a report no round asked
        // for counts for nothing, here and for a bump to carry over, or
        // committing one by hand would get a change past the limit.
        const building = buildRounds(rounds, published, endedAfter).length >
          0;
        const counts = (v: string, hash: string) =>
          !building ||
          rounds.some((r) => r.version === v && r.contentHash === hash);
        const committed = counts(version, contentHash)
          ? await textAt(run, root, "HEAD", file)
          : null;
        // Say so when a committed report is passed over, so the caller can
        // tell why a review is asked for instead (#161).
        if (
          !committed && building &&
          (await textAt(run, root, "HEAD", file)) !== null
        ) {
          context.logger.info(
            "The report committed at {file} isn't counted: this build has " +
              "had a round, and no recorded round is of this content",
            { file },
          );
        }
        if (again?.round) {
          round = again.round;
          fresh = false;
        } else if (decision.kind === "same") {
          round = decision.round;
          fresh = false;
        } else if (
          committed &&
          completeReportVersion(committed, pkg, REVIEW_DIMENSIONS) === version
        ) {
          round = { ...base, kind: "committed", round: 0 };
        } else {
          const carried = await carriedReview(
            root,
            pkg,
            version,
            run,
            swamp,
            counts,
          );
          if (carried) {
            await checkOutputPath(root, file);
            await writeFileIn(`${root}/${file}`, carried.text);
            round = {
              ...base,
              kind: "carried",
              round: 0,
              carriedFrom: {
                version: carried.version,
                contentHash: carried.contentHash,
              },
            };
          } else if (decision.kind === "blocked") {
            throw new Error(decision.message);
          } else {
            const before = decision.base;
            round = {
              ...base,
              kind: "review",
              round: decision.round,
              granted: decision.granted,
              base: before?.commit ?? null,
              changed: before
                ? (await git(
                  run,
                  ["diff", "--name-only", before.commit, commit],
                  root,
                )).split("\n").filter((p) =>
                  // A committed acceptance map is a change to review (#221).
                  p && !p.startsWith("swamp-extension-review/")
                )
                : [],
            };
          }
        }
        // Round 2 and later start from the verdicts of the round before.
        const before = round.kind === "review" && round.base
          ? rounds.findLast((r) =>
            r.kind === "review" && r.commit === round.base
          )
          : undefined;
        if (before) {
          const text = await exists(`${root}/${before.file}`)
            ? await Deno.readTextFile(`${root}/${before.file}`)
            : await textAt(run, root, "HEAD", before.file);
          try {
            previous = text === null ? null : JSON.parse(text);
          } catch {
            previous = null;
          }
        }
        // An earlier round's report is never committed, since the fixes
        // change its content hash. Now previous holds it, so remove it here
        // rather than leave it to the builder, who would remove it first
        // (#221). A committed report stays.
        if (round.kind === "review") {
          const untracked = new Set(
            (await gitStatus(run, root, "swamp-extension-review/"))
              .filter((e) => e.status === "??").flatMap((e) => e.paths),
          );
          for (const r of rounds) {
            if (r.file !== round.file && untracked.has(r.file)) {
              await Deno.remove(`${root}/${r.file}`);
              untracked.delete(r.file);
            }
          }
        }
        context.logger.info(
          "Review of {name}@{version} ({hash}): {kind} {round}",
          {
            name: args.name,
            version,
            hash: contentHash.slice(0, 12),
            kind: round.kind,
            round: round.round,
          },
        );
        const handle = await context.writeResource(
          "reviewRounds",
          build.record(RESOURCE_PREFIX.reviewRounds),
          {
            name: args.name,
            targetDir: root,
            ...(build.later ? { request: build.later.id } : {}),
            specDir,
            rounds: fresh ? [...rounds, round] : rounds,
            ...(published === null ? {} : { published }),
            ...(endedAfter === undefined ? {} : { endedAfter }),
            latest: { ...round, skeleton: dry.skeleton, previous },
          },
        );
        return { dataHandles: [handle] };
      }),
    },
    readiness: {
      description:
        "After the independent review, check the app is ready to publish: the review report " +
        "matches the manifest's name and version with no issue or pending verdict, every " +
        "acceptance criterion of the request being built maps to tests that exist or a " +
        "manual check (acceptance.json beside its outcome spec, in spec/requests/<request " +
        "id>/, or in spec/ in an app built before requests had folders), and the visibility checks, run again on the files as they " +
        "are now with the quality, repo visibility and decision last given, pass, whatever the " +
        "manifest's visibility. A private manifest needs its reason, and a public " +
        "decision clean history and names checks of the commit checked out. If the spec has a recipe, each agreed phrase goes through the recipe " +
        "engine in a throwaway swamp repo, which needs swamp and network access, and " +
        "an app whose manifest says effects-read is run there to time it. " +
        "A checkout that is not the request's being built blocks, as round refuses it, " +
        "as does one whose spec/app-spec.json source, or newest outcome spec, disagrees with the draft record's source. " +
        "For a reuse build, the spec and acceptance.json are in the reuse record's specDir, " +
        "and the app definition and Makefile targets are listed as not applicable. " +
        "Records the readiness resource with a one-screen summary.",
      arguments: ReadinessArgsSchema,
      execute: method(async (args: ReadinessArgs, context: MethodContext) => {
        context.logger.info(
          "Checking whether {name} is ready to publish, in {targetDir}",
          { name: args.name, targetDir: args.targetDir ?? DRAFT_CHECKOUT },
        );
        // On a reuse path the reuse record stands in for the draft (#197).
        const { build, reuse } = await anchorOf(context, args.name);
        checkDelivery(args, build.draft.repository);
        const root = (args.targetDir ?? build.draft.targetDir).replace(
          /\/+$/,
          "",
        );
        await checkDraftTarget(root, build.draft);
        const reviewFile = args.review.startsWith("/")
          ? args.review
          : `${root}/${args.review}`;
        const reviewText = await exists(reviewFile)
          ? await Deno.readTextFile(reviewFile)
          : null;
        const answer = VisibilityAnswerSchema.safeParse(
          await context.readResource?.(
            build.record(RESOURCE_PREFIX.visibility),
          ),
        );
        context.logger.debug("Scanning {targetDir}", { targetDir: root });
        const { files, notRead } = await textFiles(root);
        warnNotRead(context, notRead);
        // The files change after the visibility check (the manifest's
        // visibility, the review report, a late fix): check them again as
        // they are now, with the quality, repo visibility and decision it was
        // given.
        const recheck = async (was: z.infer<typeof VisibilityAnswerSchema>) => {
          const { decision, quality } = was;
          if (
            decision === undefined || quality === undefined ||
            was.targetDir !== root
          ) return "outdated" as const;
          const forPublic = await publicFacts(context, root, {
            decision,
            repoVisibility: was.repoVisibility,
            namesFile: was.namesFile,
          });
          return {
            ...assessVisibility({
              files,
              notRead,
              commits: await newCommits(root, context.runGit),
              quality,
              provisionalQuality: was.provisionalQuality,
              repoVisibility: was.repoVisibility,
              decision,
              privateReason: was.privateReason,
              ...forPublic,
            }),
            decision,
            ...(was.privateReason ? { privateReason: was.privateReason } : {}),
            ...(decision === "public"
              ? {
                commit: { checked: was.commit ?? null, now: headOf(forPublic) },
              }
              : {}),
          };
        };
        const visibility = answer.success ? await recheck(answer.data) : null;
        const swamp = context.runSwamp ?? realSwamp;
        // Evidence is taken from runs on the checkout as it is now, never from
        // what the builder reports: the content hash and quality from swamp,
        // and each test's outcome from running the tests.
        context.logger.debug("Scoring and testing {targetDir}", {
          targetDir: root,
        });
        const quality = await qualityOf(root, swamp);
        const tests = await (context.runTests ?? realTests(swamp, {
          github: githubRepo(build.draft.repository ?? "") !== null,
        }))(root);
        context.logger.info("Ran the app's tests with {flags}", {
          flags:
            (tests.flags?.length ? tests.flags.join(" ") : "no permissions") +
            (tests.config?.length ? `, and ${tests.config.join(" ")}` : ""),
        });
        // The criteria, map and phrases are the request's being built, from
        // its own folder: on a reuse path, the scratch folder outside the
        // checkout.
        const where: { dir: string; files?: RepoFile[] } | { problem: string } =
          reuse ? await scratchSpec(reuse) : specDirOf(
            files,
            build.later?.id ?? null,
            build.recorded ? build.recorded.first : undefined,
          );
        const specDir = "dir" in where ? where.dir : undefined;
        const withSpec = "files" in where && where.files
          ? files.concat(where.files)
          : files;
        // And the checkout must be that request's, or nothing found here
        // says anything about it.
        // A reuse build's spec is in its scratch folder, and the checkout's
        // app spec is the existing app's.
        const specProblem =
          (reuse ? null : checkoutProblem(args.name, files, build)) ??
            ("problem" in where ? where.problem : undefined);
        const recipe = await recipeReadiness(
          withSpec,
          { ...build.draft, specDir },
          swamp,
          { dir: root },
        );
        const earlier = ReadinessSchema.safeParse(
          await context.readResource?.(
            build.record(RESOURCE_PREFIX.readiness),
          ),
        );
        const recorded = await reviewRounds(
          context,
          build.record(RESOURCE_PREFIX.reviewRounds),
        );
        const rounds = buildRounds(
          recorded?.rounds ?? [],
          recorded?.published ?? null,
          recorded?.endedAfter,
        );
        // After a publish, the round it was published from counts again when
        // round would answer with it: the same content, and what ships names
        // each request at the spec version on record (#225 part 2, ADR 0029).
        const version = await manifestVersionIn(root);
        const hash = "error" in quality ? null : quality.contentHash;
        const again = version && hash
          ? publishedRound({
            rounds: recorded?.rounds ?? [],
            published: recorded?.published ?? null,
            version,
            contentHash: hash,
            tags: await shippedTags(root),
            sources: build.sources,
          }).round
          : null;
        const readiness = assessReadiness({
          files: withSpec,
          specDir,
          ...(specProblem ? { specProblem } : {}),
          rounds,
          publishedRound: again,
          recipe,
          review: reviewText === null
            ? null
            : { path: reviewFile, text: reviewText },
          ...(reuse ? { notApplicable: REUSE_NOT_APPLICABLE } : {
            appDefinition: await appDefinitionBlockers(root, files, swamp),
            ...(await profileFacts(root, files, build.draft.files)),
          }),
          visibility,
          quality,
          tests,
          pullRequest: args.pullRequest,
          pushedCommit: args.pushedCommit,
          commit: args.commit,
          ...(earlier.success
            ? {
              earlier: {
                version: earlier.data.version,
                afterPublish: earlier.data.afterPublish ?? [],
              },
            }
            : {}),
        });
        context.logger.info("Readiness for {name}: {ready}", {
          name: args.name,
          ready: readiness.ready,
        });
        const handle = await context.writeResource(
          "readiness",
          build.record(RESOURCE_PREFIX.readiness),
          {
            name: args.name,
            targetDir: root,
            ...(build.later ? { request: build.later.id } : {}),
            ...readiness,
            reviewFile,
            pullRequest: args.pullRequest ?? null,
            pushedCommit: args.pushedCommit ?? null,
            commit: args.commit ?? null,
            assessedAt: new Date().toISOString(),
          },
        );
        return { dataHandles: [handle] };
      }),
    },
    publication: {
      description:
        "After the push, carry out the decision the owner said yes to before it " +
        "(ADR 0008): for public, and only with approvedBy, the person who said yes, " +
        "and commit, the one they said yes to, on which the visibility check must " +
        "have passed for a public decision, " +
        "make the package public with swamp extension visibility --set public --yes; " +
        "for private, change nothing. Then check from outside: the registry API, " +
        "asked with no login, must answer 200 for public and 404 for private, so a " +
        "package that is public without a public decision is flagged. The registry " +
        "has 30 seconds to answer. Records the " +
        "publication resource, one for each request the app is built or changed " +
        "for, and fails on any problem; one from a step that gave no answer says " +
        "whether the package may already be public, and running this again is " +
        "safe. swamp runs in targetDir, or in the build's checkout when that is " +
        "left out: any folder that exists will do, and one that is gone is refused " +
        "before anything is set.",
      arguments: PublicationArgsSchema,
      execute: method(async (args: PublicationArgs, context: MethodContext) => {
        context.logger.info("Checking the publication of {name}: {decision}", {
          name: args.name,
          decision: args.decision,
        });
        // The decision is one build's: the request's being built, with a
        // record of its own, in that build's checkout. On a reuse path the
        // package is the one the recipe or workflow went into.
        const { build } = await anchorOf(context, args.name);
        const pkg = build.draft.modelType;
        // swamp needs a folder to start in, and the build's checkout may be
        // gone: say so before anything is asked or set.
        const cwd = (args.targetDir ?? build.draft.targetDir).replace(
          /\/+$/,
          "",
        );
        const there = await Deno.stat(cwd).then(
          (s) => s.isDirectory,
          () => false,
        );
        if (!there) {
          throw new Error(
            (args.targetDir !== undefined
              ? `targetDir ${cwd} is not a folder that exists. `
              : `${cwd}, the checkout ${args.name} was last built in${
                build.later ? ` for request ${build.later.id}` : ""
              }, is not there any more, and swamp needs a folder to run ` +
                "in. ") +
              "Nothing was changed or recorded. Run this again with " +
              "targetDir, any folder that exists: swamp only asks the " +
              "registry from there, and reads and changes nothing in it.",
          );
        }
        if (args.decision === "public") {
          const last = PublicCheckSchema.safeParse(
            await context.readResource?.(
              build.record(RESOURCE_PREFIX.visibility),
            ),
          );
          const why = !last.success
            ? "the visibility check has not run"
            : last.data.decision !== "public"
            ? "the last visibility check was not for a public decision, so it " +
              "left out the history and the names"
            : last.data.commit !== args.commit
            ? `the last visibility check was of ${
              last.data.commit ?? "no commit"
            }, not ${args.commit}`
            : !last.data.canBePublic || last.data.problems?.length
            ? "the last visibility check did not pass"
            : null;
          if (why) {
            throw new Error(
              `${pkg} was not made public: ${why}. Nothing was changed or ` +
                "recorded. With the published commit checked out, run " +
                "@puddleworks/puddleworks-factory-visibility with " +
                "decision=public and namesFile, and run this again once every " +
                "required check passes.",
            );
          }
        }
        const problems: string[] = [];
        const swamp = context.runSwamp ?? realSwamp;
        const set = args.decision === "public"
          ? ["--set", "public", "--yes"]
          : [];
        // What a step that gave no answer may have left, and what to do.
        const again = (set.length
          ? `${pkg} may already be public, since swamp was asked to make it ` +
            "so first. "
          : "Nothing was set. ") +
          "Running publication again is safe: it sets nothing that is " +
          "already set, and asks again.";
        const cmd = ["extension", "visibility", pkg, ...set, "--json"];
        // A swamp that gives no answer in its time limit throws: the record
        // is still written, with what the registry says.
        const out = await swamp(cmd, cwd).catch((e: unknown) => {
          problems.push(
            `swamp ${cmd.join(" ")} did not finish: ${
              safeText(e instanceof Error ? e.message : String(e))
            }. ${again}`,
          );
          return null;
        });
        let before: string | null = null;
        let after: string | null = null;
        if (out === null) {
          // Said above.
        } else if (out.code !== 0) {
          problems.push(failure(cmd, out));
        } else {
          try {
            const answer = JSON.parse(out.stdout);
            before = typeof answer?.before === "string" ? answer.before : null;
            after = typeof answer?.after === "string" ? answer.after : null;
          } catch {
            problems.push(`swamp ${cmd.join(" ")} did not answer JSON.`);
          }
          if (after !== args.decision && after !== null) {
            problems.push(
              args.decision === "public"
                ? `swamp says ${pkg} is still ${after} after --set public.`
                : `${pkg} is public without a public decision: swamp says it is ${after}.`,
            );
          }
        }
        const expected = args.decision === "public" ? 200 : 404;
        let registryStatus: number | null = null;
        try {
          // No login: what anyone outside the collective sees.
          const res = await io.fetch(`${REGISTRY_API}${pkg}`, {
            redirect: "manual",
            signal: AbortSignal.timeout(REGISTRY_SECONDS * 1000),
          });
          await res.body?.cancel();
          registryStatus = res.status;
        } catch (e) {
          problems.push(
            ((e as Error).name === "TimeoutError"
              ? `The registry API did not answer about ${pkg} within ` +
                `${REGISTRY_SECONDS} seconds.`
              : `The registry API could not be asked about ${pkg}: ${
                safeText((e as Error).message)
              }.`) + ` ${again}`,
          );
        }
        if (registryStatus !== null && registryStatus !== expected) {
          problems.push(
            args.decision === "private" && registryStatus === 200
              ? `${pkg} is public without a public decision: the registry API answered 200 to someone not signed in.`
              : `The registry API answered ${registryStatus}, not ${expected}, for ${pkg} to someone not signed in.`,
          );
        }
        const handle = await context.writeResource(
          "publication",
          build.record(RESOURCE_PREFIX.publication),
          {
            name: args.name,
            ...(build.later ? { request: build.later.id } : {}),
            extension: pkg,
            decision: args.decision,
            ...(args.approvedBy ? { approvedBy: args.approvedBy } : {}),
            ...(args.commit ? { commit: args.commit } : {}),
            before,
            after,
            registryStatus,
            problems,
            checkedAt: new Date().toISOString(),
          },
        );
        if (problems.length) {
          throw new Error(
            `The publication of ${pkg} needs a look:\n- ${
              problems.join("\n- ")
            }`,
          );
        }
        context.logger.info("{pkg} is {decision}, as decided", {
          pkg,
          decision: args.decision,
        });
        return { dataHandles: [handle] };
      }),
    },
  },
};
