# Hintio audit suite

Run it before every release. It checks the whole app the way customers use it, from the
code up to the real window hearing a question through the speakers.

```
npm run audit             # everything (about 12 minutes; the window opens and audio plays)
npm run audit:offline     # no network, no AI, no windows (about 9 minutes)
npm run audit:full        # everything, plus every accent, noise type and language
```

Options (after `npm run audit --`):

| Option | What it does |
| --- | --- |
| `--only=ui,app` | run just these stages |
| `--skip=app` | run all but these |
| `--offline` | only the stages that need no network: static, ui, runtime-offline |
| `--no-sound` | app stage without playing questions out loud (speaker check is skipped) |
| `--full-speech` | all 13 spoken questions and 7 languages against the live services |
| `--verbose` | print every stage's raw output |

Each run writes `out/audit/<date-time>/report.md` (and `report.json`), plus one app log per
stage and screenshots. The command exits with 1 if anything failed. **Notes** in the report are
things worth knowing that are not failures (slow answers, a shortcut another app holds, a
known issue). They are listed with every run so they stay visible.

## Stages

| Stage | What it proves | Needs |
| --- | --- | --- |
| `static` | Every file parses; all unit tests pass; every window/main-process message is wired both ways (nothing sent that nobody handles); no high or critical npm advisories; version numbers agree | nothing |
| `ui` | The real screens in a headless browser: first launch, consent, wrong/missing/valid key, answers rendering (and script injection blocked), previous/next, typed questions, ending a session, resume import (DOCX, PDF), **every button, toggle, field and dropdown on every screen** clicked without errors, small and large window sizes, update-required screen, delete local data | nothing |
| `runtime-offline` | The real session engine against a local fake gateway with real spoken audio: silence, noise, speech service busy/failing/hanging/empty, answer service busy/failing/hanging/**stalling mid-answer**/garbage/huge, questions during an answer, typed questions during an answer, screenshots, F9 capture, both audio modes, wrong key, no network, 20 questions in a row (memory and speed) | nothing |
| `gateway-live` | The live gateway with the QA key: session start is not double-charged on retry; 12 hostile or broken requests refused with the right code and no internals leaked; speech in Indian, US and noisy English; Hindi, Tamil and Mandarin; a streamed answer; a screenshot answer; parallel speech; a closed session stays closed | QA key |
| `runtime-live` | The real session engine with live speech and answers: spoken questions streamed in real time (a question with pauses must come back as one answer), a typed question, a screenshot of a coding problem | QA key |
| `app` | The real Electron app in a throwaway profile: one window, on top, hidden from screen capture; all 19 shortcuts registered; onboarding; wrong key; QA key with Enter; **two questions played through the speakers and answered**; typed question; Ctrl+Enter reads a coding problem shown full screen; hide/show, move, previous/next, click-through, scroll; end session releases F9; no errors; quit; relaunch remembers consent and key; microphone-only session hears a question from a test audio file | QA key, a free PC for ~3 minutes, speakers not muted |

Live stages are skipped (not failed) when no QA key is present.

## The QA key

The live stages use a dedicated key, never a customer's. It was made on 2026-12-15, is labelled
`qa:audit-suite-2026-12-15`, expires on 2027-03-15 and allows 300 sessions. A normal full run
uses about 4.

- It is read from `HINTIO_QA_KEY`, else the file named by `HINTIO_QA_KEY_FILE`, else
  `~/.hintio-audit/qa-key.txt` (outside the repo, never commit it).
- The `gateway-live` stage reports the sessions left and adds a note below 30.
- To revoke it: in Supabase SQL,
  `update access_tokens set is_active = false where label = 'qa:audit-suite-2026-12-15';`
- To replace it, create a new managed token the same way (label `qa:...`, `plan_type: paid_qa`),
  save it to the file above, and revoke the old one.

## Speech allowance

Live speech uses the same free daily allowance customers use (Groq first, then Cloudflare). A normal
run sends about 15 pieces of speech; `--full-speech` sends about 35. Avoid running the full set
repeatedly on a day customers are active.

## Adding a check

Each stage is `audit/stages/<id>.js` exporting `run(audit, ctx)`. Add a check with
`await audit.check('what a customer would notice if it broke', async () => { ... })`; throw to fail,
return a short detail string to show. Use `audit.finding(text)` for a note and
`audit.metric(name, ms)` for a timing. Spoken questions live in `audit/fixtures/questions.js`
(text, voice, pauses, background noise); clips are rendered once with edge-tts and cached in
`audit/.cache/`.

## Requirements

Windows, Node 20+, `python -m edge_tts` (falls back to Windows voices), ffmpeg on PATH, and the
repo's dev dependencies. The headless stages use an installed Playwright Chromium, or Microsoft
Edge if none is installed. Nothing is downloaded.
