import { geoDistance } from "d3-geo";
import type { GlobeTarget, GlobeView } from "../map/globe";
import { easeInOut, FOCUS_BOX } from "./camera";
import { type FrameState, globeSummaryPhases, visitPhases } from "./timing";
import type { Visit } from "./visits";

/** 地球儀全体を見せるときの半径（コマの上の px）。直径がコマの幅に収まる大きさにする。 */
export const WHOLE_GLOBE_RADIUS = 480;
/** 寄せるときの半径の範囲。小さな国でも寄りすぎず、大きな国でも寄った感じが出るようにする。 */
export const MIN_FOCUS_RADIUS = 620;
export const MAX_FOCUS_RADIUS = 3600;
/** 移動の途中で引く量の、2 つの国の角距離（ラジアン）に対する比と上限（半径の自然対数で）。 */
const PULL_PER_RADIAN = 1.5;
const MAX_PULL = 2;
/** 地球儀全体を見せるときに正面に置く緯度。北半球に偏る陸地を見やすくしつつ、南半球の国も隠さない。 */
const WHOLE_GLOBE_LATITUDE = 15;

/** 最初の訪問の移動元。アフリカ・ヨーロッパを正面にした地球儀全体。 */
const START: GlobeView = {
  longitude: 20,
  latitude: WHOLE_GLOBE_LATITUDE,
  radius: WHOLE_GLOBE_RADIUS,
};

/** 国を正面に置き、平面の表示と同じ枠に収まる大きさまで寄せる。 */
export function globeFocus({ longitude, latitude, width, height }: GlobeTarget): GlobeView {
  const fit = Math.min(
    FOCUS_BOX.width / Math.max(width, 1e-6),
    FOCUS_BOX.height / Math.max(height, 1e-6),
  );
  return {
    longitude,
    latitude,
    radius: Math.min(Math.max(fit * FOCUS_BOX.fill, MIN_FOCUS_RADIUS), MAX_FOCUS_RADIUS),
  };
}

/** 経度を 360 度ずつずらした候補のうち reference に最も近いものにする（東西の短い方向へ回すため）。 */
function nearestTurn(longitude: number, reference: number): number {
  return longitude + Math.round((reference - longitude) / 360) * 360;
}

/**
 * 訪問ごとの寄せる先。経度は前の訪問に最も近い値を選び、連続した値にする。
 * 地図に形状のない国（targetOf が undefined）は、前の訪問の向きのまま動かない。
 */
export function planGlobeViews(
  visits: readonly Visit[],
  targetOf: (country: string) => GlobeTarget | undefined,
): readonly GlobeView[] {
  const views: GlobeView[] = [];
  let previous = START;
  for (const visit of visits) {
    const target = targetOf(visit.country);
    const view = target ? globeFocus(target) : previous;
    previous = { ...view, longitude: nearestTurn(view.longitude, previous.longitude) };
    views.push(previous);
  }
  return views;
}

/**
 * 向き a から b への移動の途中（p は 0〜1）。経度と緯度を別々に補間し、北を上に保ったまま回す
 * （大円に沿うと、極の近くを通るときに急に回って見える）。遠い移動では途中で引いて地球の丸みを見せる。
 */
export function interpolateGlobe(a: GlobeView, b: GlobeView, p: number): GlobeView {
  const e = easeInOut(Math.min(Math.max(p, 0), 1));
  if (e === 0) {
    return a;
  }
  if (e === 1) {
    return b;
  }
  const lerp = (from: number, to: number) => from + (to - from) * e;
  const distance = geoDistance([a.longitude, a.latitude], [b.longitude, b.latitude]);
  const pull = Math.min(distance * PULL_PER_RADIAN, MAX_PULL) * Math.sin(Math.PI * e);
  return {
    longitude: lerp(a.longitude, b.longitude),
    latitude: lerp(a.latitude, b.latitude),
    radius: Math.max(
      Math.exp(lerp(Math.log(a.radius), Math.log(b.radius)) - pull),
      WHOLE_GLOBE_RADIUS,
    ),
  };
}

/** 回転と展開に使う、始まりと終わりが緩やかなイージング。 */
export function easeSine(p: number): number {
  return (1 - Math.cos(Math.PI * p)) / 2;
}

/**
 * コマ frame での地球儀の向き。訪問のコマでは前の訪問からこの訪問へ移る。
 * まとめのコマでは、最後の訪問から経度 0 度を正面にした地球儀全体まで引いて東へ 1 周回し、
 * 終わりに傾きを水平へ戻す（平面への展開は、経度 0 度・緯度 0 度が正面の状態から始まるため）。
 */
export function globeViewAt(views: readonly GlobeView[], frame: FrameState): GlobeView {
  const last = views.at(-1) ?? START;
  if (frame.kind === "summary") {
    const { pull, spin, level } = globeSummaryPhases(frame.elapsed);
    const home = {
      longitude: nearestTurn(0, last.longitude),
      latitude: WHOLE_GLOBE_LATITUDE,
      radius: WHOLE_GLOBE_RADIUS,
    };
    return pull < 1
      ? interpolateGlobe(last, home, pull)
      : {
          ...home,
          longitude: home.longitude + 360 * easeSine(spin),
          latitude: WHOLE_GLOBE_LATITUDE * (1 - easeSine(level)),
        };
  }
  const target = views[frame.index] ?? last;
  return interpolateGlobe(views[frame.index - 1] ?? START, target, visitPhases(frame.elapsed).move);
}
