/**
 * Before publishing, check the app definition a desk will read (ADR-004 item
 * 1): it is there, it ships in the package, it is for this package, and it
 * agrees with the type's global arguments as swamp loads them.
 *
 * @module
 */
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import {
  definitionTypeProblems,
  parseAppDefinition,
} from "../contracts/app_definition_v1.ts";
import { failure, type SwampRun } from "./recipe_check.ts";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What stops the app definition in `root` going out with the package. */
export async function appDefinitionBlockers(
  root: string,
  files: Array<{ path: string; text: string }>,
  run: SwampRun,
): Promise<string[]> {
  let manifest: unknown = null;
  try {
    manifest = parseYaml(
      files.find((f) => f.path === "manifest.yaml")?.text ?? "",
    );
  } catch {
    // readiness already says the manifest can't be read.
  }
  const pkg = isObj(manifest) && typeof manifest.name === "string"
    ? manifest.name
    : "";
  const app = pkg.split("/")[1];
  if (!app) return [];
  const file = `${app}.app-definition.json`;
  const text = files.find((f) => f.path === file)?.text;
  if (text === undefined) {
    return [
      `There is no ${file}, which a desk reads to set the app up: render the draft again, or write one as docs/contracts/app-definition.md in the Factory says.`,
    ];
  }
  const blockers: string[] = [];
  const shipped = isObj(manifest) && Array.isArray(manifest.additionalFiles)
    ? manifest.additionalFiles
    : [];
  if (!shipped.includes(file)) {
    blockers.push(
      `The manifest's additionalFiles doesn't list ${file}, so the package would go out without it.`,
    );
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return [...blockers, `${file} is not JSON.`];
  }
  const parsed = parseAppDefinition(value);
  if (!parsed.ok) {
    return [...blockers, ...parsed.problems.map((p) => `${file}: ${p}`)];
  }
  if (parsed.definition.extension !== pkg) {
    blockers.push(
      `${file} is for ${parsed.definition.extension}, but the manifest publishes ${pkg}.`,
    );
  }
  let globalArguments: unknown;
  try {
    globalArguments = await typeGlobalArguments(root, pkg, run);
  } catch (e) {
    return [
      ...blockers,
      `${file} could not be checked against the type: ${(e as Error).message}`,
    ];
  }
  return [
    ...blockers,
    ...definitionTypeProblems(parsed.definition, globalArguments).map((p) =>
      `${file}: ${p}`
    ),
  ];
}

/** The type's global arguments, as swamp loads it from the checkout. */
async function typeGlobalArguments(
  root: string,
  type: string,
  run: SwampRun,
): Promise<unknown> {
  const dir = await Deno.makeTempDir({ prefix: "factory-app-definition-" });
  try {
    for (
      const args of [
        ["repo", "init"],
        ["extension", "source", "add", root, "--json"],
        ["behavior", "type", "describe", type, "--json"],
      ]
    ) {
      const r = await run(args, dir);
      if (r.code !== 0) throw new Error(failure(args, r));
      if (args[2] === "describe") return JSON.parse(r.stdout)?.globalArguments;
    }
  } finally {
    await Deno.remove(dir, { recursive: true }).catch(() => {});
  }
}
