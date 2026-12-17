/**
 * Whether a built app looks fit to share publicly, or should stay private.
 *
 * The same files give the same answer every time. Required checks (licence,
 * repository, quality, no secrets, no email addresses, no details that look
 * internal) must pass before the app can be public, and readiness asks the
 * same of a private app, since a private repo can be made public later (#145).
 * Signals (secrets in test code, spec wording about who it is for) recommend
 * private but leave the choice to the builder. The repo's own visibility is
 * reported against the manifest's, and decides nothing.
 *
 * @module
 */
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import { exampleDomain, linkProblem, safeText, secretSpans } from "./redact.ts";

/** Registry and repo visibility. */
export type Visibility = "public" | "private";

/** What a finding is. */
export type FindingKind =
  | "secret"
  | "home-path"
  | "internal-host"
  | "private-ip"
  | "email"
  | "audience";

/**
 * One thing that looks internal, and only that: never its line. A secret's
 * text is never repeated, and an email is kept as its domain.
 */
export interface Finding {
  file: string;
  line: number;
  kind: FindingKind;
  text: string;
}

/** `required` must pass to go public; `signal` recommends private; `info` decides nothing. */
export type CheckRole = "required" | "signal" | "info";

/** One check and what it found, in plain words. */
export interface Check {
  id: string;
  role: CheckRole;
  ok: boolean;
  detail: string;
}

/** The answer, with every check that led to it. */
export interface Assessment {
  recommendation: Visibility;
  /** Every required check passed. */
  canBePublic: boolean;
  /** The manifest's `visibility:`, or null when there is no readable manifest. */
  manifestVisibility: Visibility | null;
  checks: Check[];
  findings: Finding[];
}

/** What the assessment reads: the repo's text files, and two facts from outside it. */
export interface RepoFacts {
  /** Text files, with paths relative to the repo root. */
  files: Array<{ path: string; text: string }>;
  /** `swamp extension quality --json` percentage. */
  quality: number;
  /**
   * The percentage once the registry awards the provisional points it gives
   * only at push (`.ifProvisionalEarned.percentage`); 0 or absent when none.
   */
  provisionalQuality?: number;
  /** The repo's visibility, or unknown when the host was not checked. */
  repoVisibility: Visibility | "unknown";
  /** What the scan skipped and why, e.g. `data/big.json (over 512 KB)`. */
  notRead?: string[];
  /**
   * The commits this build adds, whose addresses go public with the repo, or
   * why git could not list them. Absent when there is no git history to read.
   */
  commits?: CommitPeople[] | { error: string };
}

/** Who a commit names: its author, its committer and its trailers, like `Co-authored-by: Amp <amp@ampcode.com>`. */
export interface CommitPeople {
  /** The commit, abbreviated. */
  sha: string;
  author: string;
  committer: string;
  /** Each trailer line, as `Key: value`. */
  trailers: string[];
}

/** What looks internal. Secrets are found by `secretSpans`. */
const PATTERNS: Array<
  { kind: Exclude<FindingKind, "secret" | "audience">; re: RegExp }
> = [
  {
    kind: "internal-host",
    re:
      /\b(?:[a-z0-9-]+\.)+(?:internal|local|lan|corp|intranet|home\.arpa)(?![\w-]|\.\w)/gi,
  },
  {
    kind: "private-ip",
    re:
      /\b(?:10\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3})\.\d{1,3}\b/g,
  },
  {
    kind: "home-path",
    re: /(?:\/Users|\/home)\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\Users\\[^\\\s]+\\/g,
  },
  { kind: "email", re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
];

/**
 * The addresses coding tools sign their commits with, which name no person.
 * Listed whole, so a person's address at the same domain is still refused.
 */
const TOOL_ADDRESSES = new Set([
  "amp@ampcode.com",
  "claude-code@anthropic.com",
]);

/** Addresses that name nobody: documentation domains, no-reply senders and coding tools. */
function harmlessEmail(address: string): boolean {
  const [local, domain] = address.toLowerCase().split("@");
  return /^no-?reply\b/.test(local) || exampleDomain(domain) ||
    domain === "users.noreply.github.com" ||
    TOOL_ADDRESSES.has(address.toLowerCase());
}

