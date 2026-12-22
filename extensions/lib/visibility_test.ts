/**
 * Tests for the visibility assessment: whether a built app looks fit to share
 * publicly, or should stay private.
 *
 * Run with:
 *   ~/.swamp/deno/deno test -A extensions/lib/visibility_test.ts
 *
 * @module
 */
import { assertEquals, assertStringIncludes } from "jsr:@std/assert@1.0.19";
import {
  assessVisibility,
  type CommitPeople,
  type FindingKind,
  findingText,
  parseNames,
  type RepoFacts,
  scanFile,
} from "./visibility.ts";
import type { History } from "./history.ts";

const MANIFEST = `manifestVersion: 1
name: "@puddleworks/obsidian-puddle-scanner"
version: "2026.10.26.1"
repository: "https://github.com/puddle-works/obsidian-puddle-scanner"
license: MIT
visibility: private
models:
  - obsidian_puddle_scanner.ts
`;

const OUTCOME = JSON.stringify(
  {
    format: "puddleworks.dev/outcome-spec/v1",
    specification: {
      problemStatement: "Tasks in notes get lost.",
      scope: { in: ["Listing open tasks"], out: ["Editing the vault"] },
      constraints: ["Runs on a laptop"],
      assumptions: [],
    },
    participants: [{ name: "Priya Shah", email: "priya@example.com" }],
  },
  null,
  2,
);

/** A clean app: every required check passes and nothing looks internal. */
function facts(overrides: Partial<RepoFacts> = {}): RepoFacts {
  return {
    files: [
      { path: "manifest.yaml", text: MANIFEST },
      { path: "LICENSE", text: "MIT License\n" },
      { path: "README.md", text: "# obsidian-puddle-scanner\n" },
      {
        path: "extensions/models/obsidian_puddle_scanner.ts",
        text: 'const where = "/tmp/vault";\n',
      },
      { path: "spec/outcome-spec.v1.json", text: OUTCOME },
    ],
    quality: 100,
    repoVisibility: "private",
    decision: "public",
    names: ["Morgan Lee"],
    history: history(),
    ...overrides,
  };
}

/** A history with one clean commit. */
function history(overrides: Partial<History> = {}): History {
  return {
    head: "a".repeat(40),
    dirty: [],
    files: [],
    messages: [],
    people: [],
    commits: 1,
    notRead: [],
    ...overrides,
  };
}

const replace = (path: string, text: string) =>
  facts().files.map((f) => (f.path === path ? { path, text } : f));

const check = (a: ReturnType<typeof assessVisibility>, id: string) =>
  a.checks.find((c) => c.id === id)!;

Deno.test("visibility: a clean app is recommended public", () => {
  const a = assessVisibility(facts());
  assertEquals(a.recommendation, "public");
  assertEquals(a.canBePublic, true);
  assertEquals(a.manifestVisibility, "private");
  assertEquals(a.findings, []);
  assertEquals(
    a.checks.map((c) => [c.id, c.role, c.ok]),
    [
      ["licence", "required", true],
      ["repository", "required", true],
      ["quality", "required", true],
      ["secrets", "required", true],
      ["emails", "required", true],
      ["internal-details", "required", true],
      ["history", "required", true],
      ["names", "required", true],
      ["history-to-see", "signal", true],
      ["secrets-in-tests", "signal", true],
      ["audience", "signal", true],
      ["repo-visibility", "info", true],
    ],
  );
});

// The registry publishes a manifest with no `visibility:` line as public.
Deno.test("visibility: a manifest with no visibility line is public", () => {
  const bare = MANIFEST.replace("visibility: private\n", "");
  const a = assessVisibility(facts({ files: replace("manifest.yaml", bare) }));
  assertEquals(a.manifestVisibility, "public");
  assertEquals(check(a, "repo-visibility").ok, false);
  assertStringIncludes(
    check(a, "repo-visibility").detail,
    "the manifest says public (it has no visibility: line)",
  );
});

Deno.test("visibility: no LICENSE file means it cannot be public", () => {
  const a = assessVisibility(
    facts({ files: facts().files.filter((f) => f.path !== "LICENSE") }),
  );
  assertEquals(a.recommendation, "private");
  assertEquals(a.canBePublic, false);
  assertEquals(check(a, "licence").ok, false);
  assertStringIncludes(check(a, "licence").detail, "LICENSE");
});

Deno.test("visibility: no license or repository in the manifest is refused", () => {
  const bare = MANIFEST.replace(/^repository:.*\n/m, "").replace(
    /^license:.*\n/m,
    "",
  );
  const a = assessVisibility(facts({ files: replace("manifest.yaml", bare) }));
  assertEquals(check(a, "licence").ok, false);
  assertEquals(check(a, "repository").ok, false);
  assertEquals(a.canBePublic, false);
});

Deno.test("visibility: a missing manifest fails every manifest check", () => {
  const a = assessVisibility(
    facts({ files: facts().files.filter((f) => f.path !== "manifest.yaml") }),
  );
  assertEquals(a.manifestVisibility, null);
  assertEquals(check(a, "licence").ok, false);
  assertEquals(check(a, "repository").ok, false);
  assertStringIncludes(check(a, "repository").detail, "manifest.yaml");
});

Deno.test("visibility: quality below 100% cannot be public", () => {
  const a = assessVisibility(facts({ quality: 93 }));
  assertEquals(check(a, "quality").ok, false);
  assertStringIncludes(check(a, "quality").detail, "93%");
  assertEquals(a.canBePublic, false);
});

