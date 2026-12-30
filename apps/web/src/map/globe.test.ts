import { geoCentroid, geoDistance, geoOrthographic } from "d3-geo";
import type { Position } from "geojson";
import { describe, expect, test } from "vitest";
import topology from "world-atlas/countries-50m.json";
import { toMapCountries } from "./countries";
import { createProjection, MAP_ASPECT_RATIO } from "./drawWorldMap";
import {
  createGlobeShapes,
  createUnfold,
  globePoint,
  globeTargetsByCountry,
  graticuleLines,
  toSpherePoints,
  traceGlobeLine,
  traceGlobeRing,
} from "./globe";
import { polygonsOf } from "./worldPlane";

const countries = toMapCountries(topology);
const shapes = createGlobeShapes(countries);
const targets = globeTargetsByCountry(countries);
const RADIANS = Math.PI / 180;

const view = { longitude: 100, latitude: 30, radius: 480 };
const center = [540, 820] as const;
const orthographic = geoOrthographic()
  .rotate([-view.longitude, -view.latitude])
  .scale(view.radius)
  .translate([...center]);

function record(trace: (ctx: Parameters<typeof traceGlobeRing>[0]) => void) {
  const points: [number, number][] = [];
  const starts: number[] = [];
  trace({
    moveTo: (x, y) => {
      starts.push(points.length);
      points.push([x, y]);
    },
    lineTo: (x, y) => {
      points.push([x, y]);
    },
    closePath: () => {},
  });
  return { points, starts };
}

describe("地球儀の投影", () => {
  test("表側の点は正射図法の位置になる", () => {
    const positions: Position[] = [
      [100, 30],
      [139, 35],
      [77, 28],
      [103.8, 1.3],
    ];
    const { points } = record((ctx) =>
      traceGlobeRing(ctx, toSpherePoints(positions), view, center),
    );
    positions.forEach(([longitude = 0, latitude = 0], i) => {
      const [x, y] = orthographic([longitude, latitude]) ?? [Number.NaN, Number.NaN];
      expect(points[i]?.[0]).toBeCloseTo(x);
      expect(points[i]?.[1]).toBeCloseTo(y);
    });
  });

  test("裏側の点は輪郭の円の上に寄せる", () => {
    const { points } = record((ctx) =>
      traceGlobeRing(
        ctx,
        toSpherePoints([
          [-75, -10],
          [-100, 40],
        ]),
        view,
        center,
      ),
    );
    for (const [x, y] of points) {
      expect(Math.hypot(x - center[0], y - center[1])).toBeCloseTo(view.radius);
    }
  });

  test("線は裏側の区間を描かず、表側に出たところから描き直す", () => {
    const equator = Array.from({ length: 73 }, (_, i): Position => [i * 5 - 180, 0]);
    const { points, starts } = record((ctx) =>
      traceGlobeLine(ctx, toSpherePoints(equator), view, center),
    );
    expect(points.length).toBeLessThan(equator.length);
    // 東経 100 度が正面なら、赤道は東経 10〜180 度と西経 180〜170 度が表側になる
    expect(starts).toHaveLength(2);
  });

  test("裏側の位置は undefined になる", () => {
    expect(globePoint([139, 35], view, center)).toBeDefined();
    expect(globePoint([-75, -10], view, center)).toBeUndefined();
  });

  test("経緯線は、直線でつないでも球面に沿って見える細かさの点を持つ", () => {
    for (const line of graticuleLines()) {
      line.slice(1).forEach(([longitude = 0, latitude = 0], index) => {
        const [fromLongitude = 0, fromLatitude = 0] = line[index] ?? [];
        const gap = geoDistance([fromLongitude, fromLatitude], [longitude, latitude]);
        expect(gap).toBeLessThan(2.6 * RADIANS);
      });
    }
  });

  test("どのポリゴンも中心からの広がりが 45 度未満で、裏側の点を輪郭へ寄せても表側の形が崩れない", () => {
    // 差し渡しが 90 度以上あると、見えている点と正面の真裏の近くの点を同時に持ち、輪郭に沿わない線が出うる
    for (const { feature } of countries) {
      for (const polygon of polygonsOf(feature)) {
        const middle = geoCentroid(polygon);
        const outer = polygon.geometry.type === "Polygon" ? polygon.geometry.coordinates[0] : [];
        const spread = Math.max(
          ...(outer ?? []).map(([lon = 0, lat = 0]) => geoDistance(middle, [lon, lat])),
        );
        expect(spread).toBeLessThan(45 * RADIANS);
      }
    }
  });
});

