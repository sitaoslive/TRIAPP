import { describe, expect, test } from "bun:test";

import { getLanguage, tr, translate } from "./i18n";

describe("screen text", () => {
  test("the app is English only", () => {
    expect(getLanguage()).toBe("en");
    expect(translate("es", "Approvals")).toBe("Approvals");
  });
  test("values are filled in, and an unknown placeholder is left as written", () => {
    expect(tr("{a} of {b} providers configured", { a: 0, b: 6 })).toBe("0 of 6 providers configured");
    expect(tr("Hello {name}", {})).toBe("Hello {name}");
  });
  test("words from the server are never altered", () => {
    expect(tr("Generate three launch images for ACTION LAB")).toBe("Generate three launch images for ACTION LAB");
  });
});
