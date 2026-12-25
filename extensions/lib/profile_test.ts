/**
 * Tests for readiness's check of an app's builder profile, spec/factory.json
 * (#232): it parses, every path it names is in the checkout, and every
 * request of the app is served by some method, and no other.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/profile_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import { PROFILE_FILE, profileBlockers, starterProfile } from "./profile.ts";
import { parseFactoryProfile } from "../contracts/factory_profile_v1.ts";

const EXAMPLE = JSON.parse(
  await Deno.readTextFile(
    new URL(
      "../../docs/contracts/factory-profile.v1.example.json",
      import.meta.url,
    ),
  ),
);
const FIRST = "00000000-0000-4000-8000-000000000001";
const LATER = "later-request";

/** The files and folders the example names, made in a fresh checkout. */
async function checkout(): Promise<string> {
  const root = await Deno.makeTempDir();
  for (
    const f of [
      "extensions/models/obsidian_puddle_scanner.ts",
      "extensions/models/obsidian_puddle_scanner_test.ts",
      "workflows/workflow-obsidian-scan.yaml",
    ]
  ) {
    await Deno.mkdir(`${root}/${f.slice(0, f.lastIndexOf("/"))}`, {
      recursive: true,
    });
    await Deno.writeTextFile(`${root}/${f}`, "x\n");
  }
  await Deno.mkdir(`${root}/extensions/models/fixtures/vault`, {
    recursive: true,
  });
  return root;
}

type Files = Array<{ path: string; text: string }>;

/** The checkout's text files: the profile, an outcome spec and an app spec. */
function files(
  profile: unknown,
  { later = [] as string[], first = FIRST as string | null } = {},
): Files {
  const out: Files = [
    {
      path: "spec/app-spec.json",
      text: JSON.stringify({ requests: later.map((id) => ({ id })) }),
    },
  ];
  if (first) {
    out.push({
      path: "spec/requests/x/outcome-spec.v1.json",
      text: JSON.stringify({ request: { id: first } }),
    });
  }
  if (profile !== undefined) {
    out.push({
      path: PROFILE_FILE,
      text: typeof profile === "string" ? profile : JSON.stringify(profile),
    });
  }
  return out;
}

function edited(edit: (p: typeof EXAMPLE) => void): unknown {
  const copy = structuredClone(EXAMPLE);
  edit(copy);
  return copy;
}