describe("globeTargetsByCountry", () => {
  test("フランスは本土が目標になり、南米のフランス領ギアナに引きずられない", () => {
    const france = targets.get("FR");
    expect(france?.longitude).toBeGreaterThan(0);
    expect(france?.longitude).toBeLessThan(5);
    expect(france?.latitude).toBeGreaterThan(44);
    expect(france?.latitude).toBeLessThan(49);
    // 本土の差し渡しは南北・東西とも約 1,000 km で、地球の半径（約 6,400 km）の 0.15 倍ほど
    for (const size of [france?.width, france?.height]) {
      expect(size).toBeGreaterThan(0.13);
      expect(size).toBeLessThan(0.18);
    }
  });

  test("アメリカ合衆国は本土が目標になる", () => {
    expect(targets.get("US")?.longitude).toBeGreaterThan(-105);
    expect(targets.get("US")?.latitude).toBeLessThan(45);
  });

  test("ジョージアの目標にアブハジアと南オセチアの範囲を含まない", () => {
    const georgia = targets.get("GE");
    const abkhazia = targets.get("XA");
    expect(abkhazia).toBeDefined();
    expect(targets.has("XO")).toBe(true);
    // アブハジアは北西の端にあるので、除いた残りの中心は東へ離れる
    expect((georgia?.longitude ?? 0) - (abkhazia?.longitude ?? 0)).toBeGreaterThan(1.5);
  });
});

describe("createUnfold", () => {
  const size = { width: 1080, height: 1080 / MAP_ASPECT_RATIO };
  const flat = createProjection(size);
  const [originX, originY] = flat([0, 0]) ?? [Number.NaN, Number.NaN];
  const ends = {
    globe: { center, radius: 480 },
    flat: { origin: [originX, 480 + originY] as const, width: size.width },
  };
  /** 経度 0 度を正面にしたとき、表側にある点と裏側にある点 */
  const front: [number, number][] = [
    [0, 0],
    [-75, -10],
    [20, 80],
    [25, -60],
  ];
  const back: [number, number][] = [
    [139, 35],
    [-179, 65],
    [179, 65],
  ];

  test("始まりは経度 0 度・緯度 0 度を正面にした地球儀と一致する", () => {
    const { project, hidden } = createUnfold(0, ends);
    const start = { longitude: 0, latitude: 0, radius: 480 };
    for (const [longitude, latitude] of front) {
      const [globeX, globeY] = globePoint([longitude, latitude], start, center) ?? [
        Number.NaN,
        Number.NaN,
      ];
      const [x, y] = project(longitude * RADIANS, latitude * RADIANS);
      expect(x).toBeCloseTo(globeX);
      expect(y).toBeCloseTo(globeY);
      expect(hidden(longitude * RADIANS)).toBe(false);
    }
    for (const [longitude, latitude] of back) {
      expect(globePoint([longitude, latitude], start, center)).toBeUndefined();
      expect(hidden(longitude * RADIANS)).toBe(true);
    }
  });

  test("終わりは平面の世界地図と一致する", () => {
    const { project, hidden } = createUnfold(1, ends);
    for (const [longitude, latitude] of [...front, ...back]) {
      const [flatX, flatY] = flat([longitude, latitude]) ?? [Number.NaN, Number.NaN];
      const [x, y] = project(longitude * RADIANS, latitude * RADIANS);
      expect(x).toBeCloseTo(flatX);
      expect(y).toBeCloseTo(flatY + 480);
      expect(hidden(longitude * RADIANS)).toBe(false);
    }
  });

  test("途中は極まで含めて有限の値になり、横幅はコマに収まる", () => {
    for (let step = 0; step <= 20; step += 1) {
      const { project } = createUnfold(step / 20, ends);
      for (const longitude of [-180, -90, 0, 90, 180]) {
        for (const latitude of [-90, -70, 0, 84, 90]) {
          const [x, y] = project(longitude * RADIANS, latitude * RADIANS);
          expect(x).toBeGreaterThanOrEqual(-1e-6);
          expect(x).toBeLessThanOrEqual(1080 + 1e-6);
          // 極が細長く伸びず、地球儀と平面の地図を合わせた範囲から大きくはみ出さない
          expect(y).toBeGreaterThan(300);
          expect(y).toBeLessThan(1310);
        }
      }
    }
  });

  test("経度 180 度をまたぐ国を切り分け、左右をつなぐ辺を残さない", () => {
    for (const { unfoldRings } of shapes) {
      for (const ring of unfoldRings) {
        for (let i = 2; i < ring.length; i += 2) {
          const dx = Math.abs((ring[i] ?? 0) - (ring[i - 2] ?? 0));
          // 南極の輪は、地図の範囲の外にある極の緯度に沿って左右をつなぐ
          const alongPole = (ring[i + 1] ?? 0) < -89 * RADIANS;
          expect(dx < Math.PI || alongPole).toBe(true);
        }
      }
    }
  });
});
