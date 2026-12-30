import { geoDistance } from "d3-geo";
import type { Position } from "geojson";
import { isVisited, type MapCountry } from "../map/countries";
import {
  createProjection,
  drawMarker,
  type EmphasisContext,
  MAP_COLORS,
  type MapSize,
  markerRadius,
  mixColor,
  planWorldMap,
} from "../map/drawWorldMap";
import {
  createGlobeShapes,
  createUnfold,
  globePoint,
  type GlobeShape,
  type GlobeTarget,
  globeTargetsByCountry,
  type GlobeView,
  graticuleLines,
  type SpherePoints,
  toSpherePoints,
  traceGlobeLine,
  traceGlobeRing,
  traceUnfoldRing,
  type Unfold,
} from "../map/globe";
import { WORLD_PLANE } from "../map/worldPlane";
import { FOCUS_ANCHOR } from "./camera";
import {
  drawFocusMarks,
  type FocusedCountry,
  SMALL_FOCUS_SIZE,
  withFocusEmphasis,
} from "./focusedCountry";
import { WHOLE_GLOBE_RADIUS } from "./globeCamera";

export type GlobeContext = EmphasisContext &
  Pick<CanvasRenderingContext2D, "globalAlpha" | "createRadialGradient">;

/** 地球儀を描くのに使う、時刻によらない形。作るのに時間がかかるので 1 回だけ作って使い回す。 */
export type GlobeMap = {
  readonly shapes: readonly GlobeShape[];
  /** 経緯線。sphere は地球儀用、lines は展開用（経度・緯度の度） */
  readonly graticule: {
    readonly sphere: readonly SpherePoints[];
    readonly lines: readonly (readonly Position[])[];
  };
  readonly targets: ReadonlyMap<string, GlobeTarget>;
  /** 平面の世界地図でマーカーを付ける小さな国。展開の終わりで、平面の地図とマーカーをそろえるのに使う */
  readonly smallOnFlat: ReadonlySet<string>;
};

export function createGlobeMap(countries: readonly MapCountry[]): GlobeMap {
  const targets = globeTargetsByCountry(countries);
  const lines = graticuleLines();
  return {
    shapes: createGlobeShapes(countries),
    graticule: { sphere: lines.map(toSpherePoints), lines },
    targets,
    smallOnFlat: new Set(
      planWorldMap(WORLD_PLANE, countries, new Set(targets.keys())).markers.map((m) => m.alpha2),
    ),
  };
}

/** 地球の中心は、平面の表示で寄せた国を置く位置と同じにする。 */
const CENTER = [FOCUS_ANCHOR.sx, FOCUS_ANCHOR.sy] as const;
const BORDER_WIDTH = 0.9;
/** 平面の世界地図（drawWorldMap.ts）の国境の太さ。展開の終わりでそろえる */
const FLAT_BORDER_WIDTH = 0.5;
const RIM_WIDTH = 2;
/** 縁の光の広がり（地球の半径に対する比） */
const HALO = { from: 0.98, to: 1.09 } as const;

/** 地球の縁の淡い光。海と国は上から描くので、輪郭の外側だけが見える。 */
function drawHalo(ctx: GlobeContext, view: MapSize, radius: number, alpha: number) {
  if (alpha <= 0) {
    return;
  }
  const [x, y] = CENTER;
  const halo = ctx.createRadialGradient(x, y, radius * HALO.from, x, y, radius * HALO.to);
  halo.addColorStop(0, MAP_COLORS.globeHalo);
  halo.addColorStop(1, MAP_COLORS.globeHaloEdge);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.restore();
}

/** コマに見えている範囲の、正面からの角距離（ラジアン）。寄せたときは画面の外の国を描かずに済ませる。 */
function visibleAngle(view: MapSize, radius: number): number {
  const [x, y] = CENTER;
  const farthest = Math.hypot(Math.max(x, view.width - x), Math.max(y, view.height - y));
  return Math.asin(Math.min(farthest / radius, 1));
}

const sizeOnGlobe = ({ width, height }: GlobeTarget, radius: number) =>
  Math.max(width, height) * radius;

/** 1 か国ずつの表示の地球儀。visited はこの訪問より前に訪れた国、current はこの訪問の国。 */
export function drawGlobeMap(
  ctx: GlobeContext,
  { shapes, graticule, targets }: GlobeMap,
  view: MapSize,
  globe: GlobeView,
  visited: ReadonlySet<string>,
  current: FocusedCountry | undefined,
  pixelScale: number,
): void {
  drawHalo(ctx, view, globe.radius, 1);
  ctx.beginPath();
  ctx.arc(...CENTER, globe.radius, 0, 2 * Math.PI);
  ctx.fillStyle = MAP_COLORS.globeOcean;
  ctx.fill();

  ctx.beginPath();
  for (const line of graticule.sphere) {
    traceGlobeLine(ctx, line, globe, CENTER);
  }
  ctx.strokeStyle = MAP_COLORS.graticule;
  ctx.lineWidth = 1;
  ctx.stroke();

  const front: [number, number] = [globe.longitude, globe.latitude];
  const limit = visibleAngle(view, globe.radius);
  const visible = shapes.filter(
    ({ center, spread }) => geoDistance(center, front) - spread < limit,
  );
  const trace = (shape: GlobeShape) => {
    ctx.beginPath();
    for (const ring of shape.rings) {
      traceGlobeRing(ctx, ring, globe, CENTER);
    }
  };
  const isCurrent = ({ country }: GlobeShape) =>
    current !== undefined && country.alpha2 === current.code;

  ctx.strokeStyle = MAP_COLORS.border;
  ctx.lineWidth = BORDER_WIDTH;
  for (const shape of visible.filter((s) => !isCurrent(s))) {
    trace(shape);
    ctx.fillStyle = isVisited(shape.country, visited)
      ? MAP_COLORS.visited
      : MAP_COLORS.globeUnvisited;
    ctx.fill();
    ctx.stroke();
  }
  if (current) {
    const before = visited.has(current.code) ? MAP_COLORS.visited : MAP_COLORS.globeUnvisited;
    withFocusEmphasis(ctx, before, current, pixelScale, () => {
      for (const shape of visible.filter(isCurrent)) {
        trace(shape);
        ctx.fill();
      }
    });
  }

  for (const code of visited) {
    const target = targets.get(code);
    if (target && code !== current?.code && sizeOnGlobe(target, globe.radius) < SMALL_FOCUS_SIZE) {
      const point = globePoint([target.longitude, target.latitude], globe, CENTER);
      if (point) {
        drawMarker(ctx, ...point, markerRadius(view.width));
      }
    }
  }
  const target = current && targets.get(current.code);
  const point = target && globePoint([target.longitude, target.latitude], globe, CENTER);
  if (current && target && point) {
    drawFocusMarks(ctx, point, sizeOnGlobe(target, globe.radius), current);
  }

  ctx.beginPath();
  ctx.arc(...CENTER, globe.radius, 0, 2 * Math.PI);
  ctx.strokeStyle = MAP_COLORS.globeRim;
  ctx.lineWidth = RIM_WIDTH;
  ctx.stroke();
}

