import { type EmphasisContext, MAP_COLORS, mixColor } from "../map/drawWorldMap";
import { WORLD_PLANE } from "../map/worldPlane";

/** 1 か国ずつの表示で、その訪問の国の描き方。平面と地球儀で共通に使う。 */
export type FocusedCountry = {
  readonly code: string;
  /** 塗りの進み具合（0〜1）。0 は塗る前の色（未訪問、再訪なら訪問済み）、1 で強調色と最大の光彩 */
  readonly strength: number;
  /** 到着時に国の位置を示す輪の進み具合（0〜1）。0 か 1 では描かない */
  readonly ring: number;
};

/** 到着時の輪と、小さな国の位置を示す点の大きさ（コマの上の px）。 */
const RING_WIDTH = 4;
/** 国の大きさがこれ未満なら、寄せても形が見えないとみなして点で位置を示す */
export const SMALL_FOCUS_SIZE = 14;
const FOCUS_DOT_RADIUS = 7;

/** その訪問の国を塗る fill を、塗る前の色 before から強調色へ変わる色と光彩で呼ぶ。 */
export function withFocusEmphasis(
  ctx: EmphasisContext,
  before: string,
  { strength }: FocusedCountry,
  pixelScale: number,
  fill: () => void,
): void {
  ctx.save();
  ctx.shadowColor = MAP_COLORS.emphasizedGlow;
  // shadowBlur は座標変換の拡大縮小を受けないので、年ごとの表示と同じ大きさ（地図の幅の 1/60）に実ピクセル数を掛ける
  ctx.shadowBlur = strength * (WORLD_PLANE.width / 60) * pixelScale;
  ctx.fillStyle = mixColor(before, MAP_COLORS.emphasized, strength);
  fill();
  ctx.restore();
}

/**
 * その訪問の国の中心に、到着時の輪と、小さな国の点を添える。
 * size は国の大きさ（コマの上の px）、k は座標変換の拡大率（輪と点の見た目の大きさを拡大率によらず一定にする）。
 */
export function drawFocusMarks(
  ctx: EmphasisContext & Pick<CanvasRenderingContext2D, "globalAlpha">,
  [x, y]: readonly [number, number],
  size: number,
  { strength, ring }: FocusedCountry,
  k = 1,
): void {
  if (size < SMALL_FOCUS_SIZE) {
    // 寄せても形が見えないほど小さな国は、年ごとの表示のマーカーと同じく点で位置を示す
    ctx.beginPath();
    ctx.arc(x, y, FOCUS_DOT_RADIUS / k, 0, 2 * Math.PI);
    ctx.fillStyle = mixColor(MAP_COLORS.visited, MAP_COLORS.emphasized, strength);
    ctx.fill();
  }
  if (ring > 0 && ring < 1) {
    ctx.save();
    ctx.globalAlpha = 1 - ring;
    ctx.beginPath();
    const radius = (Math.max(size, SMALL_FOCUS_SIZE) / 2 + 6) / k;
    ctx.arc(x, y, radius * (1 + ring * 0.6), 0, 2 * Math.PI);
    ctx.strokeStyle = MAP_COLORS.emphasizedGlow;
    ctx.lineWidth = RING_WIDTH / k;
    ctx.stroke();
    ctx.restore();
  }
}
