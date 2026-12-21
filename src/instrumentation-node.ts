import { envProblems } from "./lib/env";

// Refuse to start with a missing or malformed secret (names the setting, never its value).
const problems = envProblems(process.env);
if (problems.length) {
  console.error(`\nLayerix payroll can't start: fix these settings in .env.local (or the host's environment):\n${problems.map((p) => `  - ${p}`).join("\n")}\n`);
  process.exit(1);
}
