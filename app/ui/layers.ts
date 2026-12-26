// What is on top: the dialogs, sheets and system alerts on screen, newest last. Escape is the top one's: what is under it stands back.
import { cleanup, effect, platform, signal, untracked } from "nsh";
import { AlertDialog } from "nsh/base";
import { touch } from "./tokens";

type Layer = {
  /** Closes it where NSH does not (`appCloses`); a system alert has none. */
  close?: () => void;
  appCloses: boolean;
};
export const layers = signal<Layer[]>([]);
/** Menus open now (`MenuPanel` counts itself): NSH closes them, but a key of the page would act on what is behind one. */
export const menus = signal(0);
/** Puts a layer on top; the result takes it away. */
function addLayer(layer: Layer) {
  layers.set([...untracked(layers), layer]);
  return () => layers.set(untracked(layers).filter((l) => l !== layer));
}
/**
 * Tells Escape about a `Dialog` or `Sheet`. NSH closes the newest one itself (with `closeOnEscape={false}` it asks, by
 * `onCancel`), but not on a hardware keyboard on Android, nor, before NSH 0.11, on Windows while one of its fields has the
 * focus (`fields`): there the app does. The result says whether it is the one on top.
 */
export function dialogLayer(open: () => boolean, close: () => void, fields = false): () => boolean {
  const layer: Layer = { close: () => untracked(close), appCloses: touch || (fields && platform.os === "windows") };
  effect(() => { if (open()) cleanup(addLayer(layer)); });
  return () => layers().at(-1) === layer;
}
/** `AlertDialog.show`, on top of the layers while it shows. */
export const showAlert: typeof AlertDialog.show = async (options) => {
  const done = addLayer({ appCloses: false });
  try {
    return await AlertDialog.show(options);
  } finally {
    done();
  }
};
