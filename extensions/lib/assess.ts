/**
 * The reuse check that runs before anything is built: does an existing
 * extension already do exactly what the outcome asks? The builder searches
 * (`swamp extension search`, `swamp behavior type search`, `describe`) and
 * says, for each candidate method, which fit checks it passed. This decides
 * what that means. Nothing here does I/O.
 *
 * @module
 */
import { z } from "npm:zod@4";

/** The fit checks of puddleworks-factory#41, in its order. */
export const FIT_CHECKS = [
  "wholeJob",
  "readOnly",
  "inputs",
  "settings",
  "output",
] as const;

/** What each fit check asks, in plain words. */
export const FIT_CHECK_TEXT: Record<(typeof FIT_CHECKS)[number], string> = {
  wholeJob:
    "an existing method produces the spec's output from its inputs, with nothing out of scope added",
  readOnly: "the method is read-only",
  inputs:
    "every spec input maps to a method argument, as int, repo or word, or fixed in the step",
  settings:
    "every spec setting maps to the extension's model definition, sensitive ones by vault.get(...)",
  output:
    "the output can be shown as text with each, template and empty (for a schedule: it is what the spec's output asks for)",
};

/**
 * A registry package name: a scope, then one or more parts, such as
 * `@webframp/github` or `@swamp/aws/ec2`. No part is empty, `.` or `..`.
 */
export const ExtensionNameSchema = z.string()
  .regex(/^@[\w.-]+(\/[\w.-]+)+$/)
  .refine(
    (name) => !name.slice(1).split("/").some((p) => p === "." || p === ".."),
    "no part of the name may be . or ..",
  );

export const CandidateSchema = z.object({
  /** The extension package, e.g. `@webframp/github` or `@swamp/aws/ec2`. */
  extension: ExtensionNameSchema,
  /** The model type the method is on. */
  type: z.string().min(1),
  method: z.string().min(1),
  /** Each fit check, true when it passed. */
  checks: z.object(
    Object.fromEntries(FIT_CHECKS.map((c) => [c, z.boolean()])) as Record<
      (typeof FIT_CHECKS)[number],
      z.ZodBoolean
    >,
  ),
  /** What the builder saw, for the person deciding. */
  note: z.string().default(""),
  /**
   * The request falls within this extension's stated domain, needs nothing on
   * its out-of-scope list and breaks none of its invariants (#168). Only one
   * of our own extensions can be home.
   */
  home: z.boolean().default(false),
});

export type Candidate = z.infer<typeof CandidateSchema>;

/** How the app would be run: a recipe answers a phrase, a schedule a timer. */
export type Delivery = "packaged_script" | "scheduled_workflow";

export const MatchSchema = z.object({
  /** An example phrasing from the spec. */
  phrase: z.string().min(1),
  /** The recipe `match` picked for it, or null when none did. */
  recipe: z.string().nullable(),
  /** The extension that recipe calls, when one was picked. */
  extension: z.string().nullable().default(null),
});

export type Match = z.infer<typeof MatchSchema>;

export const VERDICTS = [
  "done",
  "recipe-in-our-extension",
  "recipe-in-pack",
  "workflow-in-our-extension",
  "workflow-app",
  "extend-our-extension",
  "build-functionality",
] as const;

export type Verdict = (typeof VERDICTS)[number];

/**
 * `ours` for an extension in one of our collectives (a recipe then goes in its
 * own repo), else `external`.
 */
export function ownerOf(
  extension: string,
  ours: readonly string[],
): "ours" | "external" {
  const scope = extension.slice(0, extension.indexOf("/"));
  return ours.includes(scope) ? "ours" : "external";
}

/** The checks a candidate failed. A schedule doesn't need read-only. */
export function failedChecks(
  candidate: Candidate,
  delivery: Delivery,
): string[] {
  return FIT_CHECKS.filter((c) =>
    !(c === "readOnly" && delivery === "scheduled_workflow") &&
    !candidate.checks[c]
  );
}

/**
 * What a verdict uses: an existing method, or, for `extend-our-extension`,
 * the extension to add to. Its method is then null, since it doesn't exist
 * yet, and its type is the one a candidate of it named, or null when none of
 * its methods was looked at.
 */
export interface Chosen {
  extension: string;
  type: string | null;
  method: string | null;
}

export interface Assessment {
  verdict: Verdict;
  /** What the verdict uses, when it uses something. */
  chosen: Chosen | null;
  candidates: Array<
    Candidate & { owner: "ours" | "external"; fits: boolean; failed: string[] }
  >;
  /** What `match` picked for each example phrasing. */
  matches: Match[];
  /** Why this verdict, in one sentence. */
  reason: string;
}