// `swamp extension quality` scores some points as provisional: only the
// registry awards them, at push (a verified public repository is one).
Deno.test("visibility: quality short only by points the registry gives at push can be public", () => {
  const a = assessVisibility(facts({ quality: 87, provisionalQuality: 100 }));
  assertEquals(check(a, "quality").ok, true);
  assertStringIncludes(check(a, "quality").detail, "87%");
  assertStringIncludes(check(a, "quality").detail, "100% once the registry");
  assertEquals(a.canBePublic, true);
});

Deno.test("visibility: quality below 100% even with the registry's points cannot be public", () => {
  const a = assessVisibility(facts({ quality: 80, provisionalQuality: 93 }));
  assertEquals(check(a, "quality").ok, false);
  assertStringIncludes(check(a, "quality").detail, "80%");
  assertStringIncludes(check(a, "quality").detail, "93%");
  assertEquals(a.canBePublic, false);
});

// Every app is checked as if public (#145): an internal detail blocks it.
Deno.test("visibility: an internal detail blocks public", () => {
  const a = assessVisibility(
    facts({
      files: replace(
        "extensions/models/obsidian_puddle_scanner.ts",
        'const where = "/Users/alice/vault";\n',
      ),
    }),
  );
  assertEquals(a.recommendation, "private");
  assertEquals(a.canBePublic, false);
  assertEquals(check(a, "internal-details").ok, false);
  assertEquals(check(a, "emails").ok, true);
  assertEquals(a.findings, [{
    file: "extensions/models/obsidian_puddle_scanner.ts",
    line: 1,
    kind: "home-path",
    text: "/Users/alice/",
  }]);
});

Deno.test("visibility: a secret blocks public and its text is not repeated", () => {
  const key = ["AKIA", "Q".repeat(16)].join("");
  const a = assessVisibility(
    facts({ files: replace("README.md", `# app\n\nkey ${key}\n`) }),
  );
  assertEquals(check(a, "secrets").ok, false);
  assertEquals(a.canBePublic, false);
  assertEquals(a.findings.length, 1);
  assertEquals(a.findings[0].kind, "secret");
  assertEquals(a.findings[0].line, 3);
  assertEquals(a.findings[0].text.includes(key), false);
});

Deno.test("scan: no finding repeats a secret on its line", () => {
  const token = ["ghp_", "a".repeat(36)].join("");
  const findings = scanFile(
    "README.md",
    `push as alice@acme.io with ${token} from /Users/alice/ to 10.0.0.5\n`,
  );
  assertEquals(
    findings.map((f) => f.kind),
    ["email", "secret", "home-path", "private-ip"],
  );
  for (const f of findings) assertEquals(f.text.includes(token), false);
});

Deno.test("visibility: spec wording with a secret in it is not repeated", () => {
  const token = ["ghp_", "b".repeat(36)].join("");
  const internal = OUTCOME.replace(
    "Runs on a laptop",
    `Confidential: use ${token}`,
  );
  const a = assessVisibility(
    facts({ files: replace("spec/outcome-spec.v1.json", internal) }),
  );
  const audience = a.findings.filter((f) => f.kind === "audience");
  assertEquals(audience.length, 1);
  assertEquals(audience[0].text.includes(token), false);
  assertEquals(JSON.stringify(a).includes(token), false);
});

Deno.test("scan: a finding stores what it found, not the line", () => {
  const findings = scanFile(
    "README.md",
    "push as bob@acme.io from /Users/alice/ to 10.0.0.5 on nas.internal\n",
  );
  assertEquals(
    findings.map((f) => [f.kind, f.text]),
    [
      ["email", "…@acme.io"],
      ["home-path", "/Users/alice/"],
      ["private-ip", "10.0.0.5"],
      ["internal-host", "nas.internal"],
    ],
  );
});

Deno.test("scan: secrets it has no pattern for are not stored either", () => {
  const password = "S3cretPassw0rd";
  const text = [
    `export KEY=${"wJalrXUtnFEMI" + "K7MDENGbPxRfiCY"} # from /Users/alice/`,
    `postgres://admin:${password}@db.internal:5432`,
  ].join("\n");
  const stored = JSON.stringify(scanFile("x.env", text));
  assertEquals(stored.includes("wJalrXUtnFEMI"), false);
  assertEquals(stored.includes(password), false);
});

Deno.test("scan: a password in a URL is a secret, not an email", () => {
  const text = [
    "postgres://admin:S3cretPassw0rd@db.internal:5432",
    "https://deploy:pw@10.1.2.3/",
    "see https://user:pass@example.com/ in the docs",
  ].join("\n");
  assertEquals(
    scanFile("x.md", text).map((f) => [f.line, f.kind, f.text]),
    [
      [1, "secret", "(hidden)"],
      [1, "internal-host", "db.internal"],
      [2, "secret", "(hidden)"],
      [2, "private-ip", "10.1.2.3"],
    ],
  );
});

Deno.test("scan: more key shapes are secrets", () => {
  const text = [
    ["sk-ant-", "api03-", "c".repeat(40)].join(""),
    ["ghp_", "d".repeat(36), "_x"].join(""),
    ["AKIA", "R".repeat(16), "_x"].join(""),
    ["aws_secret_access_key", " = ", "e".repeat(40)].join(""),
  ].join("\n");
  assertEquals(
    scanFile("x.md", text).map((f) => [f.line, f.kind]),
    [[1, "secret"], [2, "secret"], [3, "secret"], [4, "secret"]],
  );
});

