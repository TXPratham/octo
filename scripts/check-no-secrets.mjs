import { execSync } from "child_process";
import fs from "fs";
import path from "path";

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/,
  /AQ\.Ab[0-9A-Za-z_-]{20,}/,
  /GEMINI_API_KEY\s*=\s*[^\s#]+/,
  /UPSTASH_REDIS_REST_TOKEN\s*=\s*[^\s#]+/,
];

const repoRoot = path.resolve(process.cwd());

const trackedFiles = execSync("git ls-files", { encoding: "utf8" })
  .split(/\r?\n/)
  .map((f) => f.trim())
  .filter(Boolean);

const stagedFiles = execSync("git diff --cached --name-only", { encoding: "utf8" })
  .split(/\r?\n/)
  .map((f) => f.trim())
  .filter(Boolean);

const filesToCheck = Array.from(new Set([...trackedFiles, ...stagedFiles]));
let violations = 0;

for (const file of filesToCheck) {
  if (/^\.env(?!\.example$)/.test(file)) {
    console.error(`BLOCKED: Forbidden env file in git index: ${file}`);
    violations++;
    continue;
  }
  // Allow test fixture fake keys in unit tests
  if (file.startsWith("tests/")) continue;

  const resolved = path.resolve(repoRoot, file);
  if (!resolved.startsWith(`${repoRoot}${path.sep}`)) {
    console.error(`BLOCKED: Path escapes repository root: ${file}`);
    violations++;
    continue;
  }

  let content;
  try {
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- resolved is validated to reside inside repoRoot
    const stat = fs.statSync(resolved);
    if (!stat.isFile()) continue;
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- resolved is validated to reside inside repoRoot
    content = fs.readFileSync(resolved, "utf8");
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && err.code === "ENOENT") {
      continue;
    }
    throw err;
  }

  for (const pat of SECRET_PATTERNS) {
    if (pat.test(content)) {
      console.error(`BLOCKED: Secret pattern (${pat}) matched in ${file}`);
      violations++;
    }
  }
}

if (violations > 0) {
  process.exit(1);
}
console.log(`Secret check passed across ${filesToCheck.length} files.`);
