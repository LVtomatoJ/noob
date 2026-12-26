// What a file drag over the window shows: the whole window becomes the target, saying what the drop will do.
import { View } from "nsh";
import { imageType } from "./hub";
import { L } from "./i18n";
import { alpha, colors, corner, Icon, T } from "./ui";

export function DropTarget(props: { files: string[] }) {
  const names = () => props.files.map((u) => { const n = u.split(/[\\/]/).pop() ?? ""; try { return decodeURIComponent(n); } catch { return n; } });
  const images = () => names().filter((n) => imageType(undefined, n)).length;
  const detail = () => {
    const n = names().length;
    if (n === 0) return L("Images are added to the message", "图片会添加到消息中");
    if (images() === 0) return L("Only images can be sent", "只能发送图片");
    if (images() < n) return L(`${images()} of ${n} files are images`, `${n} 个文件中有 ${images()} 张图片`);
    return n === 1 ? names()[0] : L(`${n} images`, `${n} 张图片`);
  };
  const ok = () => names().length === 0 || images() > 0;
  return (
    <View testID="drop-target" style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, padding: 12, pointerEvents: "none", backgroundColor: alpha(colors.window, 0.9) }}>
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 6, borderRadius: corner.dialog, borderCurve: "continuous", borderWidth: 2, borderStyle: "dashed", borderColor: ok() ? colors.text : colors.faint }}>
        <Icon name="image" size={34} weight={1.6} tint={ok() ? colors.text : colors.muted} />
        <T t="title3">{ok() ? L("Drop to attach", "松开以添加附件") : L("Not an image", "不是图片")}</T>
        <T testID="drop-detail" t="subh" c={colors.muted} lines={1} style={{ maxWidth: 360 }}>{detail()}</T>
      </View>
    </View>
  );
}
