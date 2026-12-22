/**
 * Tests for workflows/workflow-publication.yaml: it carries out the
 * publication decision for an app this model drafted, through the
 * publication method, and needs a person's name to make it public.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/workflow_publication_test.ts
 *
 * @module
 */
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import { model } from "./draft.ts";

const workflow = parseYaml(
  await Deno.readTextFile(
    new URL("../../workflows/workflow-publication.yaml", import.meta.url),
  ),
) as {
  name: string;
  inputs: {
    properties: Record<string, { default?: unknown; enum?: string[] }>;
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

Deno.test("publication workflow: runs the publication method with every input", () => {
  assertEquals(workflow.name, "@puddleworks/puddleworks-factory-publication");
  assertEquals(steps.length, 1);
  assertEquals(steps[0].task.modelIdOrName, "puddleworks-factory");
  assertEquals(steps[0].task.methodName, "publication");
  assertEquals(Object.keys(steps[0].task.inputs).sort(), [
    "approvedBy",
    "commit",
    "decision",
    "name",
    "targetDir",
  ]);
  // Every argument of the method is an input of the workflow, passed on.
  assertEquals(
    Object.keys(workflow.inputs.properties).sort(),
    Object.keys(model.methods.publication.arguments.shape).sort(),
  );
  for (const [name, value] of Object.entries(steps[0].task.inputs)) {
    assertEquals(value, `\${{ inputs.${name} }}`);
  }
});

Deno.test("publication workflow: targetDir left blank is the build's checkout", () => {
  const blank = workflow.inputs.properties.targetDir.default;
  assertEquals(blank, "");
  assertEquals(
    model.methods.publication.arguments.parse({
      name: "my-app",
      decision: "private",
      targetDir: blank,
    }).targetDir,
    undefined,
  );
});

Deno.test("publication workflow: a public decision passed with approvedBy left blank is refused", () => {
  assertEquals(workflow.inputs.required, ["name", "decision"]);
  assertEquals(workflow.inputs.properties.decision.enum, ["public", "private"]);
  const blank = workflow.inputs.properties.approvedBy.default;
  assertEquals(
    model.methods.publication.arguments.safeParse({
      name: "my-app",
      decision: "public",
      approvedBy: blank,
    }).success,
    false,
  );
  assertEquals(
    model.methods.publication.arguments.safeParse({
      name: "my-app",
      decision: "private",
      approvedBy: blank,
    }).success,
    true,
  );
});
