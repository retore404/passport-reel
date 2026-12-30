import { describe, expect, test } from "vitest";
import { buildReel } from "./reel";
import { buildTimeline, type Timeline } from "./timeline";

function timelineOf(records: Parameters<typeof buildTimeline>[0]): Timeline {
  const timeline = buildTimeline(records);
  if (!timeline) {
    throw new Error("タイムラインがない");
  }
  return timeline;
}

describe("buildReel", () => {
  test("まとめの国名を、日本語名にして初めて訪れた順にページに分ける", () => {
    const timeline = timelineOf([
      { year: 2016, country: "JP" },
      { year: 2024, country: "FR" },
    ]);
    const reel = buildReel(timeline, (text) => text.length * 38);
    expect(reel.timeline).toBe(timeline);
    expect(reel.summaryPages).toEqual([["日本", "フランス"]]);
  });

  test("表示枠に収まらなければ複数ページになる", () => {
    // 1 つのタグが行の幅を占めるほど広く測ると、1 ページに 3 か国（3 行）までになる
    const timeline = timelineOf(
      ["JP", "FR", "IT", "DE"].map((country) => ({ year: 2024, country })),
    );
    const reel = buildReel(timeline, () => 900);
    expect(reel.summaryPages.map((page) => page.length)).toEqual([3, 1]);
  });

  test("表示モードを指定して作れ、まとめのページ分けは両モードで同じ", () => {
    const timeline = timelineOf([
      { year: 2016, country: "JP" },
      { year: 2024, country: "FR" },
    ]);
    const measure = (text: string) => text.length * 38;
    expect(buildReel(timeline, measure).mode).toBe("year");
    const focus = buildReel(timeline, measure, "focus");
    expect(focus.mode).toBe("focus");
    expect(focus.summaryPages).toEqual(buildReel(timeline, measure).summaryPages);
  });

  test("1 か国ずつの表示では地図の種類を指定でき、地図以外の内容は同じ", () => {
    const timeline = timelineOf([
      { year: 2016, country: "JP" },
      { year: 2024, country: "FR" },
    ]);
    const measure = (text: string) => text.length * 38;
    const globe = buildReel(timeline, measure, "focus", "globe");
    const flat = buildReel(timeline, measure, "focus", "flat");
    expect(globe).toMatchObject({ mode: "focus", map: "globe" });
    expect(flat).toMatchObject({ mode: "focus", map: "flat" });
    expect({ ...globe, map: "flat" }).toEqual(flat);
    expect(buildReel(timeline, measure, "year")).not.toHaveProperty("map");
  });
});