const EMAIL = PATTERNS.find((p) => p.kind === "email")!.re;

/**
 * The text with every address that names someone replaced, for text that
 * leaves the machine, like the readiness summary a PR body quotes.
 */
export const hideEmails = (text: string) =>
  text.replace(EMAIL, (m) => harmlessEmail(m) ? m : "(email hidden)");

/**
 * Every address a commit names that is not harmless. The file is the commit
 * and where in it, like `commit abc1234 (author)`; there is no line.
 */
function commitFindings(commit: CommitPeople): Finding[] {
  const where: Array<[string, string]> = [
    ["author", commit.author],
    ["committer", commit.committer],
    ...commit.trailers.map((t): [string, string] => [
      t.slice(0, Math.max(t.indexOf(":"), 0)).trim() || "trailer",
      t,
    ]),
  ];
  return where.flatMap(([part, text]) =>
    [...text.matchAll(EMAIL)]
      .filter((m) => !harmlessEmail(m[0]))
      .map((m) => ({
        file: `commit ${commit.sha} (${part})`,
        line: 0,
        kind: "email" as const,
        text: shown("email", m[0]),
      }))
  );
}

/**
 * The `git@host` of an SSH remote, like `git@github.com:org/repo.git` or
 * `ssh://git@gitlab.com/org/repo.git`: a login, not anyone's address. The host
 * is still checked as a host.
 */
const sshRemote = (address: string, next: string | undefined) =>
  address.toLowerCase().startsWith("git@") && (next === ":" || next === "/");

const clip = (s: string) => {
  const t = s.trim();
  return t.length > 120 ? `${t.slice(0, 117)}...` : t;
};

/** A match as a finding keeps it: an email as its domain. */
const shown = (kind: FindingKind, match: string) =>
  clip(kind === "email" ? `…@${match.slice(match.indexOf("@") + 1)}` : match);

/**
 * A finding's text as it may be shown, also for records written before
 * 2026.10.30.1, which kept the whole line: only what its kind matches in it.
 */
export function findingText(kind: string, text: string): string {
  if (kind === "audience") return AUDIENCE.exec(text)?.[0] ?? "(hidden)";
  const pattern = PATTERNS.find((p) => p.kind === kind);
  if (!pattern) return "(hidden)";
  const spans = secretSpans(text);
  for (const m of text.matchAll(pattern.re)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    if (!spans.some(([s, e]) => at < e && end > s)) {
      return shown(pattern.kind, m[0]);
    }
  }
  return "(hidden)";
}

/** Source code, where a value without quotes is an expression, not a secret. */
const SOURCE_CODE =
  /\.(?:[cm]?[jt]sx?|py|go|rs|java|kts?|rb|php|cs|swift|scala|dart)$/i;

/** Every line of one file that looks internal or holds a secret. */
export function scanFile(path: string, text: string): Finding[] {
  const found: Array<Finding & { at: number }> = [];
  const code = SOURCE_CODE.test(path);
  text.split("\n").forEach((line, i) => {
    const secrets = secretSpans(line, { code });
    for (const [at] of secrets) {
      found.push({
        file: path,
        line: i + 1,
        kind: "secret",
        text: "(hidden)",
        at,
      });
    }
    for (const { kind, re } of PATTERNS) {
      for (const m of line.matchAll(re)) {
        const at = m.index ?? 0;
        const end = at + m[0].length;
        // Part of a secret, like the password@host of a URL: the secret covers it.
        if (secrets.some(([s, e]) => at < e && end > s)) continue;
        if (
          kind === "email" &&
          (harmlessEmail(m[0]) || sshRemote(m[0], line[end]))
        ) continue;
        // Only what matched, never the line, which may hold a secret no pattern knows.
        found.push({
          file: path,
          line: i + 1,
          kind,
          text: shown(kind, m[0]),
          at,
        });
      }
    }
  });
  // Lines in order; within a line, left to right.
  found.sort((a, b) => a.line - b.line || a.at - b.at);
  return found.map(({ at: _at, ...f }) => f);
}

