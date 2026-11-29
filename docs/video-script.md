# Demo video script (3:00 or less)

Screen plus VoiceOver audio, captions burned in. The badge and counts are in the popup (there is no side panel in this build).

| Time | Picture | Audio |
|---|---|---|
| 0:00–0:20 | Black screen, then the bank toolbar | VoiceOver: "button… button… button." Narrator: "This is what a blind person hears on a lot of websites. Image tools like Glance describe pictures. Sayable names the controls you have to click, for screen readers and voice control, and on private pages nothing leaves your laptop." |
| 0:20–0:35 | WebAIM numbers on screen | "Confusing buttons and links are the number-three problem in WebAIM's survey of screen-reader users, ahead of missing alt text. Empty buttons are on 30% of home pages." |
| 0:35–1:10 | Turn on Sayable; popup badge "On this device only", note "This page has a password field." | VoiceOver tabs: "Download statement, button, suggested." "Settings, button, suggested." Narrator: "A rule named that one; Gemini Nano named that one, right here on the Mac." Popup counts: Built-in rules and On-device AI. |
| 1:10–1:40 | Voice Control on; "Show names on screen" switched on | The user says "Click Download statement." The PDF downloads. "Before, the only option was 'show numbers' and guessing." |
| 1:40–2:10 | Public shop page (hosted URL), carousel arrows | "On a public page, when the on-device model isn't sure, Sayable asks Gemini in the cloud through Firebase AI Logic." Badge "Used Google's cloud". Open "Sent to Google's cloud": the exact text. "This is everything that left the laptop." |
| 2:10–2:30 | Alt+Shift+N rename | "Every name is a suggestion. Fix one and your name always wins." |
| 2:30–2:50 | Architecture card: ladder 1–5, the gate code at `src/offscreen/ai.ts:81` | "Rules first, then on-device, then cloud for public pages only. A manual check stops private pages from ever reaching the cloud, even when the model is missing." |
| 2:50–3:00 | Logo, repo URL | "Sayable. Not an overlay: you install it, you control it, it only fills blanks." |

Before recording: the demo pages must be on a public URL for the cloud segment (on `localhost` they are private by design), and Nano must be downloaded.
