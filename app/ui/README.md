# app/ui: Noob's component layer

`app/ui` is the only place where controls, lists and pages get their look. The pages (`app/pages`, `app/settings`) compose these parts and pass data and behaviour; they set no colours, radii or type of their own. The rules behind the look are in [`DESIGN.md`](../../DESIGN.md).

## Rules

- Use a part from here. If none fits, extend one or add one here, in as few lines as possible. A part only one page needs lives beside that page.
- Colours come from `colors` and `tints`, surfaces from `raise soft well float slab key sheet` (`theme.ts`), sizes, corners and text styles from `tokens.ts`.
- A page is written once. The parts take a phone's sizes or a window's by themselves (`dense()`); a page asks `isWide()` only where its layout really differs.
- States are the same everywhere: hover brightens, a press gives a little, the keyboard's focus is `focusRing`, a text field's is `fieldFocus`, disabled is half strength.
- Everything that can be pressed has a role and a name, and at least 44 points on a phone.
- Icons are drawn from one set (`icons.tsx`).

## Parts

| Part | Use |
|---|---|
| `Screen` | The frame of a page: title, actions, foot. A phone's page under a floating bar, or a window's last column |
| `ListColumn`, `ListGroup`, `ListRow` | The middle column of a window |
| `Group`, `Row`, `Card`, `Para` | Rows on a card. `you` makes it the red one |
| `T`, `V`, `H` | Text in one of the text styles; a column, a row |
| `Panel` | What comes over a page: a sheet on a phone, a dialog in a window |
| `Note` | What just happened, with a way back |
| `Button`, `IconButton`, `BarButton` | `variant`: primary, secondary, ghost; `you`, `onYou`, `youLine` only for the owner's answers |
| `Input`, `SearchField`, `NumberField`, `CodeField`, `Switch`, `Segmented` | Fields and choices |
| `MenuPanel`, `MenuRow`, `MenuLabel`, `MenuSep`, `Tooltip` | Menus and hints |
| `Badge`, `Count`, `Kbd`, `TaskMark`, `Ring`, `Live` | A tag, a number, a key, a task's state, something that runs, the step it is at |
| `Big`, `Tries`, `Meter`, `Diff`, `Code`, `Say`, `Story` | A figure, tries that passed or failed, how full something is, changed lines, a command, what was said, what happened when |
| `TabBar`, `SidebarRow`, `Cap` | The shell's own |

## License

The theme, icons and helpers were first vendored from NSH (examples/nsh-gallery-ui, https://github.com/longbridge/nsh)
under the Apache License 2.0; see LICENSE-APACHE.
