/**
 * Tests for the gate's two workflows: the check, and the recipe that answers
 * "readiness for <app>" from the last one.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/models/workflow_gate_test.ts
 *
 * @module
 */
import { assert, assertEquals } from "jsr:@std/assert@1.0.19";
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import { model } from "./gate.ts";

interface Workflow {
  name: string;
  tags?: Record<string, string>;
  inputs: {
    properties: Record<string, { type?: string; default?: unknown }>;
    required: string[];
  };
  jobs: {
    steps: {
      task: {
        type: string;
        modelIdOrName: string;
        methodName: string;
        inputs: Record<string, string>;
      };
    }[];
  }[];
}
const read = async (file: string) =>
  parseYaml(
    await Deno.readTextFile(
      new URL(`../../workflows/${file}`, import.meta.url),
    ),
  ) as Workflow;
const gate = await read("workflow-readiness-gate.yaml");
const recipe = await read("workflow-readiness-gate-recipe.yaml");
const stepOf = (w: Workflow) => {
  const steps = w.jobs.flatMap((j) => j.steps);
  assertEquals(steps.length, 1);
  return steps[0].task;
};

Deno.test("gate workflow: is named as agreed, and passes every input to check", () => {
  assertEquals(gate.name, "@puddleworks/factory-readiness-gate");
  const task = stepOf(gate);
  assertEquals(task.modelIdOrName, "factory-readiness-gate");
  assertEquals(task.methodName, "check");
  const args = Object.keys(model.methods.check.arguments.shape).sort();
  assertEquals(Object.keys(gate.inputs.properties).sort(), args);
  assertEquals(Object.keys(task.inputs).sort(), args);
  for (const [name, value] of Object.entries(task.inputs)) {
    assertEquals(value, `\${{ inputs.${name} }}`);
  }
  assertEquals(gate.inputs.required.sort(), ["app", "commit"]);
  for (
    const [name, { default: blank }] of Object.entries(gate.inputs.properties)
  ) {
    if (gate.inputs.required.includes(name)) continue;
    assertEquals(blank, name === "captureNumber" ? 0 : "", name);
  }
});

Deno.test("gate recipe AC5: the agreed phrase asks latest for that app, with the agreed empty answer", () => {
  const task = stepOf(recipe);
  assertEquals(task.modelIdOrName, "factory-readiness-gate");
  assertEquals(task.methodName, "latest");
  assertEquals(task.inputs, { app: "${{ inputs.app }}" });
  const tag = JSON.parse(recipe.tags!.puddlerouterRecipe);
  assertEquals(tag.extension, model.type);
  assertEquals(tag.dataName, "answer");
  assertEquals(tag.empty, "No readiness check has been run for that app yet.");
  assertEquals(tag.each, { path: "items", line: "{line}" });
  const app = (text: string) => new RegExp(tag.pattern, "i").exec(text)?.[1];
  assertEquals(tag.inputs, { app: { capture: 1, as: "word" } });
  for (
    const text of [
      "readiness for agent-exchange",
      "Readiness for agent-exchange?",
      "readiness for agent-exchange.",
    ]
  ) assertEquals(app(text), "agent-exchange", text);
  for (
    const text of [
      "readiness for",
      "readiness for agent-exchange and capture",
      "check readiness for the launch",
      "work readiness",
      "readiness for a/b",
    ]
  ) assertEquals(app(text), undefined, text);
  assert(
    model.methods.latest.arguments.safeParse({ app: "agent-exchange" }).success,
  );
});
