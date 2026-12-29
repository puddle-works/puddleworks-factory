/**
 * @puddleworks/puddleworks-factory/web — a read-only page showing what the
 * Factory has done.
 *
 * `serve` shows every app of one `@puddleworks/puddleworks-factory/draft`
 * behavior on 127.0.0.1: the apps grouped by the stage they are at, and each app's prefill, draft,
 * visibility, readiness and build result. The pages are rendered on the
 * server, with no JSON API (extensions/lib/viewer_server.ts). It only reads;
 * every change goes through the draft behavior's methods and the Factory's
 * workflows. The page reloads as the data changes.
 *
 * @module
 */
import { z } from "npm:zod@4";
import { serveViewer, type ViewerContext } from "../lib/viewer_serve.ts";

/** The behavior's settings: which draft behavior to show. */
export const GlobalArgsSchema = z.object({
  draft: z.string().min(1).default("puddleworks-factory").describe(
    "The name of the @puddleworks/puddleworks-factory/draft behavior to show.",
  ),
});
/** The settings, as the serve method sees them. */
export type GlobalArgs = z.infer<typeof GlobalArgsSchema>;

/** The behavior type: serves the read-only Factory page. */
export const model = {
  type: "@puddleworks/puddleworks-factory/web",
  version: "2026.12.29.1",
  upgrades: [
    {
      toVersion: "2026.11.06.1",
      description:
        "The page places an app by its newest records, so drafting again puts it " +
        "back at Drafted until the later steps run again. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.10.1",
      description:
        "The page groups apps by the stages of the Factory's plan, is rendered " +
        "on the server with Preact, and reads build results as v2 or v1. Its " +
        "routes and security policy are unchanged. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.11.1",
      description:
        "The page is unchanged; this release changes only the draft behavior's " +
        "readiness. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.12.1",
      description:
        "The page says an app with a failed required check can't be published, " +
        "public or private, and shows a finding in a commit without a line " +
        "number. Its routes and security policy are unchanged. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.13.1",
      description:
        "No change to the page; the version moves with the package. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.11.23.1",
      description:
        "No change to the page; the version moves with the package. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.03.1",
      description:
        "No change to the page; the version moves with the package. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.03.2",
      description:
        "An acceptance criterion whose manual check runs after publishing " +
        "shows as After publishing instead of Failed. No data migration " +
        "required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.04.1",
      description:
        "No change to the page; the version moves with the package. No data " +
        "migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.04.2",
      description:
        "An app being changed for a later request shows that request's " +
        "visibility, readiness and build result, and which request it is " +
        "being changed for. A later request's records never show as an app " +
        "of their own. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.09.1",
      description:
        "Version bump with the draft behavior's ourCollectives setting. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.22.1",
      description:
        "Shows the visibility decided, and why an extension stays private. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.1",
      description:
        "Version bump with the draft behavior's required typeScope. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.2",
      description:
        "Version bump with the draft behavior's upgrade that drops the " +
        "builder's collectives. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.3",
      description:
        "Version bump with the draft behavior's 2026.12.24.3 fixes. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.4",
      description:
        "Version bump with the draft behavior's 2026.12.24.4 fixes. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.5",
      description:
        "Version bump with the draft behavior's 2026.12.24.5 changes. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.6",
      description:
        "Version bump with the draft behavior's 2026.12.24.6 changes. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.7",
      description:
        "Version bump with the draft behavior's 2026.12.24.7 changes. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.24.8",
      description:
        "Version bump with the draft behavior's 2026.12.24.8 changes. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.25.1",
      description:
        "Version bump with the draft behavior's 2026.12.25.1 changes. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.25.2",
      description:
        "No change to the page; the version moves with the package. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.1",
      description:
        "No change to the page; the version moves with the package. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.2",
      description:
        "No change to the page; the version moves with the package. " +
        "No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.3",
      description:
        "2026.12.26.2 was never published: its changes (#241 and #242) ship " +
        "first in 2026.12.26.3, with this release's. No change to the page; " +
        "the version moves with the package. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.26.4",
      description:
        "No change to the page; the version moves with the package, which adds the gate behavior. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
    {
      toVersion: "2026.12.29.1",
      description:
        "No change to the page; the version moves with the package. No data migration required.",
      upgradeAttributes: (old: Record<string, unknown>) => old,
    },
  ],
  globalArguments: GlobalArgsSchema,
  methods: {
    serve: {
      description:
        "Serve the Factory page on 127.0.0.1 until Ctrl-C: every app by stage, read-only, reloaded as it changes",
      // Not a read method: it runs for the session, holding this instance's
      // lock, so it is its own type and never blocks the draft behavior.
      arguments: z.object({
        port: z.coerce.number().int().min(0).max(65535).default(0).describe(
          "The port on 127.0.0.1; 0, the default, picks a free one",
        ),
      }),
      execute: (
        args: { port: number },
        context: ViewerContext & { globalArgs: GlobalArgs },
      ) =>
        serveViewer(context, {
          port: args.port,
          draft: context.globalArgs.draft,
        }),
    },
  },
};