/** Wording that says an app is for one team or holds data that is not to be shared. */
const AUDIENCE =
  /\b(internal(ly)?|in-house|confidential|proprietary|private|our (team|company|staff|clients|customers|business)|personal data|customer data|do not share|not (to be|for) shar(ed|ing))\b/i;

function stringsIn(value: unknown, out: string[] = []): string[] {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsIn(v, out));
  else if (value && typeof value === "object") {
    Object.values(value).forEach((v) => stringsIn(v, out));
  }
  return out;
}

/** Specification text in `spec/*.json` that says who the app is for. */
function audienceFindings(path: string, text: string): Finding[] {
  let spec: unknown;
  try {
    spec = (JSON.parse(text) as { specification?: unknown }).specification;
  } catch {
    return [];
  }
  return stringsIn(spec).flatMap((s) => {
    const words = AUDIENCE.exec(s)?.[0];
    if (words === undefined) return [];
    const at = text.indexOf(JSON.stringify(s).slice(1, -1));
    const line = at < 0 ? 0 : text.slice(0, at).split("\n").length;
    // The words that matched, not the sentence around them.
    return [{ file: path, line, kind: "audience" as const, text: words }];
  });
}

/**
 * A test file by its name or folder. Tests are still scanned, because real
 * secrets get pasted into them, but their hits are mostly fixtures. Only code
 * counts: config beside the tests, like `tests/.env`, is more likely real.
 * A shell test script such as `tests/run.sh` counts as config too (#98): it
 * usually runs against real services, so its tokens are more likely real.
 */
const TEST_FILE =
  /(?:^|\/)(?:tests?|__tests__)\/|(?:^|\/)test_[^/]*$|[._]tests?\.[^/.]+$/i;

function summarise(findings: Finding[]): string {
  // A commit's finding has no line.
  const where = [
    ...new Set(findings.map((f) => f.line ? `${f.file}:${f.line}` : f.file)),
  ];
  const kinds = [...new Set(findings.map((f) => f.kind))].join(", ");
  return `${findings.length} found (${kinds}): ${where.slice(0, 5).join(", ")}${
    where.length > 5 ? ", ..." : ""
  }`;
}

