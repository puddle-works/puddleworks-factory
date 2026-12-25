/**
 * Whether a built app is fit to go public, which is the normal outcome, and
 * what has to be fixed first (ADR 0008).
 *
 * The same files give the same answer every time. Required checks (licence,
 * repository, quality, no secrets, no email addresses, no details that look
 * internal) must pass before the app can be public, and readiness asks the
 * same of a private app, since a private repo can be made public later (#145).
 * A public decision has two more: nothing of the kind in the git history, and
 * none of the names the builder lists. Signals (secrets in test code, spec
 * wording about who it is for) are for a person to look at, and decide
 * nothing. Staying private needs a reason, how long, and what would end it.
 * The repo's own visibility is reported against the manifest's, and decides
 * nothing.
 *
 * @module
 */
import { parse as parseYaml } from "jsr:@std/yaml@1.0.12";
import type { History } from "./history.ts";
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
  | "name"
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

/** `required` must pass to go public; `signal` is for a person to look at; `info` decides nothing. */
export type CheckRole = "required" | "signal" | "info";

/** One check and what it found, in plain words. */
export interface Check {
  id: string;
  role: CheckRole;
  ok: boolean;
  detail: string;
}

/** Why a package stays private: about this extension, not about the process. */
export interface PrivateReason {
  /** The reason, for this extension. */
  reason: string;
  /** How long it stays private. */
  until: string;
  /** What would make it public. */
  publicWhen: string;
}

