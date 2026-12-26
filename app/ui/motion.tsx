import { type AnimatedValue, createAnimatedValue, effect, reduceMotion, View } from "nsh";
import { alpha, colors, isDark, motion } from "./theme";

/**
 * An animated value that springs to `target` each time it changes (a control's state: 1 while on, 0 while off),
 * natively. With reduced motion it lands at once. For discrete changes only: what the pointer drives is set directly.
 */
export function follow(target: () => number, spring: { stiffness: number; damping: number } = motion.control): AnimatedValue {
  const v = createAnimatedValue(target());
  let shown = target();
  effect(() => {
    const next = target();
    if (next === shown) return;
    shown = next;
    if (reduceMotion()) v.set(next);
    else v.spring(next, spring);
  });
  return v;
}

/** Work going on: an open ring that turns. */
export function Spinner(props: { size: number; tint: string }) {
  return (
    <View style={{ width: props.size, height: props.size, borderRadius: props.size / 2, borderWidth: Math.max(1.5, props.size / 9), borderColor: alpha(props.tint, isDark() ? 0.2 : 0.16), borderTopColor: props.tint,
      animationName: "spin", animationDuration: 1100, animationTimingFunction: "linear", animationIterationCount: "infinite" }} />
  );
}
/** The mark of a task that runs. */
export const Ring = (props: { size?: number; tint?: string }) => <Spinner size={props.size ?? 20} tint={props.tint ?? colors.text} />;
