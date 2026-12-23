import { describe, expect, it } from "vitest";
import pkg from "../package.json";
import dependabot from "../template/.github/dependabot.yml?raw";
import check from "../template/.github/workflows/check.yml?raw";

describe("template", () => {
  it("watches the published package name for updates", () => {
    expect(dependabot).toContain(`dependency-name: "${pkg.name}"`);
  });

  it("auto-merges updates to the published package name", () => {
    expect(check).toContain(`dependency-names == '${pkg.name}'`);
  });
});