/**
 * The verdict: done when one existing recipe answers every example phrasing;
 * otherwise an exact fit in our own extension first, then an external one.
 * With none, extend one of ours: the home candidate with the fewest failed
 * checks, then the first given (#168), or the extension `extend` names, which
 * must be one of ours and, when any of ours is home, one of those. With
 * neither, build it. `ours` lists our collectives: none unless given.
 */
export function assess(
  candidates: Candidate[],
  delivery: Delivery,
  matches: Match[] = [],
  ours: readonly string[] = [],
  extend?: string,
): Assessment {
  if (extend !== undefined && ownerOf(extend, ours) !== "ours") {
    throw new Error(
      `extend names ${extend}, which is not in one of our collectives (${
        ours.join(", ")
      }): only our own extension can be extended. Leave extend blank to ` +
        "build something new.",
    );
  }
  const rows = candidates.map((c) => {
    const failed = failedChecks(c, delivery);
    return {
      ...c,
      owner: ownerOf(c.extension, ours),
      fits: !failed.length,
      failed,
    };
  });
  const recipes = [...new Set(matches.map((m) => m.recipe))];
  if (
    delivery === "packaged_script" && recipes.length === 1 &&
    recipes[0] !== null
  ) {
    const extension = matches[0].extension;
    return {
      verdict: "done",
      chosen: null,
      candidates: rows,
      matches,
      reason: `The recipe ${recipes[0]}${
        extension ? ` (${extension})` : ""
      } already answers every example phrasing, so build nothing.`,
    };
  }
  const fit = rows.find((r) => r.fits && r.owner === "ours") ??
    rows.find((r) => r.fits);
  const homes = fit ? [] : rows.filter((r) => r.home && r.owner === "ours");
  if (
    extend !== undefined && homes.length &&
    !homes.some((r) => r.extension === extend)
  ) {
    throw new Error(
      `extend names ${extend}, but the candidates say the request's home is ${
        [...new Set(homes.map((r) => r.extension))].join(", ")
      }: name one of those, or leave extend blank to take the closest.`,
    );
  }
  // The closest home method: fewest failed checks, then the order given.
  const closest = homes.filter((r) =>
    extend === undefined || r.extension === extend
  ).reduce<(typeof rows)[number] | undefined>(
    (best, r) => !best || r.failed.length < best.failed.length ? r : best,
    undefined,
  );
  if (closest) {
    return {
      verdict: "extend-our-extension",
      chosen: {
        extension: closest.extension,
        type: closest.type,
        method: closest.method,
      },
      candidates: rows,
      matches,
      reason:
        `No candidate fits exactly, and ${closest.extension} is the request's home: change its closest method, ${closest.method}, which fails ${
          closest.failed.join(", ")
        }, in its own repo.`,
    };
  }
  if (!fit && extend !== undefined) {
    return {
      verdict: "extend-our-extension",
      chosen: {
        extension: extend,
        type: rows.find((r) => r.extension === extend)?.type ?? null,
        method: null,
      },
      candidates: rows,
      matches,
      reason: `${
        rows.length
          ? `None of the ${rows.length} candidates fits exactly`
          : "No existing method was found"
      }, so add what the request asks to ${extend}, in its own repo.`,
    };
  }
  if (!fit) {
    return {
      verdict: "build-functionality",
      chosen: null,
      candidates: rows,
      matches,
      reason: rows.length
        ? `None of the ${rows.length} candidates fits exactly, so build it.`
        : "No existing extension was found, so build it.",
    };
  }
  const scheduled = delivery === "scheduled_workflow";
  const verdict: Verdict = fit.owner === "ours"
    ? scheduled ? "workflow-in-our-extension" : "recipe-in-our-extension"
    : scheduled
    ? "workflow-app"
    : "recipe-in-pack";
  const what = scheduled ? "a scheduled workflow" : "a recipe";
  const where = fit.owner === "ours"
    ? `in ${fit.extension}'s own repo`
    : scheduled
    ? "in a new app repo that holds only the workflow"
    : "in the external recipes pack";
  return {
    verdict,
    chosen: { extension: fit.extension, type: fit.type, method: fit.method },
    candidates: rows,
    matches,
    reason:
      `${fit.extension} ${fit.method} fits exactly, so write ${what} ${where}.`,
  };
}
