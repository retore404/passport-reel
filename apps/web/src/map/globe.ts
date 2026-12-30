import type { Feature, Position } from "geojson";
import {
  geoArea,
  geoCentroid,
  geoDistance,
  geoEquirectangular,
  geoGraticule10,
  geoPath,
} from "d3-geo";
import type { MapCountry } from "./countries";
import { type MapContext, mercatorY, NORTH_LIMIT, SOUTH_LIMIT } from "./drawWorldMap";
import { polygonsOf } from "./worldPlane";

const RADIANS = Math.PI / 180;

/** 地球儀の向きと大きさ。正面に置く経度・緯度（度）と、地球の半径。経度は 1 周分ずらした値も取る。 */
export type GlobeView = {
  readonly longitude: number;
  readonly latitude: number;
  readonly radius: number;
};

type Point = readonly [number, number];
type LineContext = Pick<MapContext, "moveTo" | "lineTo">;
type RingContext = LineContext & Pick<MapContext, "closePath">;

/** 点の並び。地球の中心から見た単位ベクトル x, y, z を 3 つずつ並べる。毎フレーム投影するので平たい配列で持つ。 */
export type SpherePoints = Float64Array;
/** 展開用の点の並び。経度・緯度（ラジアン）を 2 つずつ並べる。 */
type PlanarPoints = Float64Array;

export type GlobeShape = {
  readonly country: MapCountry;
  readonly rings: readonly SpherePoints[];
  /** 経度 180 度の線で切った輪。切らないと、展開したときに 180 度をまたぐ国が地図を横切る帯になる */
  readonly unfoldRings: readonly PlanarPoints[];
  /** 国の中心（度）と、中心から最も遠い点までの角距離（ラジアン）。見えない国を描かずに済ませるのに使う */
  readonly center: [number, number];
  readonly spread: number;
};

export function toSpherePoints(positions: readonly Position[]): SpherePoints {
  const points = new Float64Array(positions.length * 3);
  positions.forEach(([longitude = 0, latitude = 0], index) => {
    const lambda = longitude * RADIANS;
    const phi = latitude * RADIANS;
    points.set(
      [Math.cos(phi) * Math.cos(lambda), Math.cos(phi) * Math.sin(lambda), Math.sin(phi)],
      index * 3,
    );
  });
  return points;
}

/** 経緯線の点の間隔の上限（度）。 */
const GRATICULE_STEP = 2.5;

/**
 * 10 度ごとの経緯線（経度・緯度の度）。
 * d3-geo の経線は両端と赤道付近の点しか持たず、曲線にするのを投影の補間に任せている。
 * ここでは点をそのまま直線でつなぐので、球面に沿って見えるよう間を細かく刻む。
 */
export function graticuleLines(): readonly (readonly Position[])[] {
  return geoGraticule10().coordinates.map((line) =>
    line.flatMap(([longitude = 0, latitude = 0], index): Position[] => {
      const [fromLongitude = 0, fromLatitude = 0] = line[index - 1] ?? [longitude, latitude];
      const span = Math.max(Math.abs(longitude - fromLongitude), Math.abs(latitude - fromLatitude));
      const count = Math.max(Math.ceil(span / GRATICULE_STEP), 1);
      return Array.from({ length: count }, (_, step) => {
        const ratio = (step + 1) / count;
        return [
          fromLongitude + (longitude - fromLongitude) * ratio,
          fromLatitude + (latitude - fromLatitude) * ratio,
        ];
      });
    }),
  );
}

/** 形状のすべての輪を、経度 180 度の線で切ってから経度・緯度の並びにする。切る処理は d3-geo の投影に任せる。 */
function cutAtAntimeridian(feature: Feature): PlanarPoints[] {
  const rings: number[][] = [];
  geoPath(geoEquirectangular().scale(1).translate([0, 0]).precision(0), {
    beginPath: () => {},
    arc: () => {},
    closePath: () => {},
    moveTo: (x, y) => {
      rings.push([x, -y]);
    },
    lineTo: (x, y) => {
      rings.at(-1)?.push(x, -y);
    },
  })(feature);
  return rings.map((ring) => Float64Array.from(ring));
}

function ringsOf(feature: Feature): Position[][] {
  return polygonsOf(feature).flatMap(({ geometry }) =>
    geometry.type === "Polygon" ? geometry.coordinates : [],
  );
}

export function createGlobeShapes(countries: readonly MapCountry[]): readonly GlobeShape[] {
  return countries.map((country) => {
    const rings = ringsOf(country.feature);
    const center = geoCentroid(country.feature);
    const spread = rings
      .flat()
      .reduce(
        (max, [longitude = 0, latitude = 0]) =>
          Math.max(max, geoDistance(center, [longitude, latitude])),
        0,
      );
    return {
      country,
      rings: rings.map(toSpherePoints),
      unfoldRings: cutAtAntimeridian(country.feature),
      center,
      spread,
    };
  });
}

