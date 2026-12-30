import { describe, expect, test } from "vitest";
import topology from "world-atlas/countries-50m.json";
import { toMapCountries } from "../map/countries";
import { globeTargetsByCountry, type GlobeView } from "../map/globe";
import { FOCUS_BOX } from "./camera";
import {
  globeFocus,
  globeViewAt,
  interpolateGlobe,
  MAX_FOCUS_RADIUS,
  MIN_FOCUS_RADIUS,
  planGlobeViews,
  WHOLE_GLOBE_RADIUS,
} from "./globeCamera";
import { buildVisits } from "./visits";

const targets = globeTargetsByCountry(toMapCountries(topology));
const targetOf = (country: string) => targets.get(country);

function focusOf(country: string): GlobeView {
  const target = targets.get(country);
  if (!target) {
    throw new Error(`${country} の目標がない`);
  }
  return globeFocus(target);
}

function viewsOf(...codes: string[]) {
  return planGlobeViews(buildVisits(codes.map((country) => ({ year: 2024, country }))), targetOf);
}

describe("globeFocus", () => {
  test("フランス本土が枠に収まる大きさまで、地球儀全体より大きく寄せる", () => {
    const { radius } = focusOf("FR");
    const target = targets.get("FR");
    expect(radius).toBeGreaterThan(WHOLE_GLOBE_RADIUS);
    expect((target?.width ?? 0) * radius).toBeLessThanOrEqual(FOCUS_BOX.width);
    expect((target?.height ?? 0) * radius).toBeLessThanOrEqual(FOCUS_BOX.height);
  });

  test("極端に小さい国・大きい国でも半径は範囲に収まる", () => {
    expect(focusOf("SG").radius).toBe(MAX_FOCUS_RADIUS);
    expect(focusOf("RU").radius).toBe(MIN_FOCUS_RADIUS);
  });
});

describe("interpolateGlobe", () => {
  const korea = focusOf("KR");
  const france = focusOf("FR");

  test("両端では移動元と移動先に一致する", () => {
    expect(interpolateGlobe(korea, france, 0)).toEqual(korea);
    expect(interpolateGlobe(korea, france, 1)).toEqual(france);
  });

  test("遠い移動では途中で引き、どちらに寄せたときよりも小さくなる", () => {
    const { radius } = interpolateGlobe(korea, france, 0.5);
    expect(radius).toBeLessThan(Math.min(korea.radius, france.radius));
    expect(radius).toBeGreaterThanOrEqual(WHOLE_GLOBE_RADIUS);
  });
});

describe("planGlobeViews", () => {
  test("日本からアメリカ合衆国へは、太平洋側（東向き）へ回る", () => {
    const [japan, usa] = viewsOf("JP", "US");
    const turn = (usa?.longitude ?? 0) - (japan?.longitude ?? 0);
    expect(turn).toBeGreaterThan(0);
    expect(turn).toBeLessThan(180);
  });

  test("地図に形状のない国は前の向きのまま動かない", () => {
    const [france, unknown] = viewsOf("FR", "ZZ");
    expect(unknown).toEqual(france);
  });
});

describe("globeViewAt", () => {
  const views = viewsOf("JP", "US");

  test("最初の訪問は地球儀全体から寄り、移動が終わると国が正面に来る", () => {
    const start = globeViewAt(views, { kind: "visit", index: 0, elapsed: 0 });
    expect(start.radius).toBe(WHOLE_GLOBE_RADIUS);
    expect(globeViewAt(views, { kind: "visit", index: 0, elapsed: 1.6 })).toEqual(views[0]);
  });

  test("まとめは最後の国から地球儀全体まで引き、短い方向へ経度 0 度に向く", () => {
    expect(globeViewAt(views, { kind: "summary", elapsed: 0 })).toEqual(views[1]);
    const whole = globeViewAt(views, { kind: "summary", elapsed: 1 });
    expect(whole.radius).toBe(WHOLE_GLOBE_RADIUS);
    expect(whole.longitude % 360).toBeCloseTo(0);
    expect(Math.abs(whole.longitude - (views[1]?.longitude ?? 0))).toBeLessThanOrEqual(180);
  });

  test("ちょうど 1 周して、経度 0 度・緯度 0 度が正面の状態で終わる", () => {
    const before = globeViewAt(views, { kind: "summary", elapsed: 1 });
    const half = globeViewAt(views, { kind: "summary", elapsed: 2.5 });
    const after = globeViewAt(views, { kind: "summary", elapsed: 4 });
    expect(half.longitude - before.longitude).toBeCloseTo(180);
    expect(after.longitude - before.longitude).toBe(360);
    expect(after.latitude).toBe(0);
  });
});
