import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const run = promisify(execFile);
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const config = path.join(backendRoot, ".dependency-cruiser.cjs");

function depcruiseBin(): string {
  // The package's "exports" map hides package.json from require.resolve, so read it from node_modules directly.
  const pkgDir = path.join(backendRoot, "node_modules", "dependency-cruiser");
  const pkg = JSON.parse(readFileSync(path.join(pkgDir, "package.json"), "utf8")) as { bin: Record<string, string> };
  const rel = pkg.bin["depcruise"] ?? pkg.bin["dependency-cruiser"];
  if (!rel) throw new Error("cannot locate the dependency-cruiser binary");
  return path.resolve(pkgDir, rel);
}

interface CruiseResult {
  /** Number of modules cruised: proves the run looked at real files (a vacuous run would report 0). */
  modules: number;
  /** Names of the rules that were violated at error severity. */
  violations: string[];
}

async function cruise(cwd: string): Promise<CruiseResult> {
  // JSON output always exits 0, so the verdict comes from the report itself, not the exit code.
  const { stdout } = await run(process.execPath, [depcruiseBin(), "src", "--config", config, "--output-type", "json"], { cwd, maxBuffer: 20 * 1024 * 1024 });
  const report = JSON.parse(stdout) as {
    summary: { totalCruised: number; violations: { rule: { name: string; severity: string } }[] };
  };
  const violations = report.summary.violations.filter((v) => v.rule.severity === "error").map((v) => v.rule.name);
  return { modules: report.summary.totalCruised, violations: [...new Set(violations)].sort() };
}

describe("architecture rules (dependency-cruiser)", () => {
  it("the real source tree has no violations", async () => {
    const result = await cruise(backendRoot);
    expect(result.modules).toBeGreaterThan(20);
    expect(result.violations).toEqual([]);
  }, 60_000);

  it("catches every kind of layer violation in the deliberately bad fixture tree", async () => {
    const result = await cruise(path.join(backendRoot, "test/fixtures/architecture"));
    expect(result.modules).toBe(13);
    expect(result.violations).toEqual(
      [
        "controllers-and-routes-no-infra-data",
        "infra-does-not-know-modules",
        "modules-use-each-others-public-api-only",
        "no-circular",
        "only-repositories-use-table-definitions",
        "repositories-cross-modules-only-through-schemas",
        "shared-is-a-leaf",
      ].sort(),
    );
  }, 60_000);

  it("allows a repository to join another module's tables but not to use its code", async () => {
    const dir = path.join(backendRoot, "test/fixtures/architecture");
    const { stdout } = await run(process.execPath, [depcruiseBin(), "src", "--config", config, "--output-type", "json"], { cwd: dir, maxBuffer: 20 * 1024 * 1024 });
    const report = JSON.parse(stdout) as { summary: { violations: { from: string; to: string; rule: { name: string } }[] } };
    const repoViolations = report.summary.violations.filter((v) => v.from.endsWith(".repository.ts")).map((v) => `${v.from} -> ${v.to}`);
    expect(repoViolations).toEqual(["src/modules/beta/beta.repository.ts -> src/modules/alpha/alpha.repository.ts"]);
  }, 60_000);
});