Deno.test("visibility: spec wording stores the words that matched, not the sentence", () => {
  const internal = OUTCOME.replace(
    "Runs on a laptop",
    "Only for our team; ask Sam on 07700 900123",
  );
  const a = assessVisibility(
    facts({ files: replace("spec/outcome-spec.v1.json", internal) }),
  );
  const found = a.findings.filter((f) => f.kind === "audience");
  assertEquals(found.map((f) => f.text), ["our team"]);
});

Deno.test("visibility: the secrets check names what it did not read", () => {
  const a = assessVisibility(
    facts({ notRead: [".claude/skills/", "data/big.json (over 512 KB)"] }),
  );
  assertEquals(check(a, "secrets").ok, true);
  assertStringIncludes(
    check(a, "secrets").detail,
    "not read: .claude/skills/, data/big.json (over 512 KB)",
  );
});

Deno.test("visibility: spec wording about who it is for is shown, and still recommends public", () => {
  const internal = OUTCOME.replace(
    "Runs on a laptop",
    "Only for our team; the data is confidential",
  );
  const a = assessVisibility(
    facts({ files: replace("spec/outcome-spec.v1.json", internal) }),
  );
  assertEquals(check(a, "audience").ok, false);
  assertEquals(a.recommendation, "public");
  assertEquals(a.canBePublic, true);
  const found = a.findings.filter((f) => f.kind === "audience");
  assertEquals(found.length, 1);
  assertEquals(found[0].file, "spec/outcome-spec.v1.json");
  assertStringIncludes(found[0].text, "our team");
});

Deno.test("visibility: a real address in the spec blocks public", () => {
  const real = OUTCOME.replace("priya@example.com", "priya@acme-stores.co.uk");
  const a = assessVisibility(
    facts({ files: replace("spec/outcome-spec.v1.json", real) }),
  );
  assertEquals(a.canBePublic, false);
  assertEquals(check(a, "emails").ok, false);
  assertEquals(check(a, "internal-details").ok, true);
  assertEquals(a.findings.map((f) => [f.kind, f.text]), [
    ["email", "…@acme-stores.co.uk"],
  ]);
  assertEquals(check(a, "emails").detail.includes("priya"), false);
});

// Unlike secrets, test code gets no exemption: a fixture can always use
// example.com, ~ or a documentation address (#145).
Deno.test("visibility: a real address or internal detail in test code, or a shell test script, blocks public", () => {
  for (
    const [path, text, id] of [
      [
        "extensions/models/app_test.ts",
        'const to = "sam@acme.io";\n',
        "emails",
      ],
      ["tests/run.sh", "notify ops@acme.io\n", "emails"],
      [
        "extensions/models/app_test.ts",
        'const h = "nas.local";\n',
        "internal-details",
      ],
      [
        "extensions/models/app_test.ts",
        'const ip = "10.1.2.3";\n',
        "internal-details",
      ],
    ]
  ) {
    const a = assessVisibility(
      facts({ files: [...facts().files, { path, text }] }),
    );
    assertEquals(a.canBePublic, false, `${path}: ${text}`);
    assertEquals(check(a, id).ok, false, `${path}: ${text}`);
  }
});

Deno.test("visibility: documentation, no-reply and tool addresses, and documentation IPs, are allowed", () => {
  const text = [
    "mail bob@example.com, ann@shop.example.org, x@host.example, y@a.invalid, z@b.test",
    "from noreply@acme.io, no-reply@acme.io, 123+bob@users.noreply.github.com",
    "Co-authored-by: Amp <amp@ampcode.com>",
    "Co-authored-by: Claude <claude-code@anthropic.com>",
    "servers 192.0.2.1, 198.51.100.7 and 203.0.113.9, in ~/vault",
  ].join("\n");
  const a = assessVisibility(
    facts({ files: [...facts().files, { path: "README.md", text }] }),
  );
  assertEquals(a.findings, []);
  assertEquals(a.canBePublic, true);
});

// The tool allowance is whole addresses, not domains.
Deno.test("visibility: a person's address at a coding tool's domain is refused", () => {
  for (const address of ["mark@ampcode.com", "jo@anthropic.com"]) {
    const a = assessVisibility(
      facts({
        files: [...facts().files, {
          path: "README.md",
          text: `ask ${address}\n`,
        }],
      }),
    );
    assertEquals(check(a, "emails").ok, false, address);
  }
});

const COMMIT = {
  sha: "abc1234",
  author: "Mark <29951681+mesgme@users.noreply.github.com>",
  committer: "GitHub <noreply@github.com>",
  trailers: ["Amp-Thread-ID: https://ampcode.com/threads/T-1"],
};

Deno.test("visibility: a new commit's real author, committer or co-author blocks public, and names where", () => {
  const clean = assessVisibility(facts({ commits: [COMMIT] }));
  assertEquals(check(clean, "emails").ok, true, check(clean, "emails").detail);
  for (
    const [over, where] of [
      [
        { author: "Mark <mark@isp.co.uk>" },
        "commit abc1234 (author)",
      ],
      [{ committer: "Mark <mark@acme.io>" }, "commit abc1234 (committer)"],
      [
        {
          trailers: [
            ...COMMIT.trailers,
            "Co-authored-by: Mark Ellens <mark@acme.io>",
          ],
        },
        "commit abc1234 (Co-authored-by)",
      ],
    ] as Array<[Partial<CommitPeople>, string]>
  ) {
    const a = assessVisibility(facts({ commits: [{ ...COMMIT, ...over }] }));
    assertEquals(a.canBePublic, false, where);
    assertEquals(
      a.findings.map((f) => [f.file, f.kind]),
      [[where, "email"]],
    );
    assertStringIncludes(check(a, "emails").detail, where);
    assertStringIncludes(check(a, "emails").detail, "user.email");
    assertEquals(JSON.stringify(a).includes("mark@"), false);
  }
});