/** 地球儀の正面に対する回転。画面の右・上・手前の向きを、単位ベクトルとの内積で求める。 */
function rotationOf({ longitude, latitude }: Pick<GlobeView, "longitude" | "latitude">) {
  const lambda = longitude * RADIANS;
  const phi = latitude * RADIANS;
  return {
    sinLambda: Math.sin(lambda),
    cosLambda: Math.cos(lambda),
    sinPhi: Math.sin(phi),
    cosPhi: Math.cos(phi),
  };
}

/** 直前に描いた点からこの距離（コマの上の px）も離れていない頂点は、見た目に影響しないので省く。 */
const MIN_VERTEX_GAP = 1;

/**
 * 輪の頂点を順に線でつなぐ。頂点の数が描画の重さを決めるので、見分けられないほど近い頂点は省く
 * （省かないと、性能の低いスマートフォンでプレビューが滑らかに動かない）。
 */
function createRingPen(ctx: RingContext) {
  let lastX = Number.NaN;
  let lastY = Number.NaN;
  return (x: number, y: number) => {
    // 最初の点は NaN との比較になり、必ず描き始めの点になる
    if (Math.abs(x - lastX) < MIN_VERTEX_GAP && Math.abs(y - lastY) < MIN_VERTEX_GAP) {
      return;
    }
    if (Number.isNaN(lastX)) {
      ctx.moveTo(x, y);
    } else {
      ctx.lineTo(x, y);
    }
    lastX = x;
    lastY = y;
  };
}

/**
 * 輪を正射図法で描く（center は地球の中心の画面上の位置）。裏側の点は、中心からの向きを保って輪郭の円の上へ寄せる。
 * 1 つの国のポリゴンは「見えている点」と「正面のほぼ真裏の点」を同時に持つほど広くないため（globe.test.ts で確認）、
 * 寄せても見えている部分の形は変わらない。d3-geo の切り抜きを毎フレーム通すと、プレビューが滑らかに動かないほど重い。
 */
export function traceGlobeRing(
  ctx: RingContext,
  points: SpherePoints,
  view: GlobeView,
  [centerX, centerY]: Point,
): void {
  const { sinLambda, cosLambda, sinPhi, cosPhi } = rotationOf(view);
  const lineTo = createRingPen(ctx);
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] ?? 0;
    const y = points[i + 1] ?? 0;
    const z = points[i + 2] ?? 0;
    const forward = x * cosLambda + y * sinLambda;
    let right = y * cosLambda - x * sinLambda;
    let up = z * cosPhi - forward * sinPhi;
    if (z * sinPhi + forward * cosPhi < 0) {
      const length = Math.hypot(right, up) || 1;
      right /= length;
      up /= length;
    }
    lineTo(centerX + right * view.radius, centerY - up * view.radius);
  }
  ctx.closePath();
}

/** 線（経緯線）を正射図法で描く。裏側の区間は描かない。 */
export function traceGlobeLine(
  ctx: LineContext,
  points: SpherePoints,
  view: GlobeView,
  [centerX, centerY]: Point,
): void {
  const { sinLambda, cosLambda, sinPhi, cosPhi } = rotationOf(view);
  let drawing = false;
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] ?? 0;
    const y = points[i + 1] ?? 0;
    const z = points[i + 2] ?? 0;
    const forward = x * cosLambda + y * sinLambda;
    if (z * sinPhi + forward * cosPhi < 0) {
      drawing = false;
    } else {
      const screenX = centerX + (y * cosLambda - x * sinLambda) * view.radius;
      const screenY = centerY - (z * cosPhi - forward * sinPhi) * view.radius;
      if (drawing) {
        ctx.lineTo(screenX, screenY);
      } else {
        ctx.moveTo(screenX, screenY);
      }
      drawing = true;
    }
  }
}

/** 経度・緯度（度）の点の画面上の位置。裏側にあれば undefined。 */
export function globePoint(
  position: Position,
  view: GlobeView,
  center: Point,
): [number, number] | undefined {
  let point: [number, number] | undefined;
  const keep = (x: number, y: number) => {
    point = [x, y];
  };
  traceGlobeLine({ moveTo: keep, lineTo: keep }, toSpherePoints([position]), view, center);
  return point;
}

/** 国の大きさを測るときの半径。traceGlobeRing が近い頂点を省くので、省いても誤差にならない大きさで測る。 */
const MEASURE_RADIUS = 10_000;

/** 国を正面に寄せるときの目標。本体の中心（度）と、半径 1 の地球儀で正面に置いたときの大きさ。 */
export type GlobeTarget = {
  readonly longitude: number;
  readonly latitude: number;
  readonly width: number;
  readonly height: number;
};

