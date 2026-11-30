import { describe, expect, it } from "vitest";
import { isValidAbn, normaliseAbn } from "../src/abn";

describe("ABNs", () => {
  it("removes spaces and dashes, and needs exactly 11 digits", () => {
    expect(normaliseAbn("51 824 753 556")).toBe("51824753556");
    expect(normaliseAbn("51-824-753-556")).toBe("51824753556");
    expect(normaliseAbn("5182475355")).toBeNull();
    expect(normaliseAbn("51 824 753 55A")).toBeNull();
  });

  it("passes real ABNs and fails a misread digit (the ATO's check)", () => {
    expect(isValidAbn("51 824 753 556")).toBe(true); // the ATO's own example
    expect(isValidAbn("88 000 014 675")).toBe(true); // Woolworths Group
    expect(isValidAbn("51 824 753 557")).toBe(false);
    expect(isValidAbn("15 824 753 556")).toBe(false);
    expect(isValidAbn("not an abn")).toBe(false);
  });
});