Deno.test("visibility: commits git could not read block public, and say why", () => {
  const a = assessVisibility(
    facts({ commits: { error: "fatal: bad object HEAD" } }),
  );
  assertEquals(a.canBePublic, false);
  assertStringIncludes(check(a, "emails").detail, "could not be read");
  assertStringIncludes(check(a, "emails").detail, "bad object HEAD");
});

Deno.test("visibility: a repo that does not match the manifest is reported, not decided on", () => {
  const a = assessVisibility(facts({ repoVisibility: "public" }));
  assertEquals(check(a, "repo-visibility").ok, false);
  assertStringIncludes(check(a, "repo-visibility").detail, "public");
  assertEquals(a.recommendation, "public");
});

Deno.test("scan: finds each kind of internal detail", () => {
  const ghToken = ["ghp", "_", "a".repeat(36)].join("");
  const text = [
    "see http://build.corp/status",
    "or 10.2.3.4 and 192.168.1.20",
    "files in /home/bob/data and C:\\Users\\bob\\data",
    "mail ops@acme.io or nobody@example.com or noreply@acme.io",
    `token ${ghToken}`,
    "-----BEGIN RSA PRIVATE KEY-----",
    "localhost:8080 and 127.0.0.1 are fine",
  ].join("\n");
  assertEquals(
    scanFile("x.md", text).map((f) => [f.line, f.kind]),
    [
      [1, "internal-host"],
      [2, "private-ip"],
      [2, "private-ip"],
      [3, "home-path"],
      [3, "home-path"],
      [4, "email"],
      [5, "secret"],
      [6, "secret"],
    ],
  );
});

Deno.test("scan: a file name like settings.local.json is not a host", () => {
  const text =
    ".claude/settings.local.json\nconfig.internal.yaml\nnas.local:445\nsee build.corp.";
  assertEquals(
    scanFile(".gitignore", text).map((f) => [f.line, f.kind]),
    [[3, "internal-host"], [4, "internal-host"]],
  );
});

Deno.test("scan: a git SSH remote is not an email", () => {
  const text = [
    "git clone git@github.com:puddle-works/puddleworks-factory.git",
    "url = ssh://git@gitlab.com/acme/app.git",
    "remote git@build.corp:acme/app.git",
    "mail git@acme.io or bob@acme.io: thanks",
  ].join("\n");
  assertEquals(
    scanFile("README.md", text).map((f) => [f.line, f.kind, f.text]),
    [
      [3, "internal-host", "build.corp"],
      [4, "email", "…@acme.io"],
      [4, "email", "…@acme.io"],
    ],
  );
});

Deno.test("scan: an email is stored as its domain only", () => {
  const stored = JSON.stringify(
    scanFile("x.md", "mail bob.smith@acme.io or priya@shop.acme.co.uk\n"),
  );
  assertEquals(stored.includes("bob.smith"), false);
  assertEquals(stored.includes("priya"), false);
  assertEquals(
    scanFile("x.md", "mail bob.smith@acme.io\n").map((f) => f.text),
    ["…@acme.io"],
  );
});

Deno.test("scan: a password with @ in it is hidden up to the last @", () => {
  const findings = scanFile(
    "x.env",
    "postgres://admin:P@ssw0rd@db.acme.io:5432/app\n",
  );
  const stored = JSON.stringify(findings);
  assertEquals(stored.includes("ssw0rd"), false);
  assertEquals(findings.map((f) => f.kind), ["secret"]);
});

Deno.test("scan: a user:password@host with no scheme is a secret", () => {
  const text = [
    "REDIS=default:pw@redis.prod.com:6379",
    "cache admin:hunter2@10.0.0.9",
  ].join("\n");
  const findings = scanFile("x.env", text);
  const stored = JSON.stringify(findings);
  for (const s of ["default:pw", "hunter2", "pw@redis"]) {
    assertEquals(stored.includes(s), false, s);
  }
  assertEquals(
    findings.map((f) => [f.line, f.kind]),
    [[1, "secret"], [2, "secret"], [2, "private-ip"]],
  );
});

Deno.test("scan: package specifiers and mailto links are not passwords", () => {
  const text = [
    'import _ from "npm:lodash-es@4.17.21";',
    'import { z } from "npm:zod@4";',
    'import { parse } from "jsr:@std/yaml@1.0.12";',
    "[mail](mailto:help@example.com)",
  ].join("\n");
  assertEquals(scanFile("x.ts", text), []);
});

Deno.test("visibility: no check detail repeats a secret from the manifest", () => {
  const token = ["ghp_", "f".repeat(36)].join("");
  const manifest = MANIFEST.replace(
    "https://github.com/puddle-works/obsidian-puddle-scanner",
    `https://x-access-token:${token}@github.com/puddle-works/obsidian-puddle-scanner`,
  ).replace("license: MIT", "license: MIT admin:hunter2@db.acme.io");
  const a = assessVisibility(
    facts({
      files: replace("manifest.yaml", manifest),
      notRead: [`data/${token}.bin (binary)`],
    }),
  );
  const shown = JSON.stringify(a.checks);
  assertEquals(shown.includes(token), false);
  assertEquals(shown.includes("hunter2"), false);
  assertEquals(shown.includes("x-access-token"), false);
});