/** The answer, with every check that led to it. */
export interface Assessment {
  /** Public once every required check passes; until then, not yet. */
  recommendation: Visibility;
  /** Every required check passed. */
  canBePublic: boolean;
  /** The manifest's `visibility:`, or null when there is no readable manifest. */
  manifestVisibility: Visibility | null;
  checks: Check[];
  findings: Finding[];
  /** What is wrong with the decision itself, such as private with no reason. */
  problems: string[];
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
  /** What is decided for the package. Public needs `history` and `names`. */
  decision: Visibility;
  /** Why it is private, or is pushed private first. */
  privateReason?: PrivateReason;
  /** What the repo's history would make public, or why it can't be read. */
  history?: History | { error: string };
  /** People, clients and teams that must not be named, or why there is no list. */
  names?: string[] | { error: string };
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
  { kind: Exclude<FindingKind, "secret" | "audience" | "name">; re: RegExp }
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

/**
 * What a reviewer writes, which may be left uncommitted: `round` lets it be,
 * and it is committed with the review.
 */
export const REVIEW_OUTPUT =
  /^(swamp-extension-review\/|spec\/(requests\/[^/]+\/)?acceptance\.json$)/;

/** The names in a list: one a line, with blank lines and `#` comments left out. */
export function parseNames(
  text: string,
): { names: string[] } | { error: string } {
  const names = [
    ...new Set(
      text.split("\n").map((l) => l.trim()).filter((l) =>
        l && !l.startsWith("#")
      ),
    ),
  ];
  if (!names.length) return { error: "it lists no names" };
  if (names.some((n) => (n.match(/[\p{L}\p{N}]/gu) ?? []).length < 2)) {
    return { error: "a name in it has fewer than two letters" };
  }
  return { names };
}

/**
 * Finds a name as a whole word, never inside another. Several words match in
 * any case, joined by anything a handle or file name joins them with. One
 * word with a capital matches only as written, since many first names are
 * ordinary words in lower case.
 */
function namePattern(name: string): RegExp {
  const words = name.split(/[\s._-]+/).filter(Boolean)
    .map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"));
  const asWritten = words.length === 1 && name !== name.toLowerCase();
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${words.join("[\\s._-]*")}(?![\\p{L}\\p{N}])`,
    asWritten ? "gu" : "giu",
  );
}

/** What the history and names checks found, for a public decision. */
function publicChecks(
  facts: RepoFacts,
  repository: string,
): { checks: Check[]; findings: Finding[]; names: RegExp[] } {
  const found: Finding[] = [];
  const toSee: Finding[] = [];
  const history = facts.history ?? { error: "it was not read" };
  const known = "error" in history ? null : history;
  const current = new Map(facts.files.map((f) => [f.path, f.text]));
  const trailers = new Map(
    known?.people.map((p) => [p.sha, new Set(p.trailers)]),
  );
  const inCommits = known === null ? [] : [
    ...known.files.filter((f) => current.get(f.path) !== f.text)
      .map((f) => ({
        ...f,
        scan: undefined,
        where: `commit ${f.commit}: ${f.path}`,
        fixture: TEST_FILE.test(f.path) && SOURCE_CODE.test(f.path),
      })),
    ...known.messages.map((m) => ({
      commit: m.commit,
      path: "message",
      text: m.text,
      // Trailers are checked as people, below.
      scan: m.text.split("\n").map((l) =>
        trailers.get(m.commit)?.has(l.trim()) ? "" : l
      ).join("\n"),
      // An annotated tag says what it is itself.
      where: `${/^tag /.test(m.commit) ? "" : "commit "}${m.commit} (message)`,
      fixture: false,
    })),
  ];
  // The emails check refuses an address on a new commit, which can still be
  // amended. One on a commit main has can't be, so it is shown.
  const added = new Set(
    Array.isArray(facts.commits) ? facts.commits.map((c) => c.sha) : [],
  );
  for (const c of inCommits) {
    for (const f of scanFile(c.path, c.scan ?? c.text)) {
      const settled = c.path === "message" && f.kind === "email" &&
        !added.has(c.commit);
      (c.fixture || settled ? toSee : found).push({ ...f, file: c.where });
    }
  }
  toSee.push(
    ...(known?.people ?? []).filter((p) => !added.has(p.sha))
      .flatMap(commitFindings),
  );
  const uncommitted = (known?.dirty ?? []).filter((p) =>
    !REVIEW_OUTPUT.test(p)
  );
  const historyProblem = "error" in history
    ? `the history could not be read, so it was not checked: ${history.error}`
    : history.head === null
    ? "nothing is committed yet: commit first, since what goes public is a commit"
    : uncommitted.length
    ? `commit these first, since what goes public is a commit: ${
      uncommitted.slice(0, 5).join(", ")
    }${uncommitted.length > 5 ? ", ..." : ""}`
    : null;

  const given = facts.names ?? { error: "no list of names was given" };
  const listed = "error" in given ? [] : given;
  // The repo's own address says who owns it, so that name is public with it.
  const owner = /^https:\/\/[^/]+\/([^/]+)/.exec(repository)?.[1]
    ?.toLowerCase();
  const wanted = listed.filter((n) => n.toLowerCase() !== owner);
  const names = wanted.map(namePattern);
  const named: Finding[] = [];
  const lookIn = [
    ...facts.files.map((f) => ({ where: f.path, text: f.text, path: f.path })),
    ...inCommits,
  ];
  for (const { where, text, path } of lookIn) {
    for (const re of names) {
      if (path.search(re) >= 0) {
        named.push({ file: where, line: 0, kind: "name", text: "(hidden)" });
      }
      for (const m of text.matchAll(re)) {
        named.push({
          file: where,
          line: text.slice(0, m.index).split("\n").length,
          kind: "name",
          text: "(hidden)",
        });
      }
    }
  }
  const namesProblem = "error" in given
    ? `the names were not checked: ${given.error}`
    : names.length === 0
    ? "the names were not checked: the list holds only the repo's owner"
    : null;
  return {
    names,
    findings: [...found, ...toSee, ...named],
    checks: [
      {
        id: "history",
        role: "required",
        ok: historyProblem === null && found.length === 0,
        detail: [
          historyProblem,
          found.length
            ? `a later commit doesn't remove these, and they go public with the repo: ${
              summarise(found)
            }. Rotate any secret first. Rewrite the commits main does not have; for one main has, ask the owner before the repo is public`
            : historyProblem === null
            ? `nothing found in ${known!.commits} commit${
              known!.commits === 1 ? "" : "s"
            }`
            : null,
          known?.notRead.length
            ? `not read: ${known.notRead.join(", ")}`
            : null,
        ].filter(Boolean).join("; "),
      },
      {
        id: "names",
        role: "required",
        ok: namesProblem === null && named.length === 0,
        detail: namesProblem ??
          (named.length
            ? `someone or something on the list is named; write "the owner", a role or a made-up name instead: ${
              summarise(named)
            }`
            : `none of the ${names.length} name${
              names.length === 1 ? "" : "s"
            } listed is in the files or the history`),
      },
      {
        id: "history-to-see",
        role: "signal",
        ok: toSee.length === 0,
        detail: toSee.length === 0
          ? "nothing else in the history to look at"
          : `a person must look: old test code, and addresses on commits other than this branch's new ones, go public with the repo. ${
            summarise(toSee)
          }`,
      },
    ],
  };
}

/** Whether the decision can stand, whatever the checks say. */
function decisionProblems(
  facts: RepoFacts,
  manifest: Visibility | null,
): string[] {
  const problems: string[] = [];
  if (facts.decision === "private" && manifest === "public") {
    problems.push(
      "The manifest says public, but the decision is private: set visibility: " +
        "private in manifest.yaml and ci.yml, or decide public.",
    );
  }
  if (facts.decision === "private" || manifest === "private") {
    const why = facts.privateReason;
    const missing = (["reason", "until", "publicWhen"] as const)
      .filter((k) => !why?.[k].trim());
    if (missing.length) {
      problems.push(
        `${
          facts.decision === "private"
            ? "The decision is private"
            : "The manifest says private"
        }, without saying ${
          missing.map((k) => ({
            reason: "why for this extension (reason)",
            until: "how long (until)",
            publicWhen: "what would make it public (publicWhen)",
          }[k])).join(", ")
        }. Public is the normal outcome: give all three, or make it public.`,
      );
    }
  }
  return problems;
}

/** Say whether the repo's files and history can go public, and why not. */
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
  const goingPublic = facts.decision === "public"
    ? publicChecks(facts, repository)
    : { checks: [], findings: [], names: [] };
  findings.push(...goingPublic.findings);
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
    ...goingPublic.checks,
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
  // And any name: a path or a host can hold one, and none is ever recorded.
  const shownText = (text: string) =>
    goingPublic.names.reduce(
      (t, re) => t.replace(re, "(name hidden)"),
      safeText(text),
    );
  for (const c of checks) c.detail = shownText(c.detail);

  const canBePublic = checks.every((c) => c.role !== "required" || c.ok);
  return {
    recommendation: canBePublic ? "public" : "private",
    canBePublic,
    manifestVisibility,
    checks,
    findings: findings.map((f) => ({
      ...f,
      file: shownText(f.file),
      text: shownText(f.text),
    })),
    problems: decisionProblems(facts, manifestVisibility),
  };
}
