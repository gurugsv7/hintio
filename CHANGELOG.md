# Changelog

## 1.0.21 — 2026-12-16

- An answer that stops arriving no longer freezes the session. Hintio gives up after 20 seconds (90 seconds for a screenshot), says so, and keeps listening.
- A question typed while an answer is still coming is answered next instead of being dropped.
- One garbled piece of an answer no longer cuts off the rest of it.
- When an answer failed and the speaker kept talking, the retry could replace the answer to the previous question. Each question now keeps its own answer.
- Mandarin speech is now transcribed. Before, it never was.
- A wrong access key now says the key isn't valid, instead of "usage limit reached" with an Upgrade button. A lost connection now says that too.
- Press Enter in the access key field to start the session.
- The domain field no longer silently drops text past 200 characters.
- Error reports: while usage analytics is on, Hintio tells us when something fails (a crash, a failed answer, speech or screen capture), so we can fix it quickly and help you. Reports never include transcripts, answers, screenshots, audio, resumes or keys. Turn them off with analytics in Settings → Privacy & Data.

## 1.0.20 — 2026-12-15

- Fixed answers getting stuck in 1.0.19. With background sound from a call or a video, Hintio thought someone was still talking and held every answer for up to 20 seconds, and a greeting such as "Hi, how are you?" got its own answer that later questions were folded into. Hintio now tells steady background sound apart from speech, never waits more than a few seconds past a pause, and doesn't answer greetings on their own.
- Hintio waits until the speaker has actually finished: about a second after a clear question, longer when the sentence trails off ("Can you walk me through…"). A long sales pitch or a multi-part question is answered once, as a whole.
- What is said before a question stays with it ("You used Kafka for the pipeline… why not RabbitMQ?"), and details added right after a question ("Assume ten million users") update the answer in the same window.
- New capture key, F9: press it when a question starts and again when it ends, and Hintio answers exactly what was said in between, straight away. F9 is only taken while a session is running, and can be changed in Settings.
- Requests such as "I want your view on…", "I'd love your thoughts", "Sell me this pen" and "I was wondering…" are now answered. "Hello? Can you hear me?" and small talk are not.
- In meeting, sales and other call modes, answers are written as your reply: they no longer repeat the question back to you or invent figures nobody mentioned.
- If the speech service is busy, the status bar now says so instead of staying on "Listening...", and one slow transcription no longer holds up the rest.
- "Both" audio mode now mixes your microphone with the call audio instead of interleaving them, which garbled speech whenever the microphone picked up sound.
- Typed answers no longer end with a practice question nobody asked for.

## 1.0.19 — 2026-12-14

- Spoken questions are answered once, in full. Hintio now waits until the speaker has finished (about half a second after a complete sentence, longer after one that trails off) instead of answering each fragment, so you no longer see a half answer that is rewritten moments later.
- Openings such as "So in your last project," are kept and joined to the rest of the question instead of being thrown away.
- Fixed a bug that silently dropped the first part of a question when its transcription came back after a later part.
- Exam Prep, meeting and other non-interview answers may be up to about twice as long before they are cut off, so detailed answers are no longer stopped mid-sentence.

## 1.0.18 — 2026-12-14

- Instructions in AI Context now apply to every answer: spoken questions, typed questions and screenshots. Before, screenshot and spoken answers ignored requests such as "explain the code" or "draw a diagram for infra questions". Asked-for diagrams appear as a small text diagram, and requests for longer, paragraph-style answers are followed too.
- The background code check no longer strips the explanation from a code answer.
- A long AI Context together with a resume no longer stops the session from starting. The resume is shortened to fit instead.
- Screenshot answers now use the language and field set for the session, and never translate code.

## 1.0.17 — 2026-12-14

- Fixed Ctrl+Shift+Space (focus the text box) and Ctrl+Alt+Enter (send), which did nothing during a session.
- Onboarding and the Start screen remind you to tell the other people on the call and get their consent where the law requires it.
- Removed code the managed service no longer uses: the Gemini, Azure, cloud-websocket and local (Ollama/Whisper) paths, the Telegram debug bot, voice calibration and the old bring-your-own-key settings. About 4,000 lines and 100 npm packages are gone, installed builds no longer read a `.env` file, and startup no longer runs about 20 `reg.exe` checks for old GSV/Cheating Daddy uninstall entries.
- The Windows package no longer bundles the ONNX runtime or copies Visual C++ DLLs, so it is much smaller.

## 1.0.16 — 2026-12-14