Deno.test("visibility: a repository with a login in it is refused", () => {
  for (
    const login of ["x-access-token:tok", "alice", "alice:pw"]
  ) {
    const manifest = MANIFEST.replace(
      "https://github.com/",
      `https://${login}@github.com/`,
    );
    const a = assessVisibility(
      facts({ files: replace("manifest.yaml", manifest) }),
    );
    const repo = check(a, "repository");
    assertEquals(repo.ok, false, login);
    assertEquals(a.canBePublic, false);
    assertEquals(repo.detail.includes(login), false, repo.detail);
    assertStringIncludes(
      repo.detail,
      "https://github.com/puddle-works/obsidian-puddle-scanner",
    );
  }
});

Deno.test("scan: a password with no user, and a token as the user, are secrets", () => {
  const token = ["abcdef", "TOKEN", "1234567890xyz"].join("");
  const text = [
    "REDIS_URL=redis://:s3cretpass@cache.prod.acme.io:6379",
    `git clone https://${token}@dev.azure.com/org/p/_git/r`,
    "ssh://git@github.com/acme/app and https://alice@github.com/acme/app",
  ].join("\n");
  const findings = scanFile("x.env", text);
  const stored = JSON.stringify(findings);
  assertEquals(stored.includes("s3cretpass"), false);
  assertEquals(stored.includes(token), false);
  assertEquals(
    findings.filter((f) => f.kind === "secret").map((f) => f.line),
    [1, 2],
  );
});

Deno.test("visibility: a repository with a query, or that does not parse, is refused", () => {
  for (
    const repository of [
      "https://github.com/acme/app?access_token=SEKRET_Q1",
      "https://deploy:hunter2@github.com:abc/acme/app",
    ]
  ) {
    const manifest = MANIFEST.replace(
      "https://github.com/puddle-works/obsidian-puddle-scanner",
      repository,
    );
    const a = assessVisibility(
      facts({ files: replace("manifest.yaml", manifest) }),
    );
    const repo = check(a, "repository");
    assertEquals(repo.ok, false, repository);
    for (const s of ["SEKRET_Q1", "hunter2"]) {
      assertEquals(repo.detail.includes(s), false, repo.detail);
    }
  }
});

Deno.test("visibility: a finding as it may be shown, also for records written before", () => {
  const cases: Array<[FindingKind, string, string]> = [
    ["secret", "ghp_whatever", "(hidden)"],
    [
      "email",
      "DB=postgres://app:hunter2@db.corp.internal/x bob@acme.io",
      "…@acme.io",
    ],
    [
      "internal-host",
      "DB=postgres://app:hunter2@db.corp.internal/x",
      "db.corp.internal",
    ],
    ["private-ip", "token=abc host 10.0.0.5", "10.0.0.5"],
    ["home-path", "key=abc in /Users/alice/x", "/Users/alice/"],
    ["audience", "Only for our team, password abc", "our team"],
    ["email", "no address here, password abc", "(hidden)"],
  ];
  for (const [kind, text, shown] of cases) {
    assertEquals(findingText(kind, text), shown, `${kind}: ${text}`);
  }
});

Deno.test("visibility: a type in source code is not a secret, a password in a config file is", () => {
  assertEquals(scanFile("src/keys.ts", "  secretKey: Uint8Array;\n"), []);
  assertEquals(
    scanFile("config/app.ini", "password = Summer2024\n").map((f) => f.kind),
    ["secret"],
  );
  assertEquals(
    scanFile("app/settings.py", "# PASSWORD=Summer2024\n").map((f) => f.kind),
    ["secret"],
  );
});

// The two-sided lists, end to end: whether a file in the repo blocks going
// public. See the lists in redact_test.ts; add each new case to the right one.

const blocksPublic = (path: string, text: string) => {
  const a = assessVisibility(
    facts({ files: [...facts().files, { path, text }] }),
  );
  return !a.canBePublic;
};

const MUST_BLOCK: Array<[string, string]> = [
  [
    "extensions/models/db.ts",
    'export const CONN = "Server=db.acme.io;Database=App;User Id=sa;Password=Summer2024;";\n',
  ],
  ["config/app.ini", "[db]\nhost = db.acme.io\npassword = Summer2024\n"],
  [
    "src/main/resources/application.properties",
    "spring.datasource.url=jdbc:postgresql://db/app\nspring.datasource.password = Welcome2024\n",
  ],
  ["Makefile", "DB_PASSWORD = Summer2024\n"],
  ["config/settings.cfg", "token = AbcDefGhiJkl123\n"],
  [
    "extensions/models/db.ts",
    "// staging login, password: Summer2024\nexport const x = 1;\n",
  ],
  [
    "extensions/models/db.ts",
    "// DB_PASSWORD=Summer2024\nexport const x = 1;\n",
  ],
  ["app/settings.py", "# PASSWORD=Summer2024\nDEBUG = False\n"],
  // Config beside tests is real config, so only test code goes to a person.
  ["tests/.env", "API_TOKEN=AbcDefGhiJkl123\n"],
  ["config.test.json", '{"token": "AbcDefGhiJkl123"}\n'],
  ["test_creds.env", "DB_PASSWORD=Summer2024\n"],
];

