// What a file drag over the window shows: the whole window becomes the target, saying what the drop will do.
import { View } from "nsh";
import { imageType, textDocName } from "./hub";
import { L } from "./i18n";
import { alpha, colors, corner, Icon, T } from "./ui";

export function DropTarget(props: { files: string[] }) {
  const names = () => props.files.map((u) => { const n = u.split(/[\\/]/).pop() ?? ""; try { return decodeURIComponent(n); } catch { return n; } });
  const usable = () => names().filter((n) => imageType(undefined, n) || textDocName(undefined, n)).length;
  const detail = () => {
    const n = names().length;
    if (n === 0) return L("Images and text files go with the message", "图片和文本文件会随消息一起发出");
    if (usable() === 0) return L("Only images and text files can be sent", "只能发送图片和文本文件");
    if (usable() < n) return L(`${usable()} of ${n} files can be sent`, `${n} 个文件里有 ${usable()} 个能发送`);
    return n === 1 ? names()[0] : L(`${n} files`, `${n} 个文件`);
  };
  const ok = () => names().length === 0 || usable() > 0;
  return (
    <View testID="drop-target" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, padding: 12, pointerEvents: "none", backgroundColor: alpha(colors.window, 0.9) }}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6, borderRadius: corner.dialog, borderCurve: "continuous", borderWidth: 2, borderStyle: "dashed", borderColor: ok() ? colors.text : colors.faint }}>
        <Icon name="image" size={34} weight={1.6} tint={ok() ? colors.text : colors.muted} />
        <T t="title3">{ok() ? L("Drop to attach", "松开以添加附件") : L("This cannot be sent", "这种文件发不了")}</T>
        <T testID="drop-detail" t="subh" c={colors.muted} lines={1} style={{ maxWidth: 360 }}>{detail()}</T>
      </View>
    </View>
  );
}
