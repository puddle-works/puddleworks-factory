/**
 * Tests for workflows/workflow-reuse.yaml: it records the reuse build that
 * stands in for a draft (#183), through the reuse method, with every input.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/workflow_reuse_test.ts
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import { model } from "./draft.ts";

const workflow = parseYaml(
  await Deno.readTextFile(
    new URL("../../workflows/workflow-reuse.yaml", import.meta.url),
  ),
) as {
  name: string;
  inputs: {
    properties: Record<string, { enum?: string[] }>;
    required: string[];
  };
  jobs: Array<{
    steps: Array<{
      task: {
        modelIdOrName: string;
        methodName: string;
        inputs: Record<string, string>;
      };
    }>;
  }>;
};
const steps = workflow.jobs.flatMap((j) => j.steps);

Deno.test("reuse workflow: runs the reuse method with every input, all required", () => {
  assertEquals(workflow.name, "@puddleworks/puddleworks-factory-reuse");
  assertEquals(steps.length, 1);
  assertEquals(steps[0].task.modelIdOrName, "puddleworks-factory");
  assertEquals(steps[0].task.methodName, "reuse");
  const args = Object.keys(model.methods.reuse.arguments.shape).sort();
  assertEquals(Object.keys(workflow.inputs.properties).sort(), args);
  assertEquals([...workflow.inputs.required].sort(), args);
  for (const [name, value] of Object.entries(steps[0].task.inputs)) {
    assertEquals(value, `\${{ inputs.${name} }}`);
  }
  assertEquals(Object.keys(steps[0].task.inputs).sort(), args);
});

Deno.test("reuse workflow: offers only the verdicts that write into an existing repo", () => {
  assertEquals(workflow.inputs.properties.verdict.enum, [
    "recipe-in-our-extension",
    "recipe-in-pack",
    "workflow-in-our-extension",
    "workflow-app",
  ]);
});
