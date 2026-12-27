import { appendFileSync } from "node:fs";
import semanticRelease, {
  getLogger,
  type NextRelease,
  type Result,
  resolveConfig,
  resolveEnvCi,
  type VerifyConditionsContext,
} from "@semantic-release/core";

type ReleaseRule = ({ breaking: true } | { type: string }) & {
  release: "major" | "minor" | "patch";
};

const releaseRules: ReleaseRule[] = [
  { breaking: true, release: "major" },
  { type: "feat", release: "minor" },
  { type: "fix", release: "patch" },
  { type: "perf", release: "patch" },
  { type: "revert", release: "patch" },
];

const cwd: string = process.cwd();
const { stdout, stderr }: NodeJS.Process = process;
const env: Record<string, string> = Object.fromEntries(
  Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
);
const envCi: ReturnType<typeof resolveEnvCi> = resolveEnvCi({ cwd, env });
if (envCi.isPr === true) {
  console.log("::warning::semantic-release skipped a pull request build.");
  process.exit(0);
}

const { options }: Awaited<ReturnType<typeof resolveConfig>> = await resolveConfig(
  { cwd, env },
  {
    branches: ["main"],
    dryRun: !envCi.isCi,
  },
);
const context: Omit<VerifyConditionsContext, "branch" | "branches"> = {
  cwd,
  env,
  stdout,
  stderr,
  envCi,
  logger: getLogger({ stdout, stderr }),
  options,
};
const release: Result = await semanticRelease({
  // Core fills in branch and branches during the run, but its input type requires them.
  context: context as VerifyConditionsContext,
  plugins: [
    ["@semantic-release/commit-analyzer", { preset: "conventionalcommits", releaseRules }],
    ["@semantic-release/release-notes-generator", { preset: "conventionalcommits" }],
    // Release notes only: no issue or pull request comments, labels or failure issues.
    [
      "@semantic-release/github",
      { successComment: false, failComment: false, releasedLabels: false },
    ],
  ],
});

const nextRelease: NextRelease | undefined = release ? release.nextRelease : undefined;
if (!nextRelease) {
  // semantic-release also returns false when main moved on during the run or outside main.
  console.log("::warning::semantic-release did not publish a release; see its log above for why.");
  process.exit(0);
}

const { version, gitTag }: NextRelease = nextRelease;
console.log(`Released ${gitTag}.`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\ntag=${gitTag}\n`);
}
