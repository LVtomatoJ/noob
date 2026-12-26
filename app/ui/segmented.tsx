import { Text } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { colors, thumb, well } from "./theme";
import { touch } from "./tokens";

/** Segments in a sunken track with a raised thumb that springs to the chosen one. On a touch screen, or with `fill`, they share the row equally. */
export function Segmented<T extends string>(props: {
  options: readonly { value: T; label: string; count?: number; testID?: string }[];
  value: T;
  onChange: (value: T) => void;
  fill?: boolean;
  label?: string;
}) {
  const spread = touch || !!props.fill;
  const inset = 2, height = touch ? 44 : 30, corner = touch ? 18 : 9;
  return (
    <Tabs
      accessibilityLabel={props.label}
      style={{ height, flexDirection: "row", alignSelf: spread ? "stretch" : "flex-start", padding: inset, borderRadius: corner, borderCurve: "continuous", ...well() }}
      indicatorStyle={{ top: inset, bottom: inset, borderRadius: corner - inset, borderCurve: "continuous", ...thumb() }}
    >
      <Each of={props.options}>
        {(option) => (
          <Tab
            testID={option().testID}
            selected={props.value === option().value}
            onPress={() => { if (option().value !== props.value) props.onChange(option().value); }}
            style={{ ...(spread ? { flex: 1, paddingHorizontal: 6 } : { paddingHorizontal: 12 }), flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5 }}
          >
            <Text style={{ numberOfLines: 1, fontSize: touch ? 15 : 13, lineHeight: 20, fontWeight: props.value === option().value ? "600" : "500", color: colors.text }}>{option().label}</Text>
            <If when={option().count !== undefined}>
              <Text style={{ fontSize: touch ? 13 : 12, lineHeight: 20, color: colors.muted, fontVariant: ["tabular-nums"] }}>{option().count}</Text>
            </If>
          </Tab>
        )}
      </Each>
    </Tabs>
  );
}
