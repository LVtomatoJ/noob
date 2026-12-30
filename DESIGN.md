# Noob design rules

How Noob looks and why. [`app/ui/README.md`](app/ui/README.md) covers the component layer: which part to use for what. When a change here and the code disagree, fix one of them in the same change.

## One light, one colour

- The surfaces are calm and lit from above: a card is a little lighter at its top edge and casts a soft shadow, a field is sunk in. `raise`, `soft`, `well`, `float`, `slab`, `key` and `sheet` in `app/ui/theme.ts` are all the surfaces there are.
- **Red means one thing: it is the owner's turn.** A decision, a proposal, a change to a skill, a sign-in. Nothing else is red: errors are amber, a deletion is asked about in words, unread counts are neutral. Whoever sees red knows there is something to answer; whoever sees none knows there is not.
- The main action of a screen is the black key (white in the dark). At most one per screen, and none where there is a red answer.
- What an agent drew under its words (`app/blocks-view.tsx`) keeps plain colours because the claims are the agent's. No line of text says so.
- A drawing of a system or of steps is something to look at: nothing in it moves or can be pressed, the text's own black marks where it leads, and its label says all of it in words. `app/arch.ts` places a system's parts, so that no line runs behind a part and no word is lost at any width.
- Green and red as added and removed appear only in a diff.

## Words first

- A page's title says the state in words where it can ("3 waiting for you"), and names the page otherwise.
- Every screen has one large thing: the state, a figure, a comparison. A screen where everything has one size has no hierarchy.
- Short, plain, active words, in English and Chinese. A button says what happens and keeps its name through the flow. No slogans, no explanation of how the app is built.
- No avatars, no staff, no emoji, no coloured dot where a word does it. There is one agent, so nothing says who did it.

## Places

- A window puts Today, Automations and Chat first. Projects have one section for shortcuts and the full directory. Skills, Knowledge and Machines follow under Noob. Settings come last.
- **A phone** has four tabs and, beside them, the key that hands over a job. Everything else is a page on top with a way back.
- **A window** starts with the sidebar and a workspace. Today keeps its task list in place and opens details to the right. A project opens straight from the sidebar, whose shortcuts give way to the searchable directory when All projects is open. Automations, Skills, Knowledge and Settings keep their lists beside the selection. Machines uses the whole workspace. The sidebar folds to its icons below 1024 points.
- Today groups tasks by status with one list on screen. On desktop, decisions, problems and the next automations sit beside the work. On a narrow tablet, decisions and problems come first and automations follow the tasks. New questions leave the overview in place. In the overview, red marks the waiting count and recommended action. With a detail open, decisions and problems stay within reach below the list and scroll independently. Only the detail offers answers. Commands belong to task details.
- The field above the tasks is a shortcut to Chat. Both places show the same draft, attachments, reply and answering model. Sending from Today opens Chat at the new message. The field inside a task belongs to that task alone.
- Handing over a job and searching are possible from everywhere (`Cmd+N`, `Cmd+K`), as is every answer (the number keys).

## Type

- One family, Noob Sans, carried by the app (`app/fonts/`, its licence beside it): Allo for Latin, LXGW 975 Yuan for Chinese, in three weights. The web client loads the same files. A character it lacks falls back to the system's font.
- Sizes come only from the text styles in `app/ui/tokens.ts` (`T t="…"`), each with a size for a phone and a smaller one for a window's columns. Figures that change have one width (`num`).
- A phone keeps text fields at 16 points or more, under which iOS zooms a focused field.

## Shapes

- A button is a pill. What holds rows has soft corners, larger on a phone. The ladder is `corner` in `tokens.ts`.
- Controls line up: one height per size, on a phone never less than 44 points to touch.
- On an iPhone with iOS 26 or later the floating parts (bars, the tab bar, menus) are the system's Liquid Glass; elsewhere they are a nearly opaque surface with a blur. Nothing see-through lies over text without a blur.
- The window is opaque. No page depends on what is behind it.

## Movement

- Things that are happening move: a turning ring, a step whose words breathe. Nothing else moves by itself, except the propeller when the sign-in page opens.
- What the system asks for as "less movement" is respected everywhere.
- A trend's rule, label and value follow the pointer, a sideways drag or the arrow keys together, instantly even with reduced motion. A vertical swipe scrolls the page.
- In Automations the time ruler follows a horizontal drag. A tap or release settles on a start with the `move` spring, instantly with reduced motion. Each stop has the same room, even a minute apart. The time, count and rows change together at the stop. Only live runs get the ring and breathing step. The usual row press, hover and keyboard focus apply.
- The model picker opens and closes with the usual phone sheet or window dialog. The trigger, provider buttons, rows and stars use the same press, hover and keyboard focus as other controls. A filter or search updates the list in place and returns it to the top. The check marks the current model. Starring a model changes only the star and the Favorites list. Reduced motion skips the transitions.

### Desktop navigation

- Opening a task narrows the work area as the detail opens on the right. The composer, status selector and rows keep their order and scroll position. The selected row stays in view. Back gives the space back to Today. The width change uses `duration.settle` and skips travel with reduced motion. Switching rows updates the selection and detail immediately. Nested pages use the system back gesture. The status selector uses the standard Segmented spring.
- Sidebar shortcuts, task rows and project actions share the usual press and hover feedback (`duration.quick`) and immediate keyboard focus. Project menus use `menuEnter`. Pinning, reordering and folding replace rows immediately. Reduced motion keeps the selection and focus without travel.
- In a window, the activity log opens and closes immediately below its row. The row keeps its place and uses the standard hover, press and keyboard focus. The chevron changes with the log, including with reduced motion.
- Long automation instructions scroll as text with the rest of the page. The pencil uses the standard hover, press and focus feedback. Editing, saving and discarding switch the text and field in place without animation.

### Task assignment and advanced settings

- Rows, menus, steppers and buttons reuse the usual hover and press feedback (`duration.quick`) and immediate keyboard focus. The assignment sheet follows a swipe and settles with the system sheet. A machine menu uses `menuEnter` and closes on selection or dismissal.
- The selected tab moves with `Segmented` and switches use `motion.move`. Navigation and the save notice use the existing settings transitions. With reduced motion, change selection, show the destination and dismiss surfaces without travel.
- Capacity, reasons, edit fields, errors and saving labels change in place in both modes. The user needs stable controls while typing and comparing machines. No new progress animation or drag gesture.

## The mark

- A cap with a propeller, the beginner's hat: the app icon without its tile. It is drawn on an 18 unit grid, one unit per pixel at its smallest size, so its straight edges stay sharp there.
- The drawings are `app/logo/*.svg` and `app/tray.svg` (one colour, for the menu bar). `scripts/make-icons.sh` makes every icon file from them: change a drawing and run it, never edit a PNG.
- The propeller is red, the cap ink on a light appearance and white on a dark one. As a plain icon it has one colour.

## Appearance

- Auto, Light or Dark. Auto follows the system as it switches and stores nothing.

## Checking a change

- Look at it on a phone and in a window, in both appearances and both languages, with nothing to show, with too much to show, while it loads and when loading failed.
- A picture says more than the code: compare it with the page beside it.
