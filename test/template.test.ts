import { describe, expect, it } from "vitest";
import pkg from "../package.json";
import dependabot from "../template/.github/dependabot.yml?raw";
import check from "../template/.github/workflows/check.yml?raw";
import cloned from "../template/.gitignore?raw";
import packed from "../template/gitignore?raw";
import wrangler from "../template/wrangler.jsonc?raw";
import status from "../template/status.yaml?raw";
import { loadConfig } from "../src/config.ts";

describe("template", () => {
  it("watches the published package name for updates", () => {
    expect(dependabot).toContain(`dependency-name: "${pkg.name}"`);
  });

  it("auto-merges updates to the published package name", () => {
    expect(check).toContain(`dependency-names == '${pkg.name}'`);
  });

  it("ignores the same files whether cloned from git or created from npm", () => {
    expect(cloned).toBe(packed);
  });

  it("deploys with no secrets and no database id to paste", () => {
    expect(() => loadConfig(status, {})).not.toThrow();
    expect(wrangler).not.toContain("database_id");
  });
});