/**
 * 国ごとの寄せる目標。平面の表示（worldPlane.ts）と同じく国の本体（最も大きいポリゴン）だけを使い、
 * 飛び地や離島に引きずられないようにする。
 */
export function globeTargetsByCountry(
  countries: readonly MapCountry[],
): ReadonlyMap<string, GlobeTarget> {
  const largest = new Map<string, { readonly area: number; readonly polygon: Feature }>();
  for (const { alpha2, feature } of countries) {
    if (alpha2 === undefined) {
      continue;
    }
    for (const polygon of polygonsOf(feature)) {
      const area = geoArea(polygon);
      if (area > (largest.get(alpha2)?.area ?? -1)) {
        largest.set(alpha2, { area, polygon });
      }
    }
  }
  return new Map(
    [...largest].map(([alpha2, { polygon }]) => {
      const [longitude, latitude] = geoCentroid(polygon);
      let [left, right, top, bottom] = [0, 0, 0, 0];
      const include = (x: number, y: number) => {
        left = Math.min(left, x);
        right = Math.max(right, x);
        top = Math.min(top, y);
        bottom = Math.max(bottom, y);
      };
      const bounds = { moveTo: include, lineTo: include, closePath: () => {} };
      const view = { longitude, latitude, radius: MEASURE_RADIUS };
      for (const ring of ringsOf(polygon)) {
        traceGlobeRing(bounds, toSpherePoints(ring), view, [0, 0]);
      }
      const width = (right - left) / MEASURE_RADIUS;
      const height = (bottom - top) / MEASURE_RADIUS;
      return [alpha2, { longitude, latitude, width, height }];
    }),
  );
}

/** 展開の始まりの地球儀（正面は経度 0 度・緯度 0 度）と、終わりの平面の世界地図の、画面上の置き方。 */
export type UnfoldEnds = {
  readonly globe: { readonly center: Point; readonly radius: number };
  /** origin は経度 0 度・緯度 0 度の位置、width は世界全体の幅 */
  readonly flat: { readonly origin: Point; readonly width: number };
};

/** 経度・緯度（ラジアン）を画面上の位置にする。hidden は、まだ裏側に隠れている経度か。 */
export type Unfold = {
  readonly project: (lambda: number, phi: number) => [number, number];
  readonly hidden: (lambda: number) => boolean;
};

/**
 * 地球儀を裏側の経度 180 度の線で切り開き、平面の世界地図へ広げる途中の投影。
 * progress 0 は正射図法、1 はメルカトル図法（drawWorldMap.ts の createProjection）と一致する。
 *
 * 横は「曲がり具合」bend を 1 から 0 へ緩めて sin(bend × λ) / bend とし、輪郭より裏側（bend × |λ| > 90 度）は輪郭に畳む。
 * 縦は sin φ からメルカトルへ補間する。極は早めに表示範囲の端まで切り落とし、縦の引き伸ばしは遅らせて、
 * 途中で極だけが細長く伸びないようにする。
 */
export function createUnfold(progress: number, { globe, flat }: UnfoldEnds): Unfold {
  const lerp = (from: number, to: number, ratio = progress) => from + (to - from) * ratio;
  const bend = 1 - progress;
  const cut = 1 - bend ** 3;
  const stretch = progress ** 2;
  const north = lerp(90, NORTH_LIMIT, cut);
  const south = lerp(-90, SOUTH_LIMIT, cut);
  const across = (lambda: number) =>
    bend > 1e-6
      ? Math.sin(Math.min(Math.max(bend * lambda, -Math.PI / 2), Math.PI / 2)) / bend
      : lambda;
  // 赤道の幅が、地球儀の直径から平面の地図の幅まで滑らかに変わるように拡大率を決める
  const scale = lerp(globe.radius, flat.width / 2) / across(Math.PI);
  const originX = lerp(globe.center[0], flat.origin[0]);
  const originY = lerp(globe.center[1], flat.origin[1]);
  return {
    project(lambda, phi) {
      const latitude = Math.min(Math.max(phi / RADIANS, south), north);
      const x = across(lambda) * lerp(Math.cos(latitude * RADIANS), 1);
      const y =
        stretch === 0
          ? Math.sin(latitude * RADIANS)
          : lerp(Math.sin(latitude * RADIANS), mercatorY(latitude), stretch);
      return [originX + x * scale, originY - y * scale];
    },
    hidden: (lambda) => bend * Math.abs(lambda) > Math.PI / 2,
  };
}

/** 経度 180 度で切った輪を、展開の途中の投影で描く。 */
export function traceUnfoldRing(
  ctx: RingContext,
  points: PlanarPoints,
  { project }: Pick<Unfold, "project">,
): void {
  const lineTo = createRingPen(ctx);
  for (let i = 0; i < points.length; i += 2) {
    lineTo(...project(points[i] ?? 0, points[i + 1] ?? 0));
  }
  ctx.closePath();
}
