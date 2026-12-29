import { mount, View } from "nsh";
import { createSettingsToast, SettingsToast } from "./settings-toast";
import { Button } from "./ui";

function App() {
  const toast = createSettingsToast();
  return (
    // centred: a phone's toast covers the top of the screen, a window's the bottom right
    <View style={{ flex: 1, padding: 24, gap: 8, justifyContent: "center" }}>
      <Button testID="ok" label="Save" onPress={() => toast.show("Saved")} />
      <Button testID="fail" label="Fail" onPress={() => toast.show("The page was not saved.", "danger")} />
      <SettingsToast state={toast} />
    </View>
  );
}
mount(App);
