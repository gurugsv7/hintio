# Hintio Store reviewer notes — 1.0.17 candidate

Do not submit the validation package. Microsoft business verification and a reserved identity are still required. Supply a temporary working reviewer license privately in Partner Center; never commit tokens or provider keys.

Hintio is a live assistant for client meetings, board meetings and sales calls. Interview and exam modes are for practice and revision.

**The Hintio window is excluded from screen capture by design**, so screenshots and screen recordings of it come out blank. To capture it for review, turn on developer mode: open Settings, click "Toggle Visibility" in the Keyboard Shortcuts list seven times, then turn on "Show Hintio in screen shares" in the Developer section at the bottom of Settings. An amber "Visible on screen share" badge shows while it is on, and it resets to hidden when Hintio restarts.

1. Install the Store-identified x64 package with Windows security settings enabled.
2. Read onboarding, including the reminder to get consent from other people on the call, accept cloud processing and enter the supplied reviewer license.
3. Test speaker, microphone, combined and no-audio modes with synthetic content you are allowed to use. Stopping the session or withdrawing consent stops capture.
4. Import synthetic PDF/DOCX context; test answers, screenshot analysis, the AI disclosure, the report-email draft, history and export.
5. Check minimize, overlay visibility, click-through, shortcuts and small-window layouts.
6. Withdraw and regrant consent; check the reset/delete confirmations and exports.
7. Test Store updates, restart, clean installation and uninstall/reset.

Full-trust Electron runs user-level window, screen/audio capture and shortcut APIs. The package has no native Node modules, administrator service or driver. The microphone is used only in modes that include it. Session content passes through the Hintio gateway (Supabase) to OpenAI for answers and Groq for transcription; provider keys stay server-side, and the gateway stores hashes and counters, not request content.

Store records use AES-256-GCM with a Windows-protected key. Same-user programs are not isolated by DPAPI; exports may be unencrypted. Verify actual Store-delivered persistence.

Installation is free. Service access is sold through Razorpay on the website and always charged in INR: INR 2,049 per month renewing until cancelled, or INR 14,000 for 365 prepaid days without automatic renewal. Outside India the website shows approximate USD prices. Test-mode monthly/yearly capture, signed renewal and cancellation-retention checks passed; no customer funds were used.

Declare live generative AI and the capabilities in Partner Center. Complete IARC from the actual facts; no rating or Microsoft approval is assumed. Support: admin@builtbygsv.in, +91 8438365095.

WACK and the Store-signed install/capture/update/restart/uninstall checks must be run on the identified package. See the [security review](SECURITY-REVIEW.md) for owner-deferred credential work. Never distribute a validation-identity unsigned MSIX as trusted.
