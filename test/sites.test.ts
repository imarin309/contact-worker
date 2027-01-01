import { describe, expect, it } from "vitest";
import { findSite, parseSites } from "../src/sites";

const site = {
  origin: "https://a.example",
  label: "a.example",
  to: "to@a.example",
  from: "from@a.example",
  turnstileSecretName: "SECRET_A",
};

describe("parseSites", () => {
  it("配列でも JSON 文字列でも読める", () => {
    expect(parseSites([site])).toEqual([site]);
    expect(parseSites(JSON.stringify([site]))).toEqual([site]);
  });

  it.each([
    ["未設定", undefined],
    ["JSON として読めない文字列", "[{"],
    ["配列でない値", site],
    ["null を含む配列", [site, null]],
  ])("%s は受け付けない", (_, raw) => {
    expect(parseSites(raw)).toBeUndefined();
  });

  it.each(Object.keys(site))(
    "1 件でも %s が欠けるか空なら、全体を受け付けない",
    (key) => {
      expect(parseSites([site, { ...site, [key]: undefined }])).toBeUndefined();
      expect(parseSites([site, { ...site, [key]: "" }])).toBeUndefined();
    }
  );
});

describe("findSite", () => {
  it("Origin が完全に一致するサイトだけを返す", () => {
    expect(findSite([site], "https://a.example")).toBe(site);
    expect(findSite([site], "https://a.example.evil.example")).toBeUndefined();
    expect(findSite([site], "http://a.example")).toBeUndefined();
    expect(findSite([site], null)).toBeUndefined();
  });
});