const RADIANS = Math.PI / 180;
const OUTLINE_STEPS = 60;

/** 展開の途中の世界全体の輪郭。左右の端は、切り開いた経度 180 度の線になる。 */
function traceOutline(ctx: GlobeContext, { project }: Unfold) {
  ctx.beginPath();
  for (let step = 0; step <= OUTLINE_STEPS * 2 + 1; step += 1) {
    const west = step <= OUTLINE_STEPS;
    const along = (west ? step : OUTLINE_STEPS * 2 + 1 - step) / OUTLINE_STEPS;
    const [x, y] = project(west ? -Math.PI : Math.PI, (along - 0.5) * Math.PI);
    if (step === 0) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
  }
  ctx.closePath();
}

/**
 * 地球儀全体から、rect に置いた平面の世界地図へ展開する途中。progress 0 は経度 0 度・緯度 0 度を正面にした地球儀、
 * 1 は年ごとの表示の平面の地図と、位置・大きさ・配色・マーカーが一致する。
 */
export function drawUnfoldingMap(
  ctx: GlobeContext,
  { shapes, graticule, targets, smallOnFlat }: GlobeMap,
  view: MapSize,
  rect: { readonly x: number; readonly y: number } & MapSize,
  progress: number,
  visited: ReadonlySet<string>,
): void {
  const [originX, originY] = createProjection(rect)([0, 0]) ?? [rect.width / 2, rect.height / 2];
  const unfold = createUnfold(progress, {
    globe: { center: CENTER, radius: WHOLE_GLOBE_RADIUS },
    flat: { origin: [rect.x + originX, rect.y + originY], width: rect.width },
  });
  const lerp = (from: number, to: number) => from + (to - from) * progress;

  // 球の形が崩れ始めると丸い光は合わなくなるので、早めに消す
  drawHalo(ctx, view, WHOLE_GLOBE_RADIUS, 1 - progress * 4);
  traceOutline(ctx, unfold);
  ctx.fillStyle = mixColor(MAP_COLORS.globeOcean, MAP_COLORS.ocean, progress);
  ctx.fill();

  ctx.beginPath();
  for (const line of graticule.lines) {
    line.forEach(([longitude = 0, latitude = 0], index) => {
      const [x, y] = unfold.project(longitude * RADIANS, latitude * RADIANS);
      if (index === 0) {
        ctx.moveTo(x, y);
      } else {
        ctx.lineTo(x, y);
      }
    });
  }
  ctx.strokeStyle = MAP_COLORS.graticule;
  ctx.lineWidth = 1;
  ctx.stroke();

  const unvisited = mixColor(MAP_COLORS.globeUnvisited, MAP_COLORS.unvisited, progress);
  ctx.strokeStyle = MAP_COLORS.border;
  ctx.lineWidth = lerp(BORDER_WIDTH, FLAT_BORDER_WIDTH);
  for (const { country, unfoldRings } of shapes) {
    ctx.beginPath();
    for (const ring of unfoldRings) {
      traceUnfoldRing(ctx, ring, unfold);
    }
    ctx.fillStyle = isVisited(country, visited) ? MAP_COLORS.visited : unvisited;
    ctx.fill();
    ctx.stroke();
  }

  ctx.save();
  for (const code of visited) {
    const target = targets.get(code);
    if (target && !unfold.hidden(target.longitude * RADIANS)) {
      const smallOnGlobe = sizeOnGlobe(target, WHOLE_GLOBE_RADIUS) < SMALL_FOCUS_SIZE;
      const alpha = lerp(Number(smallOnGlobe), Number(smallOnFlat.has(code)));
      if (alpha > 0) {
        ctx.globalAlpha = alpha;
        const [x, y] = unfold.project(target.longitude * RADIANS, target.latitude * RADIANS);
        drawMarker(ctx, x, y, markerRadius(rect.width));
      }
    }
  }
  ctx.globalAlpha = 1 - progress;
  traceOutline(ctx, unfold);
  ctx.strokeStyle = MAP_COLORS.globeRim;
  ctx.lineWidth = RIM_WIDTH;
  ctx.stroke();
  ctx.restore();
}