/** Recommend public or private for the repo's files, and say why. */
export function assessVisibility(facts: RepoFacts): Assessment {
  const file = (p: string) => facts.files.find((f) => f.path === p);
  let manifest: Record<string, unknown> | null = null;
  try {
    const raw = file("manifest.yaml");
    const parsed = raw ? parseYaml(raw.text) : null;
    if (parsed && typeof parsed === "object") {
      manifest = parsed as Record<string, unknown>;
    }
  } catch {
    manifest = null;
  }
  const field = (k: string) =>
    typeof manifest?.[k] === "string" ? (manifest[k] as string) : "";
  const declared = field("visibility");
  // The registry publishes a manifest with no `visibility:` line as public.
  const manifestVisibility: Visibility | null = manifest
    ? (declared === "private" ? "private" : "public")
    : null;
  const noManifest = "there is no readable manifest.yaml";

  const findings = facts.files.flatMap((f) => [
    ...scanFile(f.path, f.text),
    ...(f.path.startsWith("spec/") && f.path.endsWith(".json")
      ? audienceFindings(f.path, f.text)
      : []),
  ]).map((f) => ({ ...f, file: safeText(f.file) }));
  const allSecrets = findings.filter((f) => f.kind === "secret");
  const inTestCode = (f: Finding) =>
    TEST_FILE.test(f.file) && SOURCE_CODE.test(f.file);
  const secrets = allSecrets.filter((f) => !inTestCode(f));
  const testSecrets = allSecrets.filter(inTestCode);
  const commits = facts.commits ?? [];
  const commitError = "error" in commits ? safeText(commits.error) : null;
  const commitEmails = "error" in commits
    ? []
    : commits.flatMap(commitFindings);
  findings.push(...commitEmails);
  const emails = findings.filter((f) => f.kind === "email");
  const internal = findings.filter((f) =>
    f.kind !== "secret" && f.kind !== "audience" && f.kind !== "email"
  );
  const audience = findings.filter((f) => f.kind === "audience");

  const licence = field("license");
  const atPush = facts.provisionalQuality ?? 0;
  const repository = field("repository");
  const repositoryProblem = repository === ""
    ? null
    : linkProblem(repository) ??
      (/^https:\/\/[^/]+\/./.test(repository) ? null : "names no repo");
  const checks: Check[] = [
    {
      id: "licence",
      role: "required",
      ok: licence !== "" && file("LICENSE") !== undefined,
      detail: !manifest
        ? noManifest
        : licence === ""
        ? "manifest.yaml has no license:"
        : file("LICENSE")
        ? `license: ${licence}, and a LICENSE file`
        : `license: ${licence}, but there is no LICENSE file`,
    },
    {
      id: "repository",
      role: "required",
      ok: repository !== "" && repositoryProblem === null,
      detail: !manifest
        ? noManifest
        : repository === ""
        ? "manifest.yaml has no repository:"
        : repositoryProblem
        ? `repository: ${repository} ${repositoryProblem}: use the plain https URL of the repo, and let git find any credentials`
        : `repository: ${repository}`,
    },
    {
      id: "quality",
      role: "required",
      ok: facts.quality >= 100 || atPush >= 100,
      detail: facts.quality >= 100
        ? "quality 100%"
        : atPush >= 100
        ? `quality ${facts.quality}% here, 100% once the registry awards its provisional points at push`
        : `quality ${facts.quality}%: below 100%` +
          (atPush > facts.quality
            ? `, and ${atPush}% with the registry's provisional points`
            : ""),
    },
    {
      id: "secrets",
      role: "required",
      ok: secrets.length === 0,
      detail:
        (secrets.length === 0
          ? "no secrets found"
          : `remove them, and rotate them: ${summarise(secrets)}`) +
        (facts.notRead?.length
          ? `; not read: ${facts.notRead.join(", ")}`
          : ""),
    },
    {
      id: "emails",
      role: "required",
      ok: emails.length === 0 && commitError === null,
      detail: [
        emails.length === 0
          ? "no email addresses, other than example, no-reply and tool ones, in the files or the new commits"
          : `remove them, or use an example.com, no-reply or tool address: ${
            summarise(emails)
          }`,
        commitEmails.length
          ? "for a commit, set git config user.email to your GitHub no-reply address, then amend or rebase the commits that main does not have yet, and fix any Co-authored-by line"
          : "",
        commitError === null
          ? ""
          : `the new commits could not be read, so their addresses were not checked: ${commitError}`,
      ].filter(Boolean).join("; "),
    },
    {
      id: "internal-details",
      role: "required",
      ok: internal.length === 0,
      detail: internal.length === 0
        ? "no home paths, internal hosts or private IP addresses"
        : `remove them, or use ~, an example.com host or a documentation address like 192.0.2.1: ${
          summarise(internal)
        }`,
    },
    {
      id: "secrets-in-tests",
      role: "signal",
      ok: testSecrets.length === 0,
      detail: testSecrets.length === 0
        ? "nothing in test files looks like a secret"
        : `a person must look: these are usually fixtures, but real secrets get pasted into tests. ${
          summarise(testSecrets)
        }`,
    },
    {
      id: "audience",
      role: "signal",
      ok: audience.length === 0,
      detail: audience.length === 0
        ? "nothing in spec/ says it is for one team only"
        : summarise(audience),
    },
    {
      id: "repo-visibility",
      role: "info",
      ok: facts.repoVisibility !== "unknown" &&
        facts.repoVisibility === manifestVisibility,
      detail: facts.repoVisibility === "unknown"
        ? "repository visibility was not checked; GitHub visibility lookup skipped"
        : `the repo is ${facts.repoVisibility}; the manifest says ${
          manifestVisibility ?? "nothing"
        }${manifest && declared === "" ? " (it has no visibility: line)" : ""}`,
    },
  ];

  // Details copy manifest values and file names as written: hide any secret in them.
  for (const c of checks) c.detail = safeText(c.detail);

  const canBePublic = checks.every((c) => c.role !== "required" || c.ok);
  const signalsClear = checks.every((c) => c.role !== "signal" || c.ok);
  return {
    recommendation: canBePublic && signalsClear ? "public" : "private",
    canBePublic,
    manifestVisibility,
    checks,
    findings,
  };
}