const MUST_NOT_BLOCK: Array<[string, string]> = [
  [
    "extensions/models/sign.ts",
    "export function sign(opts: { secretKey: Uint8Array }): string {\n  return String(opts.secretKey);\n}\n",
  ],
  [
    "extensions/models/keys.ts",
    "export interface KeyPair {\n  publicKey: Uint8Array;\n  secretKey: Uint8Array;\n}\n",
  ],
  [
    "extensions/models/a.ts",
    "export function f(access_token: string) {\n  return { token: access_token };\n}\n",
  ],
  [
    "extensions/models/h.ts",
    'export const header_token = "X-Auth-Token";\nexport const CSRF_TOKEN = "XSRF-TOKEN";\n',
  ],
  [
    "app/db.py",
    "conn = psycopg2.connect(host=db_host, user=db_user, password=db_pass, dbname=db_name)\n",
  ],
];

/** Known limits: real secrets missed, because the scan reads one line at a time. */
const KNOWN_MISSED_FILES: Array<[string, string]> = [
  ["app/settings.py", 'CONFIG = """\n[db]\npassword = Summer2024\n"""\n'],
  [
    "extensions/models/cfg.ts",
    "export const ini = `\n[db]\npassword = Summer2024\n`;\n",
  ],
  ["extensions/models/cfg.ts", "/*\npassword: Summer2024\n*/\n"],
  ["app/settings.py", "#PASSWORD=Summer2024\n"],
];

/** Known limits: code that blocks, because only some file types count as source code. */
const KNOWN_BLOCKED_FILES: Array<[string, string]> = [
  [
    "src/App.vue",
    '<script setup lang="ts">\nconst props = defineProps<{ secretKey: Uint8Array }>();\n</script>\n',
  ],
  [
    "src/Key.svelte",
    '<script lang="ts">\n  export let opts: { secretKey: Uint8Array };\n</script>\n',
  ],
  ["src/key.h", "  secret_key: Ed25519Key2;\n"],
  [
    "docs/keys.md",
    "```ts\nexport function sign(opts: { secretKey: Uint8Array }) {}\n```\n",
  ],
];

Deno.test("detection list: must block going public", () => {
  for (const [path, text] of MUST_BLOCK) {
    assertEquals(blocksPublic(path, text), true, `${path}: ${text}`);
  }
});

Deno.test("detection list: must not block going public", () => {
  for (const [path, text] of MUST_NOT_BLOCK) {
    assertEquals(blocksPublic(path, text), false, `${path}: ${text}`);
  }
});

Deno.test("detection list: known missed files are still missed, or move them to must-block", () => {
  for (const [path, text] of KNOWN_MISSED_FILES) {
    assertEquals(blocksPublic(path, text), false, `${path}: ${text}`);
  }
});

Deno.test("detection list: known blocked files still block, or move them to must-not-block", () => {
  for (const [path, text] of KNOWN_BLOCKED_FILES) {
    assertEquals(blocksPublic(path, text), true, `${path}: ${text}`);
  }
});

// Real secrets get pasted into tests, so tests are scanned; but most hits there
// are fixtures, so they go to a person instead of failing the required check.
const KEY = ["AKIA", "Q".repeat(16)].join("");

Deno.test("visibility: a secret-looking value in a test file goes to a person, not the required check", () => {
  for (
    const path of [
      "extensions/lib/redact_test.ts",
      "tests/unit/test_api.py",
      "src/app.test.js",
      "src/__tests__/app.ts",
      "pkg/app_test.go",
    ]
  ) {
    const a = assessVisibility(
      facts({
        files: [...facts().files, { path, text: `const k = "${KEY}"\n` }],
      }),
    );
    assertEquals(check(a, "secrets").ok, true, path);
    assertEquals(check(a, "secrets-in-tests").ok, false, path);
    assertEquals(check(a, "secrets-in-tests").role, "signal", path);
    assertStringIncludes(check(a, "secrets-in-tests").detail, path);
    assertEquals(
      check(a, "secrets-in-tests").detail.includes(KEY),
      false,
      path,
    );
    assertEquals(a.canBePublic, true, path);
    assertEquals(a.recommendation, "public", path);
    // Still scanned and reported, not skipped.
    assertEquals(
      a.findings.some((f) => f.file === path && f.kind === "secret"),
      true,
    );
  }
});

Deno.test("visibility: a secret in a file that only looks like a test still blocks public", () => {
  for (
    const path of [
      "src/latest.ts",
      "src/contest.ts",
      "README.md",
      "config/testing.env",
      "src/attestation.py",
      "tests/.env",
      "config.test.json",
      "test_creds.env",
    ]
  ) {
    const a = assessVisibility(
      facts({ files: [...facts().files, { path, text: `key ${KEY}\n` }] }),
    );
    assertEquals(check(a, "secrets").ok, false, path);
    assertEquals(check(a, "secrets-in-tests").ok, true, path);
    assertEquals(a.canBePublic, false, path);
  }
});

// Decided in #98: a shell test script is config, not test code. It usually
// runs against real services, so a token in it is more likely real.
Deno.test("visibility: a secret in a shell test script blocks public", () => {
  for (const path of ["tests/run.sh", "run_test.sh", "test/e2e.bash"]) {
    const a = assessVisibility(
      facts({ files: [...facts().files, { path, text: `TOKEN="${KEY}"\n` }] }),
    );
    assertEquals(check(a, "secrets").ok, false, path);
    assertEquals(check(a, "secrets-in-tests").ok, true, path);
    assertEquals(a.canBePublic, false, path);
  }
});

// ---------------------------------------------------------------------------
// Going public (ADR 0008)
// ---------------------------------------------------------------------------

