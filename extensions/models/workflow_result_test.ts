/**
 * Tests for workflows/workflow-result.yaml: it writes a build-result/v1 from
 * its inputs and this model's own draft, and reads no other app's data.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/workflow_result_test.ts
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
  new URL("../../workflows/workflow-result.yaml", import.meta.url),
);
const workflow = parseYaml(TEXT) as {
  name: string;
  inputs: {
    properties: Record<string, { type?: string; default?: unknown }>;
    required: string[];
  };
  jobs: { steps: Step[] }[];
};
const steps = workflow.jobs.flatMap((j) => j.steps);

Deno.test("result workflow: is named for the package", () => {
  assertEquals(workflow.name, "@puddleworks/puddleworks-factory-result");
});

Deno.test("result workflow: the repository, pull request, out file and published inputs may be left blank", () => {
  assertEquals(workflow.inputs.required.sort(), ["buildRef", "name"]);
  assertEquals(workflow.inputs.properties.repository.default, "");
  assertEquals(workflow.inputs.properties.pullRequest.default, "");
  assertEquals(workflow.inputs.properties.out.default, "");
  assertEquals(workflow.inputs.properties.publishedVersion.default, "");
  assertEquals(workflow.inputs.properties.publishedVisibility.default, "");
});

Deno.test("result workflow: examples are a list, empty until they are checked", () => {
  assertEquals(workflow.inputs.properties.examples.type, "array");
  assertEquals(workflow.inputs.properties.examples.default, []);
});

Deno.test("result workflow: one step passes every input to result", () => {
  assertEquals(steps.length, 1);
  const [step] = steps;
  assertEquals(step.task.type, "model_method");
  assertEquals(step.task.modelIdOrName, "puddleworks-factory");
  assertEquals(step.task.methodName, "result");
  const args = Object.keys(model.methods.result.arguments.shape).sort();
  assertEquals(Object.keys(workflow.inputs.properties).sort(), args);
  assertEquals(Object.keys(step.task.inputs ?? {}).sort(), args);
  for (const [name, value] of Object.entries(step.task.inputs ?? {})) {
    assertEquals(value, `\${{ inputs.${name} }}`);
  }
});

Deno.test("result workflow: reads no stored data and mentions no request", () => {
  assertEquals(/\bdata\.(latest|query)\(/.test(TEXT), false);
  assertEquals(/request/i.test(TEXT.replace(/pull ?request/gi, "")), false);
});

Deno.test("result workflow: publishedVisibility is who can see the package, not how it was pushed", () => {
  const text = TEXT.replace(/\s+/g, " ");
  assertEquals(text.includes("pushed with"), false);
  assertEquals(
    text.includes("who can see the package once the build is done"),
    true,
  );
});
