import { describe, expect, test } from "vitest";
import topology from "world-atlas/countries-50m.json";
import { toMapCountries } from "../map/countries";
import { MAP_ASPECT_RATIO, MAP_COLORS, planWorldMap } from "../map/drawWorldMap";
import { globeFocus } from "./globeCamera";
import { createGlobeMap, drawGlobeMap, drawUnfoldingMap, type GlobeContext } from "./globeMap";

const countries = toMapCountries(topology);
const map = createGlobeMap(countries);
const VIEW = { width: 1080, height: 1920 };
const RECT = { x: 0, y: 480, width: 1080, height: 1080 / MAP_ASPECT_RATIO };
const CENTER = { x: 540, y: 820 };

/** 塗った図形ごとに、色と点と円を記録するフェイク。 */
function createRecording() {
  const fills: { color: unknown; points: [number, number][]; arcs: [number, number][] }[] = [];
  let points: [number, number][] = [];
  let arcs: [number, number][] = [];
  const noop = () => {};
  const ctx: GlobeContext = {
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    shadowBlur: 0,
    shadowColor: "",
    globalAlpha: 1,
    fillRect: noop,
    closePath: noop,
    stroke: noop,
    save: noop,
    restore: noop,
    createRadialGradient: () => ({ addColorStop: noop }),
    beginPath: () => {
      points = [];
      arcs = [];
    },
    moveTo: (x, y) => {
      points.push([x, y]);
    },
    lineTo: (x, y) => {
      points.push([x, y]);
    },
    arc: (x, y) => {
      arcs.push([x, y]);
    },
    fill: () => {
      fills.push({ color: ctx.fillStyle, points, arcs });
    },
  };
  return { ctx, fills };
}

function drawGlobeAt(front: string, visited: string[], radius?: number) {
  const target = map.targets.get(front);
  if (!target) {
    throw new Error(`${front} の目標がない`);
  }
  const { ctx, fills } = createRecording();
  const focus = globeFocus(target);
  const globe = { ...focus, radius: radius ?? focus.radius };
  drawGlobeMap(ctx, map, VIEW, globe, new Set(visited), undefined, 1);
  const inVisitedColor = fills.filter((f) => f.color === MAP_COLORS.visited);
  return {
    globe,
    shapes: inVisitedColor.filter((f) => f.arcs.length === 0),
    markers: inVisitedColor.filter((f) => f.arcs.length > 0),
  };
}

describe("drawGlobeMap", () => {
  test("表側の訪問国だけを塗り、裏側の国は塗りも印も描かない", () => {
    expect(drawGlobeAt("JP", ["JP", "PE"], 480).shapes).toHaveLength(1);
    // グアドループは日本から見て裏側にある小さな国
    const hidden = drawGlobeAt("JP", ["PE", "GP"], 480);
    expect(hidden.shapes).toEqual([]);
    expect(hidden.markers).toEqual([]);
  });

  test("輪郭にかかる国は、地球の輪郭の内側だけに描く", () => {
    const { shapes, globe } = drawGlobeAt("JP", ["US", "RU", "AU"], 480);
    expect(shapes.length).toBeGreaterThan(0);
    for (const [x, y] of shapes.flatMap((s) => s.points)) {
      expect(Math.hypot(x - CENTER.x, y - CENTER.y)).toBeLessThanOrEqual(globe.radius + 1e-6);
    }
  });

  test("海外領土は親国と別に塗り分ける", () => {
    expect(drawGlobeAt("GF", ["GF"]).shapes).toHaveLength(1);
    // ギアナに寄せた画面の中では、親国のフランスだけを訪れていても何も塗らない
    expect(drawGlobeAt("GF", ["FR"]).shapes).toEqual([]);
  });

  test("形が見えないほど小さな訪問国には印を付ける", () => {
    expect(drawGlobeAt("MY", ["SG"], 480).markers).toHaveLength(1);
    expect(drawGlobeAt("MY", ["ID"], 480).markers).toHaveLength(0);
  });

  test("寄せても形が見えないほど小さな国の訪問では、その位置に点を添える", () => {
    const target = map.targets.get("VA");
    const { ctx, fills } = createRecording();
    if (target) {
      const current = { code: "VA", strength: 1, ring: 1 };
      drawGlobeMap(ctx, map, VIEW, globeFocus(target), new Set(), current, 1);
    }
    const [x, y] = fills.at(-1)?.arcs[0] ?? [0, 0];
    expect(x).toBeCloseTo(CENTER.x);
    expect(y).toBeCloseTo(CENTER.y);
  });
});

describe("drawUnfoldingMap", () => {
  const visited = new Set(["JP", "PE", "SG", "KR"]);

  function drawUnfoldingAt(progress: number) {
    const { ctx, fills } = createRecording();
    drawUnfoldingMap(ctx, map, VIEW, RECT, progress, visited);
    const inVisitedColor = fills.filter((f) => f.color === MAP_COLORS.visited);
    return {
      shapes: inVisitedColor.filter((f) => f.arcs.length === 0),
      markers: inVisitedColor.filter((f) => f.arcs.length > 0).flatMap((f) => f.arcs),
    };
  }

  test("途中から終わりまで、すべての訪問国を塗る", () => {
    for (const progress of [0.1, 0.5, 0.9, 1]) {
      expect(drawUnfoldingAt(progress).shapes).toHaveLength(visited.size);
    }
  });

  test("終わりでは、平面の世界地図と同じ国の同じ位置に印を付ける", () => {
    const expected = planWorldMap(RECT, countries, visited).markers;
    const { markers } = drawUnfoldingAt(1);
    expect(expected.length).toBeGreaterThan(0);
    expect(markers).toHaveLength(expected.length);
    expected.forEach((marker) => {
      const nearest = Math.min(
        ...markers.map(([x, y]) => Math.hypot(x - marker.x, y - RECT.y - marker.y)),
      );
      expect(nearest).toBeLessThan(0.5);
    });
  });
});