Deno.test("public: a history or names check that did not run blocks it", () => {
  for (
    const [id, without] of [
      ["history", { history: undefined }],
      ["history", { history: { error: "git ls-remote failed: no route" } }],
      ["names", { names: undefined }],
      ["names", { names: { error: "it does not exist" } }],
      ["names", { names: [] }],
    ] as Array<[string, Partial<RepoFacts>]>
  ) {
    const a = assessVisibility(facts(without));
    assertEquals(a.canBePublic, false, JSON.stringify(without));
    assertEquals(check(a, id).ok, false);
    assertEquals(check(a, id).role, "required");
  }
});

// The two checks follow the decision, not what the repo or manifest says now
// (plan check round 1, finding 2).
Deno.test("public: history and names are checked whatever the repo and manifest say", () => {
  const bad = history({
    files: [{ commit: "abc1234", path: "old.md", text: "/Users/alice/x\n" }],
  });
  for (const repoVisibility of ["public", "private"] as const) {
    for (const manifest of ["public", "private"]) {
      const files = replace(
        "manifest.yaml",
        MANIFEST.replace("visibility: private", `visibility: ${manifest}`),
      );
      const a = assessVisibility(
        facts({ repoVisibility, files, history: bad }),
      );
      assertEquals(a.canBePublic, false, `${repoVisibility} ${manifest}`);
      assertEquals(check(a, "history").ok, false);
    }
  }
});

Deno.test("public: what an old commit holds blocks, and is named by its commit", () => {
  for (
    const [text, kind] of [
      [`token: ${KEY}\n`, "secret"],
      ["see /Users/alice/notes/\n", "home-path"],
      ["ask sam@acme.io\n", "email"],
      ["http://build.corp/\n", "internal-host"],
    ]
  ) {
    const a = assessVisibility(facts({
      history: history({
        files: [{ commit: "abc1234", path: "old.md", text }],
      }),
    }));
    assertEquals(check(a, "history").ok, false, kind);
    assertStringIncludes(check(a, "history").detail, "commit abc1234: old.md");
    assertEquals(a.findings.map((f) => f.kind), [kind]);
    assertEquals(JSON.stringify(a).includes(KEY), false);
    assertEquals(JSON.stringify(a).includes("sam@"), false);
  }
  const said = assessVisibility(facts({
    history: history({
      messages: [{
        commit: "abc1234",
        text: "Fix it\n\nran in /home/alice/x/",
      }],
    }),
  }));
  assertEquals(check(said, "history").ok, false);
  assertEquals(said.findings[0].file, "commit abc1234 (message)");
});

Deno.test("public: a fixture in old test code, and an address on main, are shown and don't block", () => {
  const a = assessVisibility(facts({
    commits: [{
      sha: "bbb2222",
      author: "New <1+new@users.noreply.github.com>",
      committer: "New <1+new@users.noreply.github.com>",
      trailers: [],
    }],
    history: history({
      files: [{
        commit: "abc1234",
        path: "tests/keys_test.ts",
        text: `const t = "${KEY}"; // sam@acme.io in /Users/alice/x/\n`,
      }],
      people: [
        {
          sha: "aaa1111",
          author: "Owner <owner@acme.io>",
          committer: "GitHub <noreply@github.com>",
          trailers: [],
        },
      ],
    }),
  }));
  assertEquals(a.canBePublic, true, JSON.stringify(a.checks));
  assertEquals(a.recommendation, "public");
  const shown = check(a, "history-to-see");
  assertEquals(shown.role, "signal");
  assertEquals(shown.ok, false);
  assertStringIncludes(shown.detail, "commit abc1234: tests/keys_test.ts");
  assertStringIncludes(shown.detail, "commit aaa1111 (author)");
  assertEquals(JSON.stringify(a).includes("owner@"), false);
});

// A new commit's address is the emails check's to refuse, once.
Deno.test("public: a new commit's address is not reported twice", () => {
  const person = {
    sha: "bbb2222",
    author: "Sam <sam@acme.io>",
    committer: "Sam <sam@acme.io>",
    trailers: [],
  };
  const a = assessVisibility(
    facts({ commits: [person], history: history({ people: [person] }) }),
  );
  assertEquals(check(a, "emails").ok, false);
  assertEquals(check(a, "history-to-see").ok, true);
  assertEquals(a.findings.length, 2);
});

Deno.test("public: the file as it is now is not reported again from history", () => {
  const text = "in /Users/alice/x/\n";
  const a = assessVisibility(facts({
    files: replace("README.md", text),
    history: history({
      files: [{ commit: "abc1234", path: "README.md", text }],
    }),
  }));
  assertEquals(a.findings.length, 1);
  assertEquals(check(a, "history").ok, true);
});

Deno.test("public: uncommitted files block, but not what a reviewer writes", () => {
  const dirty = (files: string[]) =>
    check(
      assessVisibility(facts({ history: history({ dirty: files }) })),
      "history",
    );
  assertEquals(dirty(["src/late.ts"]).ok, false);
  assertStringIncludes(dirty(["src/late.ts"]).detail, "src/late.ts");
  assertEquals(
    dirty([
      "swamp-extension-review/_x.json",
      "spec/acceptance.json",
      "spec/requests/r-1/acceptance.json",
    ]).ok,
    true,
  );
  assertEquals(
    check(
      assessVisibility(facts({ history: history({ head: null, commits: 0 }) })),
      "history",
    ).ok,
    false,
  );
});

