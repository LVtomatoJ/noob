// The logo as an object under a lamp, for the sign-in page. Drawn as pictures: icons have one colour, these have light.
import { type AnimatedValue, createAnimatedValue, effect, Image, reduceMotion, untracked, View } from "nsh";
import { isDark } from "./ui";

const CAP = "M0 16V15A7 7 0 0 1 14 15H17A1 1 0 0 1 17 17H1A1 1 0 0 1 0 16z";
const PROPELLER = "M6 4H1.5a1.5 1.5 0 0 1 0-3H2A10 10 0 0 1 7 3H12.5a1.5 1.5 0 0 1 0 3H12A10 10 0 0 1 8 4.75V9H6z";
type Stop = [at: number, color: string, opacity?: number];
const stops = (all: Stop[]) => all.map(([o, c, a]) => `<stop offset='${o}' stop-color='${c}' stop-opacity='${a ?? 1}'/>`).join("");
const down = (id: string, y1: number, y2: number, all: Stop[]) => `<linearGradient id='${id}' gradientUnits='userSpaceOnUse' x1='0' y1='${y1}' x2='0' y2='${y2}'>${stops(all)}</linearGradient>`;
const picture = (viewBox: string, w: number, h: number, body: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${h}' viewBox='${viewBox}' preserveAspectRatio='none'>${body}</svg>`)}`;

/** The box both pictures share, in the logo's own units; the propeller turns about its mast. */
const BOX = { x: -3, y: -1, w: 24, h: 21 };
const drawn = (body: string) => picture(`${BOX.x} ${BOX.y} ${BOX.w} ${BOX.h}`, BOX.w * 40, BOX.h * 40, `<defs><filter id='u' x='-50%' y='-50%' width='200%' height='200%'><feGaussianBlur stdDeviation='.32'/></filter></defs>${body}`);
const cap = (d: boolean) => drawn(`<defs>
<radialGradient id='b' gradientUnits='userSpaceOnUse' cx='6.4' cy='7.4' r='11.5'>${stops(d ? [[0, "#ffffff"], [0.3, "#ececf0"], [0.72, "#a9a9b3"], [1, "#6f6f79"]] : [[0, "#6b6b75"], [0.24, "#3a3a41"], [0.62, "#1b1b1f"], [1, "#0c0c0e"]])}</radialGradient>
${down("e", 8, 17, [[0, "#fff", d ? 1 : 0.8], [0.4, "#fff", d ? 0.4 : 0.16], [0.78, "#fff", d ? 0.5 : 0.28], [0.8, "#fff", 0], [1, "#fff", 0]])}
<radialGradient id='f'>${stops([[0, "#000", d ? 0.9 : 0.42], [0.55, "#000", d ? 0.5 : 0.16], [1, "#000", 0]])}</radialGradient>
<radialGradient id='g'>${stops([[0, "#ff5a3c", d ? 0.62 : 0.5], [1, "#ff5a3c", 0]])}</radialGradient>
<clipPath id='c'><path d='${CAP}'/></clipPath></defs>
<ellipse cx='9' cy='17.5' rx='11.5' ry='1.5' fill='url(#f)'/><path d='${CAP}' fill='url(#b)'/>
<g clip-path='url(#c)'><ellipse cx='7' cy='8.2' rx='4.6' ry='2.6' fill='url(#g)'/><ellipse cx='7' cy='8.7' rx='2.1' ry='.7' fill='#000' opacity='${d ? 0.34 : 0.6}' filter='url(#u)'/>
<ellipse cx='3.6' cy='11.2' rx='.55' ry='2.1' transform='rotate(34 3.6 11.2)' fill='#fff' opacity='${d ? 0.9 : 0.5}' filter='url(#u)'/><path d='${CAP}' fill='none' stroke='url(#e)' stroke-width='.22'/></g>`);
const propeller = drawn(`<defs>${down("p", 1, 9, [[0, "#f4603f"], [0.3, "#d8401f"], [0.62, "#bd2f13"], [1, "#8f1f08"]])}${down("r", 1, 6, [[0, "#fff", 0.95], [0.35, "#fff", 0.25], [1, "#fff", 0]])}
<linearGradient id='m' gradientUnits='userSpaceOnUse' x1='6' y1='0' x2='8' y2='0'>${stops([[0, "#4a0b00", 0.42], [0.38, "#ff8a6a", 0.3], [0.55, "#4a0b00", 0], [1, "#4a0b00", 0.5]])}</linearGradient>
<linearGradient id='w' x1='0' y1='0' x2='0' y2='1'>${stops([[0, "#000"], [0.55, "#fff"], [1, "#fff"]])}</linearGradient><mask id='k'><rect x='6' y='3.4' width='2' height='6' fill='url(#w)'/></mask><clipPath id='q'><path d='${PROPELLER}'/></clipPath></defs>
<path d='${PROPELLER}' fill='url(#p)'/><g clip-path='url(#q)'><rect x='6' y='3.4' width='2' height='6' fill='url(#m)' mask='url(#k)'/><path d='${PROPELLER}' fill='none' stroke='url(#r)' stroke-width='.26'/><ellipse cx='2.7' cy='1.75' rx='1.5' ry='.28' transform='rotate(4 2.7 1.75)' fill='#fff' opacity='.6' filter='url(#u)'/></g>`);
const CAPS = [cap(false), cap(true)];
/** The same in paper, for a page where the lamp and its red are not on: the colour of the cards it stands on. */
const paper = (path: string, y1: number, y2: number, d: boolean) => drawn(`<defs>${down("b", y1, y2, d ? [[0, "#4a4a51"], [1, "#2a2a2f"]] : [[0, "#ffffff"], [1, "#d3d3d9"]])}</defs><path d='${path}' fill='url(#b)' stroke='${d ? "#5a5a62" : "#ffffff"}' stroke-width='.12'/>`);
const PAPER = [false, true].map((d) => ({ cap: paper(CAP, 8, 17, d), propeller: paper(PROPELLER, 1, 9, d) }));

/** The propeller turns a few times and comes to rest, and goes on turning while there is work (`busy`). Never where less motion is asked for. */
export function createBlade(busy: () => boolean): AnimatedValue {
  const v = createAnimatedValue(1);
  if (untracked(reduceMotion)) return v;
  void v.keyframes([0, 0.1, 0.21, 0.34, 0.49, 0.7, 1].map((offset, i) => ({ offset, value: i % 2 ? -1 : 1 })), { duration: 2800, delay: 250, easing: "easeInOut" });
  let was = false;
  effect(() => {
    const now = busy();
    if (now === was) return;
    was = now;
    if (now) void v.keyframes([1, -1, 1], { duration: 340, easing: "linear", iterations: "infinite" });
    else void v.timing(1, { duration: 200 });
  });
  return v;
}

/** `size` is the width of the logo's own drawing; the cap stands `17 / 21` down its height. */
export function BigCap(props: { size: number; blade?: AnimatedValue; paper?: boolean }) {
  const u = () => props.size / 22, box = () => ({ position: "absolute" as const, left: -u(), top: 0, width: BOX.w * u(), height: BOX.h * u() });
  return (
    <View testID="big-cap" accessibilityLabel="Noob" role="image" style={{ width: props.size, height: (props.size * 21) / 22, pointerEvents: "none" }}>
      <Image src={props.paper ? PAPER[Number(isDark())].cap : CAPS[Number(isDark())]} accessibilityLabel="" style={box()} />
      <View style={{ ...box(), transformOrigin: `${((7 - BOX.x) / BOX.w) * 100}% ${((9 - BOX.y) / BOX.h) * 100}%`, transform: [{ scaleX: props.blade ?? 1 }] }}>
        <Image src={props.paper ? PAPER[Number(isDark())].propeller : propeller} accessibilityLabel="" style={{ width: "100%", height: "100%" }} />
      </View>
    </View>
  );
}

const beam = (w: number, h: number, top: number, spread: [number, number], blur: number, all: Stop[]) => picture(`0 0 ${w} ${h}`, w / 2, h / 2,
  `<defs><linearGradient id='l' x1='0' y1='0' x2='0' y2='1'>${stops(all)}</linearGradient><filter id='s' filterUnits='userSpaceOnUse' x='${-w}' y='-300' width='${3 * w}' height='${h + 600}'><feGaussianBlur stdDeviation='${blur}'/></filter></defs><polygon points='${w / 2 - spread[0]},${top} ${w / 2 + spread[0]},${top} ${w / 2 + spread[1]},${h - blur * 2} ${w / 2 - spread[1]},${h - blur * 2}' fill='url(#l)' filter='url(#s)'/>`);
/** The room: brightest where the lamp hangs, darker towards the floor. An ellipse of a given size is more than `backgroundImage` can draw everywhere. */
const room = (cx: number, cy: number, rx: number, ry: number, all: Stop[]) => picture("0 0 100 100", 200, 200, `<defs><radialGradient id='o' gradientUnits='userSpaceOnUse' cx='0' cy='0' r='100' gradientTransform='translate(${cx} ${cy}) scale(${rx} ${ry})'>${stops(all)}</radialGradient></defs><rect width='100' height='100' fill='url(#o)'/>`);
const ROOMS = {
  phone: [room(50, 0, 1.2, 0.6, [[0, "#f3f3f6"], [0.52, "#e6e6eb"], [1, "#dddde4"]]), room(50, 0, 1.2, 0.46, [[0, "#29292d"], [0.46, "#141416"], [1, "#08080a"]])],
  window: [room(50, 34, 0.62, 0.74, [[0, "#fafafb"], [0.58, "#e9e9ee"], [1, "#d9d9e0"]]), room(50, 34, 0.6, 0.7, [[0, "#1d1d21"], [0.55, "#0c0c0e"], [1, "#050506"]])],
};
export const Room = (props: { wide: boolean }) => <Image src={ROOMS[props.wide ? "window" : "phone"][Number(isDark())]} accessibilityLabel="" style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0, width: "100%", height: "100%", objectFit: "fill", pointerEvents: "none" }} />;
const white = (k: number, all: [number, number][]): Stop[] => all.map(([at, a]) => [at, "#fff", a * k]);
/** The lamp above, and its pool of light on the floor at `floor`. `dim`: how much of it is on. */
export function Lamp(props: { floor: number; dim?: number }) {
  const k = () => props.dim ?? 1;
  const src = () => beam(510, props.floor + 98, -60, [51, 204], 26, isDark() ? [[0, "#fff", 0.24 * k()], [0.86, "#fff", 0.05 * k()], [1, "#fff", 0]] : white(k(), [[0, 1], [0.86, 0.45], [1, 0]]));
  return (
    <>
      <Image src={src()} accessibilityLabel="" style={{ position: "absolute", left: -60, right: -60, top: 0, height: props.floor + 98, objectFit: "fill", pointerEvents: "none" }} />
      <View style={{ position: "absolute", left: -20, right: -20, top: props.floor - 40, height: 104, pointerEvents: "none", backgroundImage: `radial-gradient(closest-side, rgba(255,255,255,${isDark() ? 0.2 : 1}), rgba(255,255,255,0))` }} />
    </>
  );
}
/** The same lamp over a window: a wide beam from above the cap. */
export const Beam = () => <Image src={beam(1000, 704, -190, [0, 300], 46, white(isDark() ? 0.11 : 1, [[0, 1], [0.5, 0.8], [1, 0]]))} accessibilityLabel="" style={{ position: "absolute", left: "50%", marginLeft: -612, top: 0, width: 1000, height: 704, objectFit: "fill", pointerEvents: "none" }} />;