- Developer mode: tap "Toggle Visibility" in either Keyboard Shortcuts list seven times. It adds a Developer section at the bottom of Settings with a switch that shows Hintio in screen shares, recordings and screenshots (off again at every restart, with a "Visible on screen share" badge while on), app and system details, and a button to open the data folder.
- The installer no longer shows Squirrel's pale green loading animation, and the Setup.exe file carries the Hintio icon.

## 1.0.15 — 2026-12-14

- Answers no longer show internal `===CODE_ISSUE===` markers while loading or in History.
- "Exam Assistant" is now "Exam Prep": it explains the method and offers a practice question.
- Free trial sessions are 10 minutes, matching the server.

## Paid access lifecycle — 2026-11-10

- Deploy atomic captured-payment provisioning for licenses, hashed app tokens and provider metadata.
- Add idempotent renewal/refund handling, preserve keys and paid periods, and retain expired token identity.
- Fix yearly checkout at INR 14,000 for 365 prepaid days; retain monthly INR 2,049 recurring pricing.
- Add authenticated billing management, end-of-cycle cancellation confirmation and payment-proof recovery.
- Resolve company speech configuration for paid keys, validate providers before credit consumption and cap active-session metadata at paid expiry.
- Prevent stale purchase intents during billing sign-in and duplicate active monthly purchases.
- Live webhook setup is prepared but deferred by the owner; automatic event delivery remains unverified.

## Microsoft Store preparation — local, not submitted

- Encrypt Store records with AES-256-GCM and a Windows-protected key; fail closed without erasing corrupt records.
- Require cloud consent before session initialization and support live withdrawal.
- Add AI disclosure, reporting/feedback email drafts and provider safety instructions.
- Restore ordinary taskbar/minimize behavior; remove aggressive window reassertion and silent erase shortcuts.
- Stop separate microphone tracks and close their audio context on capture shutdown; add a regression test.
- Test actual PDF/DOCX imports, fix small-PDF parsing, remove remote fonts and tighten script CSP.
- Update production dependencies and prepare Store listing evidence with explicit release gates.

- Add an unsigned x64 MSIX build with strict Partner Center identity validation and separate validation artifacts.
- Route Store updates to Microsoft Store and exclude the EXE release policy from Store sessions.
- Use package-specific writable settings/history storage and leave legacy EXE data untouched.
- Add cloud-data disclosure and affirmative consent to first-run onboarding; correct unsupported invisibility claims.
- Update Electron from 30.5.1 to 45.2.3; installed runtime and capture verification remain pending Store signing.
- Verify package contents, source correspondence, runtime dependencies, and absence of development/private files.

## 1.0.5 — staged locally, not published

- Add an Updates screen with optional and required version states.
- Replace network-dependent icon labels throughout the UI with shared offline SVG icons.
- Open the official installer in the browser; remove native in-app download, installation, and automatic restart actions.
- Gate unsupported versions before session credit consumption.
- Prepare the manual Windows installer with SHA-256 checksums.
- Share fail-fast signing configuration between app packaging and the installer.
- Cache required-version policy, support retries, and keep update controls visible in small windows.

## 1.0.4 — provider routing fix

- Updated the managed resolver to return configured OpenAI credentials and non-secret configuration diagnostics. An OpenAI server secret is required.
- Keep GPT sessions on OpenAI instead of silently selecting Gemini when credentials are absent or a request fails.
- Honor key cooldowns and distinguish quota/billing failures from temporary request limits.
- Add provider-routing and resolver regression tests.

## 1.0.3 — 2026-11-10

- Packaged the maintained desktop support and privacy updates as a distinct Windows release.
- Updated the website Windows download to the versioned 1.0.3 installer.
- Kept the previous installer available for rollback.

## 2026-11-10

### Desktop 1.0.2 installer refresh

- Updated support to admin@builtbygsv.in and +91 8438365095.
- Added Help & Contact actions for email, WhatsApp, and copying the phone number.
- Updated expired-access support links.
- Explained capture, provider processing, local records, and the limits of local deletion.
- Added explicit confirmation for restoring settings and deleting local data.
- Published the refreshed Windows installer under the existing v1.0.2 release.

The release tag remains the original source snapshot. The `desktop` branch records the subsequent contact and privacy source updates.

### Website

- Added a dedicated Contact page and clearer public privacy and data information.
- Connected direct support links across product pages.
- Updated the Windows download to the refreshed installer.

### Repository documentation

- Replaced the website-only introduction with a product overview and branch guide.
- Added privacy, support, security-reporting, and contributing references.
- Separated website operations from first-time product and developer setup.

Dates describe recorded project work; they do not imply that live payment or provider integrations were retested for this documentation update.