async function blockers(fs: Files, make?: (root: string) => Promise<void>) {
  const root = await checkout();
  try {
    await make?.(root);
    return (await profileBlockers(root, fs)).blockers;
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

Deno.test("profile check: the example in a checkout that has what it names passes", async () => {
  assertEquals(await blockers(files(EXAMPLE)), []);
});

Deno.test("profile check: a profile that isn't JSON, or isn't valid, blocks, naming the file", async () => {
  const notJson = await blockers(files("{ not json"));
  assertEquals(notJson.length, 1);
  assertStringIncludes(notJson[0], `${PROFILE_FILE} is not JSON`);
  const invalid = await blockers(
    files(edited((p) => p.methods[0].model = "../x.ts")),
  );
  assertEquals(invalid.length, 1);
  assertStringIncludes(invalid[0], `${PROFILE_FILE}: methods.0.model`);
});

Deno.test("profile check: every path it names must be in the checkout, a folder as a folder", async () => {
  const cases: Array<[string, (p: typeof EXAMPLE) => void]> = [
    [
      "methods.0.model",
      (p) => p.methods[0].model = "extensions/models/gone.ts",
    ],
    [
      "methods.0.workflow",
      (p) => p.methods[0].workflow = "workflows/gone.yaml",
    ],
    ["methods.0.recipe", (p) => p.methods[0].recipe = "workflows/recipe.yaml"],
    ["newMethods.tests", (p) => p.newMethods.tests = "tests/"],
    ["reuse.0.path", (p) => p.reuse[0].path = "lib/gone.ts"],
    // A file named as a folder.
    [
      "fixtures.0.path",
      (p) => p.fixtures[0].path = "workflows/workflow-obsidian-scan.yaml/",
    ],
  ];
  for (const [where, edit] of cases) {
    const got = await blockers(files(edited(edit)));
    assertEquals(got.length, 1, `${where}: ${got}`);
    assertStringIncludes(got[0], PROFILE_FILE);
    assertStringIncludes(got[0], where);
    assertStringIncludes(got[0], "not in the checkout");
  }
  // A folder without its trailing slash, and ./ in front, are fine.
  assertEquals(
    await blockers(files(edited((p) => {
      p.fixtures[0].path = "extensions/models/fixtures/vault";
      p.newMethods.model = "./extensions/models/obsidian_puddle_scanner.ts";
    }))),
    [],
  );
});

Deno.test("profile check: a path through a symlink blocks, since it may lead out of the repo", async () => {
  const got = await blockers(
    files(edited((p) => p.reuse[0].path = "out/x.ts")),
    async (root) => {
      await Deno.mkdir(`${root}/away`);
      await Deno.writeTextFile(`${root}/away/x.ts`, "x\n");
      await Deno.symlink(`${root}/away`, `${root}/out`);
    },
  );
  assertEquals(got.length, 1, String(got));
  assertStringIncludes(got[0], "reuse.0.path");
  assertStringIncludes(got[0], "symlink");
});

Deno.test("profile check: every request of the app is served, and no other", async () => {
  // A later request in the app spec that no method serves.
  const unserved = await blockers(files(EXAMPLE, { later: [LATER] }));
  assertEquals(unserved.length, 1, String(unserved));
  assertStringIncludes(
    unserved[0],
    `request ${LATER} is in no method's serves`,
  );
  // Served by a second method, it passes.
  assertEquals(
    await blockers(
      files(
        edited((p) =>
          p.methods.push({ ...p.methods[0], name: "send", serves: [LATER] })
        ),
        { later: [LATER] },
      ),
    ),
    [],
  );
  // The first request's id comes from its outcome spec: another id there
  // leaves the profile's served id unknown and the real one unserved.
  const other = await blockers(files(EXAMPLE, { first: "another" }));
  assertEquals(other.length, 2, String(other));
  assertStringIncludes(
    other.join("\n"),
    "request another is in no method's serves",
  );
  assertStringIncludes(
    other.join("\n"),
    `methods.0.serves names request ${FIRST}, which is not one of this app's requests`,
  );
});

Deno.test("profile check: with no profile in the checkout there is nothing to check here", async () => {
  assertEquals(await blockers(files(undefined, { later: [LATER] })), []);
});

const APP = JSON.parse(
  await Deno.readTextFile(
    new URL("../../docs/contracts/app-spec.v1.example.json", import.meta.url),
  ),
);
const AT = {
  extension: "@puddleworks/obsidian-puddle-scanner",
  model: "extensions/models/obsidian_puddle_scanner.ts",
  tests: "extensions/models/obsidian_puddle_scanner_test.ts",
  workflow: "workflows/workflow-obsidian-puddle-scanner.yaml",
};

Deno.test("profile starter: from the drafted app, a profile that parses, for the builder to complete", () => {
  const starter = starterProfile(APP, AT, [FIRST]);
  const parsed = parseFactoryProfile(starter);
  assertEquals(parsed.ok, true, parsed.ok ? "" : parsed.problems.join("\n"));
  assertEquals(starter.extension, AT.extension);
  assertEquals(starter.home.for, APP.specification.purpose);
  assertEquals(starter.home.never, [
    "Never creating requests automatically",
    "Never AI classification of the matches",
    "Never editing the vault",
  ]);
  assertEquals(starter.methods, [{
    name: "run",
    model: AT.model,
    workflow: AT.workflow,
    // No recipe, so nothing says it is read-only: the builder decides.
    readOnly: false,
    serves: [FIRST],
  }]);
  assertEquals(starter.newMethods, {
    model: AT.model,
    workflow: "workflows/",
    tests: AT.tests,
  });
  assertEquals([starter.reuse, starter.fixtures], [[], []]);
  assertEquals(starter.invariants.map((i) => i.id), [
    "INV1",
    "INV2",
    "INV3",
    "INV4",
  ]);
  assertEquals(
    starter.invariants.at(-1)!.text,
    "Existing methods, inputs, settings and workflows keep their names and behaviour",
  );
});

Deno.test("profile starter: a recipe makes run read-only, and a secret setting is an invariant", () => {
  const app = structuredClone(APP);
  app.specification.outOfScope = ["Never edit the vault"];
  app.specification.settings = [
    { name: "vaultPath", description: "x", sensitive: false },
    { name: "apiToken", description: "x", sensitive: true },
  ];
  const starter = starterProfile(
    app,
    { ...AT, recipe: "workflows/recipe-scan.yaml" },
    [],
  );
  assertEquals(starter.methods[0].recipe, "workflows/recipe-scan.yaml");
  assertEquals(starter.methods[0].readOnly, true);
  assertEquals(starter.methods[0].serves, []);
  // An out-of-scope line that already says Never isn't doubled.
  assertEquals(starter.home.never, ["Never edit the vault"]);
  assertEquals(starter.invariants.map((i) => i.text), [
    "Never edit the vault",
    "apiToken is a secret: it is never logged, recorded or written to a resource",
    "Existing methods, inputs, settings and workflows keep their names and behaviour",
  ]);
  assertEquals(parseFactoryProfile(starter).ok, true);
});

// Review F1: readiness reads only plain text files, so a profile that is a
// symlink, binary or over 512 KB is missing from `files` but still there.
Deno.test("profile check: a profile that is there but wasn't read blocks", async () => {
  const got = await blockers(files(undefined), async (root) => {
    await Deno.mkdir(`${root}/spec`, { recursive: true });
    await Deno.writeTextFile(`${root}/elsewhere.json`, JSON.stringify(EXAMPLE));
    await Deno.symlink(`${root}/elsewhere.json`, `${root}/${PROFILE_FILE}`);
  });
  assertEquals(got, [
    `${PROFILE_FILE} is there but wasn't read (a symlink, binary or over 512 KB).`,
  ]);
});

// Review F2: an outcome spec whose request can't be told is said, not skipped.
Deno.test("profile check: an outcome spec with no readable request.id is named", async () => {
  const fs = files(EXAMPLE);
  fs.push(
    { path: "spec/requests/y/outcome-spec.v1.json", text: "{ not json" },
    {
      path: "spec/requests/z/outcome-spec.v2.json",
      text: JSON.stringify({ request: { id: 7 } }),
    },
  );
  assertEquals(await blockers(fs), [
    `${PROFILE_FILE}: can't tell which request spec/requests/y/outcome-spec.v1.json is.`,
    `${PROFILE_FILE}: can't tell which request spec/requests/z/outcome-spec.v2.json is.`,
  ]);
});

// Confirm review of cc81b31: a dangling symlink is there too, and a folder
// at the profile's path is said as such.
Deno.test("profile check: a dangling symlink, or a folder, at spec/factory.json blocks, each said plainly", async () => {
  const dangling = await blockers(files(undefined), async (root) => {
    await Deno.mkdir(`${root}/spec`, { recursive: true });
    await Deno.symlink(`${root}/nowhere.json`, `${root}/${PROFILE_FILE}`);
  });
  assertEquals(dangling, [
    `${PROFILE_FILE} is there but wasn't read (a symlink, binary or over 512 KB).`,
  ]);
  const folder = await blockers(files(undefined), async (root) => {
    await Deno.mkdir(`${root}/${PROFILE_FILE}`, { recursive: true });
  });
  assertEquals(folder, [
    `${PROFILE_FILE} is a folder: the profile must be a JSON file.`,
  ]);
});

Deno.test("profile check: an outcome spec with an empty request.id is named", async () => {
  const fs = files(EXAMPLE);
  fs.push({
    path: "spec/requests/e/outcome-spec.v1.json",
    text: JSON.stringify({ request: { id: "" } }),
  });
  assertEquals(await blockers(fs), [
    `${PROFILE_FILE}: can't tell which request spec/requests/e/outcome-spec.v1.json is.`,
  ]);
});

// Y337: a missing profile blocks only an app whose draft wrote one.
Deno.test("profile check: a missing profile blocks only when the draft wrote one, and says it is missing", async () => {
  const root = await checkout();
  try {
    const old = await profileBlockers(root, files(undefined));
    assertEquals(old, { blockers: [], missing: true });
    const drafted = await profileBlockers(root, files(undefined), {
      required: true,
    });
    assertEquals(drafted.missing, true);
    assertEquals(drafted.blockers.length, 1);
    assertStringIncludes(
      drafted.blockers[0],
      `${PROFILE_FILE} is missing, but this app's draft wrote one`,
    );
    // There, it is checked as usual whichever the draft did.
    assertEquals(
      await profileBlockers(root, files(EXAMPLE), { required: true }),
      {
        blockers: [],
        missing: false,
      },
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});
