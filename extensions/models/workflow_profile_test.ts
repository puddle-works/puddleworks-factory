/**
 * Tests for workflows/workflow-profile.yaml: it passes every input to the
 * draft model's profile method, and reads no other app's data.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/workflow_profile_test.ts
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import { model } from "./draft.ts";

interface Step {
  name: string;
  task: {
    type: string;
    modelIdOrName?: string;
    methodName?: string;
    inputs?: Record<string, string>;
  };
}

const TEXT = await Deno.readTextFile(
  new URL("../../workflows/workflow-profile.yaml", import.meta.url),
);
const workflow = parseYaml(TEXT) as {
  name: string;
  inputs: {
    properties: Record<
      string,
      { type?: string; default?: unknown; description?: string }
    >;
    required: string[];
  };
  jobs: { steps: Step[] }[];
};
const steps = workflow.jobs.flatMap((j) => j.steps);

Deno.test("profile workflow: is named for the package, and listed in the manifest", async () => {
  assertEquals(workflow.name, "@puddleworks/puddleworks-factory-profile");
  const manifest = await Deno.readTextFile(
    new URL("../../manifest.yaml", import.meta.url),
  );
  assertEquals(/^ {2}- workflow-profile\.yaml$/m.test(manifest), true);
});

Deno.test("profile workflow: needs only the name", () => {
  assertEquals(workflow.inputs.required, ["name"]);
  assertEquals(workflow.inputs.properties.targetDir.default, "");
  assertEquals(workflow.inputs.properties.adopt.default, false);
});

Deno.test("profile workflow: one step passes every input to profile", () => {
  assertEquals(steps.length, 1);
  const [step] = steps;
  assertEquals(step.task.type, "model_method");
  assertEquals(step.task.modelIdOrName, "puddleworks-factory");
  assertEquals(step.task.methodName, "profile");
  const args = Object.keys(model.methods.profile.arguments.shape).sort();
  assertEquals(Object.keys(workflow.inputs.properties).sort(), args);
  assertEquals(Object.keys(step.task.inputs ?? {}).sort(), args);
  for (const [name, value] of Object.entries(step.task.inputs ?? {})) {
    assertEquals(value, `\${{ inputs.${name} }}`);
  }
});

Deno.test("profile workflow: reads no stored data", () => {
  assertEquals(/\bdata\.(latest|query)\(/.test(TEXT), false);
});
