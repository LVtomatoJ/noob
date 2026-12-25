---
name: ui-acceptance
description: Use when UI or frontend work (a screen, page, component, visual design) was built or changed and has to be judged, finished or shown to the owner. Covers the data, states and sizes that get missed, and how to compare and show it.
---

# UI acceptance

Goal: the owner opens it once and finds nothing that a look at the running thing would have shown you.
Finished: you saw every changed screen run with realistic data, in the states and sizes the change can affect, next to
its reference, and the evidence is attached with the open gaps named.

How it should look is your judgement, together with what the owner has said before (`memory/taste.md`). This list holds
only what gets missed. Take the points the change can affect: a wording fix needs one picture, a new screen most of them.

## What gets missed
- **Real data.** Use the real shape and volume: the longest name, a long word or URL without spaces, mixed Chinese and
  Latin text, zero, one and hundreds of rows, a missing field, a negative and a very large number. Neat sample data hides
  every truncation and wrapping bug.
- **States.** First use with nothing in it, slow loading (delay the request on purpose), an error the user can get out
  of, no connection, no permission, and coming back to the screen: is the filter, the scroll position, the draft still there?
- **Width.** 320, 390, just below and just above each breakpoint, and desktop. The widest phone layout, right under the
  breakpoint, is the one nobody opened. Scroll to the very end: the last item must clear a fixed bar, and on a phone the open
  keyboard must not cover the field.
- **Dark and light.** Judge both. Hard-coded colours, shadows, pictures with a white background, charts and thin borders
  break in the one you did not develop in.
- **Keyboard.** Everything reachable with Tab, a visible focus ring, Escape closes, focus returns to where it was. Enter
  that confirms a Chinese, Japanese or Korean input method must not send the form.
- **Touch.** An action that appears only on hover does not exist on a phone. Targets are at least 44 px.
- **Contrast.** 4.5:1 for text, 3:1 for large text, icons and control borders. Secondary grey, placeholders and text on
  pictures are where it fails; compute it from the rendered colours.
- **Names.** One word per concept across screens, buttons, messages and docs. The same action does not appear twice on
  one screen under two names.
- **Other clients.** A feature that also exists on web, desktop or phone still matches there, or the difference is named.
- **Truth.** Take one number from the screen and find it in the source data. A correct API does not prove the screen, and
  a good picture does not prove the number.

## Compare
- Start from the owner's situation: their client, width, appearance, language and account state, as in their screenshot.
  A fix checked in another setting is how the same complaint comes back.
- Before and after with the same viewport, the same data and the same scroll position, in one picture. Against a given
  design, measure edges and gaps in pixels; the eye accepts 2 px that the owner does not.
- When a colour looks off, sample the pixel. It tells an opaque layer from a wrong token.
- Improve an existing screen where it is. A fix that arrives as a redesign gets sent back, even a good one. When the
  direction itself is open, working variants side by side settle it faster than rounds on one draft; the owner picks.

## Show
- Evidence belongs to one build. Retake it after the last commit, and say which commit and URL it shows and whether the data
  is real, from a test account or invented.
- A picture for layout, a short recording for an interaction, a link for how it feels. The browser-check skill has the commands.
- Take the shot after animations have ended. Judge the animation itself from a recording, and once with reduced motion.
- A desktop browser at phone width is not a phone. Say what you checked: browser, simulator or device. Return the missing one
  as a followup with `requires` (`ios`, `android`, `os:macos`, `os:windows`).
- On real accounts and live data only look. Anything that writes there is the policy's to decide, also "just to test".
- In a public pull request, pictures show invented data only.

A second opinion pays for a new screen or a redesign: give a fresh reader the pictures and the user's goal, nothing else,
and ask what they would do next and what confuses them. For spacing, wording or a bug fix it is waste.
