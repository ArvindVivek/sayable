# Research

Summary of the research behind Sayable. The full notes, with every source, are in the planning repo (`buildhybridai-2026/docs/entries/b-sayable.md`). Tags: **verified** means a page, doc, or source was read; **inferred** means judgment or memory.

## The problem

- WebAIM Screen Reader User Survey #10 (1,539 respondents): "confusing links or buttons" is the **#3** problem; missing or bad alt text is #6 (verified).
- WebAIM Million 2026: empty buttons on **30.6%** of home pages, empty links on **46.3%**, missing form labels on **51%** (verified).
- With no accessible name, a screen reader announces only the role: NVDA says "unlabeled graphic", JAWS says "unlabeled button" (verified).
- Voice-control users click by saying a control's name (WCAG 2.5.3). For icon-only controls their only fallback is "Show numbers" and guessing (verified).
- Screen readers do not fix this: NVDA has no AI labeling in core, and JAWS and VoiceOver custom labels are typed by hand (verified for NVDA, inferred for the others).
- Audience: 52.3% of survey respondents use Chrome and 86.1% use Windows. NVDA and JAWS read `aria-label` the same way VoiceOver does (inferred, standard behavior).

## The field

| Product | What it does | Gap Sayable fills |
|---|---|---|
| Glance (this hackathon) | Describes images, writes `alt`, on-device on private pages | Pictures, not controls; no voice-control story |
| Chrome "Get image descriptions" | Cloud image descriptions | Images only, cloud only |
| Belly Button | `aria-label` for social links | Social icons only, rule-based |
| INKLU, AccessFix, axe, ARIA DevTools | Developer scanners and code fixes | Report to site owners; do not label the page live for the user |
| accessiBe, UserWay, AudioEye | Site-owner overlays | Opposed by blind users; see "Not an overlay" in the README |
| iOS VoiceOver Screen Recognition | On-device ML labels in iOS apps | Not on desktop web; proof the idea works |

## Platform facts that shaped the design

- **Firebase AI Logic hybrid inference** offers `PREFER_ON_DEVICE`, `ONLY_ON_DEVICE`, `ONLY_IN_CLOUD`, and `PREFER_IN_CLOUD`, and reports `inferenceSource` per response (verified).
- **SDK issue #10635:** `ONLY_ON_DEVICE` can fall through to the cloud when the on-device model is missing. Sayable gates private pages manually on `'LanguageModel' in self` plus `availability() === 'available'`, and reads `inferenceSource` as a tripwire (verified issue).
- **App Check in MV3:** reCAPTCHA cannot load in extension pages, so the debug provider is used, with the token kept out of the repo (verified).
- **Gemini Nano** needs Chrome 138 or later and a one-time model download that needs a user click (verified).
- **Offscreen documents** have `chrome.runtime` but not `chrome.storage`, so the service worker owns all storage (verified in build).

## Open questions (not checked yet)

- Does `LanguageModel` exist in the offscreen document on the owner's machine? If not, AI moves to a side panel.
- Does VoiceOver read `aria-description` as "suggested", and do Voice Control's "Show names" and "Click X" use the injected `aria-label` in Chrome?
- How well does Nano name 24 px icons from a picture?
