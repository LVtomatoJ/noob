// What a toast says of a failure. The saved ones are covered with the settings.
import { expect, open, test } from "nsh/test";

for (const platform of ["ios", "macos"] as const) {
  test(`${platform}: a failure does not look like a success and is still there when a success would have gone`, async () => {
    const app = await open("./settings-toast.fixture.tsx", { platform, width: platform === "ios" ? 390 : 900, height: 700 });
    await app.press("id:fail");
    await app.waitFor("id:settings-toast-failed");
    expect(app.shows("id:settings-toast-ok")).toBe(false);
    await app.wait(4000);
    expect(app.shows("id:settings-toast >> text:The page was not saved.")).toBe(true);

    // the next result takes its place, with its own look and its own shorter time
    await app.press("id:ok");
    await app.waitFor("id:settings-toast-ok");
    expect(app.shows("id:settings-toast-failed")).toBe(false);
    await app.wait(4000);
    expect(app.shows("id:settings-toast")).toBe(false);
  });
}

test("a failure can be put away early: swiped up on a phone, closed in a window", async () => {
  const phone = await open("./settings-toast.fixture.tsx", { platform: "ios", width: 390, height: 700 });
  await phone.press("id:fail");
  await phone.waitFor("id:settings-toast-failed");
  await phone.wait(500);
  await phone.drag("The page was not saved.", { x: 0, y: -60 });
  await phone.wait(1000);
  expect(phone.shows("id:settings-toast")).toBe(false);

  const desk = await open("./settings-toast.fixture.tsx", { platform: "macos", width: 900, height: 700 });
  await desk.press("id:fail");
  await desk.press("id:settings-toast-close");
  await desk.wait(1000);
  expect(desk.shows("id:settings-toast")).toBe(false);
});
