/**
 * Tests for reading a job's inputs from an app's ci.yml.
 *
 * Run with:
 *   $(swamp doctor extensions --json | jq -r .denoPath) test extensions/lib/ci_test.ts
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { ciInput, withCiVisibility } from "./ci.ts";

const ci = (publishWith: string) =>
  `jobs:
  tests:
    runs-on: ubuntu-24.04
    steps:
      - run: deno test --allow-net extensions/models/
  publish:
    uses: puddle-works/puddle-tooling/.github/workflows/publish.yml@v0.2.3
    with:
      visibility: private # must equal visibility: in manifest.yaml
${publishWith}
      dry-run: true
`;

Deno.test("ciInput: the value the publish job gives, not a line that looks like it", () => {
  // A job named like the input, above the job that gives it.
  assertEquals(
    ciInput(
      ci("      tests: deno test -R extensions/models/ # as CI"),
      "tests",
    ),
    "deno test -R extensions/models/",
  );
  assertEquals(
    ciInput(ci('      tests: "deno test --allow-write"'), "tests"),
    "deno test --allow-write",
  );
  assertEquals(
    ciInput(
      ci(
        "      tests: >-\n        deno test --allow-read\n        --allow-run=git",
      ),
      "tests",
    ),
    "deno test --allow-read --allow-run=git",
  );
});

Deno.test("ciInput: the publish job's value, not another called workflow's (#147)", () => {
  const other = `jobs:
  lint:
    uses: example/tools/.github/workflows/lint.yml@v1
    with:
      tests: deno test -A
      accepted-warnings: env-read
${
    ci("      tests: deno test -R\n      accepted-warnings: deno-command")
      .slice(6)
  }`;
  assertEquals(ciInput(other, "tests"), "deno test -R");
  assertEquals(ciInput(other, "accepted-warnings"), "deno-command");
  // A publish job that doesn't give it leaves it empty, not another job's.
  assertEquals(
    ciInput(other.replace("      tests: deno test -R\n", ""), "tests"),
    "",
  );
});

Deno.test("ciInput: no value is empty, never the next line", () => {
  assertEquals(
    ciInput(ci("      accepted-warnings:"), "accepted-warnings"),
    "",
  );
  assertEquals(
    ciInput(
      ci("      accepted-warnings:\n        - deno-command"),
      "accepted-warnings",
    ),
    "",
  );
  assertEquals(ciInput(ci("      tests: deno test"), "accepted-warnings"), "");
  assertEquals(ciInput("jobs: [", "tests"), "");
  assertEquals(ciInput("on: push\n", "tests"), "");
  assertEquals(ciInput(null, "tests"), "");
});

Deno.test("withCiVisibility: sets each visibility input, and leaves the rest as it was", () => {
  const text = (v: string) =>
    `# visibility: private in a comment\njobs:\n  publish:\n    with:\n` +
    `      visibility: ${v} # must equal visibility: in manifest.yaml\n` +
    `      dry-run: true\n`;
  assertEquals(withCiVisibility(text("private"), "public"), text("public"));
  assertEquals(withCiVisibility(text("public"), "private"), text("private"));
  assertEquals(withCiVisibility(text('"private"'), "public"), text('"public"'));
  for (
    const same of [
      text("${{ inputs.visibility }}"),
      "theirs",
      "",
      "visibility: private\n",
      "      visibility: private-ish\n",
    ]
  ) assertEquals(withCiVisibility(same, "public"), same);
});