Deno.test("names: found in files, old files, messages and file names, and never recorded", () => {
  const places: Array<Partial<RepoFacts>> = [
    { files: replace("README.md", "by morgan\nlee for the team\n") },
    { files: replace("README.md", "handle: morganlee\n") },
    { files: [...facts().files, { path: "docs/Morgan-Lee.md", text: "x" }] },
    {
      history: history({
        files: [{ commit: "abc1234", path: "a.md", text: "Morgan Lee" }],
      }),
    },
    {
      history: history({
        messages: [{ commit: "abc1234", text: "As Morgan Lee asked" }],
      }),
    },
  ];
  for (const place of places) {
    const a = assessVisibility(facts(place));
    assertEquals(check(a, "names").ok, false, JSON.stringify(place));
    assertEquals(a.canBePublic, false);
    assertEquals(/morgan|\blee/i.test(JSON.stringify(a)), false);
  }
});

Deno.test("names: a name is hidden in every other finding too", () => {
  const a = assessVisibility(facts({
    names: ["example-user1"],
    files: replace("README.md", "see /Users/example-user1/notes/\n"),
  }));
  assertEquals(JSON.stringify(a).includes("example-user1"), false);
  assertEquals(check(a, "internal-details").ok, false);
});

// Detection is tested both ways: what must be found, and what must not.
Deno.test("names: whole words only, and a capitalised single name as written", () => {
  const hit = (name: string, text: string) =>
    !check(
      assessVisibility(
        facts({ names: [name], files: replace("README.md", text) }),
      ),
      "names",
    ).ok;
  for (
    const [name, text] of [
      ["Bill", "Bill asked"],
      ["Bill", "(Bill)"],
      ["bjones", "BJones"],
      ["Bill Jones", "bill.jones"],
      ["Bill Jones", "BILL JONES"],
      ["José", "for José."],
      ["C++ Guild", "the C++ Guild"],
    ]
  ) assertEquals(hit(name, text), true, `${name} in ${text}`);
  for (
    const [name, text] of [
      ["Bill", "pay the bill"],
      ["Bill", "Billing"],
      ["Bill Jones", "Bill and Jones"],
      ["Ann", "Announce"],
      ["José", "Joséphine"],
    ]
  ) assertEquals(hit(name, text), false, `${name} in ${text}`);
});

Deno.test("names: the repo's owner is in its address, so it is not looked for", () => {
  const a = assessVisibility(facts({
    names: ["puddle-works", "Morgan Lee"],
    files: replace("LICENSE", "Copyright (c) 2026 puddle-works\n"),
  }));
  assertEquals(check(a, "names").ok, true);
  assertEquals(
    check(assessVisibility(facts({ names: ["puddle-works"] })), "names").ok,
    false,
    "nothing was looked for",
  );
});

Deno.test("names: a list is one name a line, without blanks and comments", () => {
  assertEquals(
    parseNames("# people\n\n Morgan Lee \r\nexample-user1\nexample-user1\n"),
    {
      names: ["Morgan Lee", "example-user1"],
    },
  );
  for (const bad of ["", "# only\n", "x\n", "...\n"]) {
    assertEquals("error" in parseNames(bad), true, JSON.stringify(bad));
  }
});

const REASON = {
  reason: "It names a client's systems",
  until: "The client agrees, asked again in March",
  publicWhen: "The client's yes",
};

Deno.test("private: a private manifest or decision needs all three parts of a reason", () => {
  for (const decision of ["public", "private"] as const) {
    assertEquals(
      assessVisibility(facts({ decision, privateReason: REASON })).problems,
      [],
    );
    for (const part of ["reason", "until", "publicWhen"] as const) {
      const { problems } = assessVisibility(
        facts({ decision, privateReason: { ...REASON, [part]: "  " } }),
      );
      assertEquals(problems.length, 1, part);
      assertStringIncludes(problems[0], part);
    }
    assertEquals(assessVisibility(facts({ decision })).problems.length, 1);
  }
});

Deno.test("private: a public manifest can't carry a private decision", () => {
  const files = replace(
    "manifest.yaml",
    MANIFEST.replace("visibility: private", "visibility: public"),
  );
  const { problems } = assessVisibility(
    facts({ files, decision: "private", privateReason: REASON }),
  );
  assertEquals(problems.length, 1);
  assertStringIncludes(problems[0], "manifest says public");
  assertEquals(assessVisibility(facts({ files })).problems, []);
});

Deno.test("private: history and names are not checked, and nothing is public", () => {
  const a = assessVisibility(
    facts({
      decision: "private",
      privateReason: REASON,
      history: undefined,
      names: undefined,
    }),
  );
  assertEquals(a.checks.some((c) => /history|names/.test(c.id)), false);
  assertEquals(a.canBePublic, true);
});

// GitHub writes a Co-authored-by line into a squash commit's message, on main,
// where it can't be amended: the same address as a trailer, so shown once.
Deno.test("public: an address in a message is shown when main has it, and blocks on a new commit", () => {
  const trailer = "Co-authored-by: Sam <sam@acme.io>";
  const person = {
    sha: "abc1234",
    author: "O <o@users.noreply.github.com>",
    committer: "GitHub <noreply@github.com>",
    trailers: [trailer],
  };
  const squash = history({
    messages: [{ commit: "abc1234", text: `Squash\n\n${trailer}` }],
    people: [person],
  });
  const old = assessVisibility(facts({ history: squash }));
  assertEquals(old.canBePublic, true, JSON.stringify(old.checks));
  assertEquals(old.findings.length, 1);
  const body = history({
    messages: [{ commit: "abc1234", text: "Ask sam@acme.io about it" }],
    people: [{ ...person, trailers: [] }],
  });
  assertEquals(assessVisibility(facts({ history: body })).canBePublic, true);
  assertEquals(
    assessVisibility(
      facts({ history: body, commits: [{ ...person, trailers: [] }] }),
    ).canBePublic,
    false,
  );
});
