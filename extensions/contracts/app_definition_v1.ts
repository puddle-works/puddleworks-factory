/**
 * puddleworks.dev/app-definition/v1 — which settings an app has, and which of
 * them are secret.
 *
 * Factory writes one with a build, so a desk that pulls the package knows what
 * to set up, and checks it against the package's type before publishing. A
 * setting is a global argument of the type; run inputs come from the
 * workflow's input schema and are never listed.
 *
 * This is Factory's own copy of the contract, which Distribution owns
 * (ADR-001: no shared code). docs/contracts/app-definition.md says how Factory
 * uses it; it tests against Distribution's example file, copied unchanged.
 *
 * @module
 */
import { z } from "npm:zod@4";

/** The `apiVersion` every v1 app definition carries. */
export const APP_DEFINITION_V1 = "puddleworks.dev/app-definition/v1";

const scopedName = z.string().regex(/^@[a-z0-9-]+\/[a-z0-9-]+$/);

/** One setting: a global argument set once per instance, not per run. */
const SettingSchema = z.object({
  name: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  description: z.string().min(1),
  /** True for secrets: setup takes a vault key for it, never a value. */
  sensitive: z.boolean(),
});

/** The settings of one packaged app. */
export const AppDefinitionSchema = z.object({
  apiVersion: z.literal(APP_DEFINITION_V1),
  kind: z.literal("AppDefinition"),
  /** Package name of the extension this defines, `@<scope>/<name>`. */
  extension: scopedName,
  /** The package's workflow to deploy, `@<scope>/<name>`. */
  workflow: scopedName.optional(),
  /** Every setting the app has; empty when it has none. */
  settings: z.array(SettingSchema),
}).superRefine((definition, ctx) => {
  const seen = new Set<string>();
  definition.settings.forEach((setting, i) => {
    if (seen.has(setting.name)) {
      ctx.addIssue({
        code: "custom",
        path: ["settings", i, "name"],
        message: `"${setting.name}" is listed more than once`,
      });
    }
    seen.add(setting.name);
  });
});

/** A parsed `puddleworks.dev/app-definition/v1`. */
export type AppDefinition = z.infer<typeof AppDefinitionSchema>;

/** Read an app definition from parsed JSON. Problems are plain language. */
export function parseAppDefinition(
  value: unknown,
):
  | { ok: true; definition: AppDefinition }
  | { ok: false; problems: string[] } {
  const parsed = AppDefinitionSchema.safeParse(value);
  if (parsed.success) return { ok: true, definition: parsed.data };
  return {
    ok: false,
    problems: parsed.error.issues.map((issue) => {
      const where = issue.path.join(".") || "(top level)";
      return where === "apiVersion"
        ? `apiVersion must be "${APP_DEFINITION_V1}".`
        : `${where}: ${issue.message}`;
    }),
  };
}

/**
 * Where an app definition and its type's global arguments disagree, as the
 * JSON Schema `swamp behavior type describe --json` gives them: a listed
 * setting that isn't a global argument, a sensitivity that differs, and a
 * required global argument left out. The same check Distribution's deploy
 * makes once serve has loaded the type. Empty when they agree.
 */
export function definitionTypeProblems(
  definition: AppDefinition,
  globalArguments: unknown,
): string[] {
  const schema = (globalArguments ?? {}) as {
    properties?: Record<string, { sensitive?: unknown }>;
    required?: string[];
  };
  const properties = schema.properties ?? {};
  const problems: string[] = [];
  for (const { name, sensitive } of definition.settings) {
    if (!Object.hasOwn(properties, name)) {
      problems.push(
        `${name} is in the app definition but is not a global argument of the type`,
      );
    } else if ((properties[name]?.sensitive === true) !== sensitive) {
      problems.push(
        sensitive
          ? `${name} is sensitive in the app definition but not in the type`
          : `${name} is sensitive in the type but not in the app definition`,
      );
    }
  }
  const listed = new Set(definition.settings.map((s) => s.name));
  for (const name of schema.required ?? []) {
    if (!listed.has(name)) {
      problems.push(
        `${name} is a required global argument of the type, but the app definition does not list it`,
      );
    }
  }
  return problems;
}
