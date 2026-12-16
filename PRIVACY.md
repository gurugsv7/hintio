# Privacy & data handling

This is a technical description of the implemented data flow, not a promise about third-party retention or a replacement for the [public privacy information](https://www.hintio.tech/privacy).

## Session context

Depending on your settings, Hintio can capture speaker output, microphone audio, screen images, resume text, and custom instructions. Only capture material you have permission to use. Choose No Audio for screenshot-only sessions.

Cloud providers can receive audio or transcripts, screenshots, resume text, and custom instructions included in requests. Answers come from OpenAI and transcription from Groq, both reached through the Hintio gateway; there is no local or bring-your-own-key mode. Speech from everyone on the call can be transcribed, so tell the other people on the call and get their consent where the law requires it. Access validation and other connected services require internet access. Availability depends on your build and configuration.

## Optional usage analytics

Hintio collects product usage analytics by default on supported builds. You can turn it off in Settings → Privacy & Data. Events contain a random install identifier, the app version and distribution, onboarding steps and whether context was blank or provided, session milestones and duration bands, selected modes and presets, and fixed feature labels. Analytics excludes session history, resumes, prompts, audio, screenshots, transcripts, responses, emails, and keys. Turning it off stops new events. Deleting local data also removes the random identifier from the device. The service is configured to retain analytics events for up to 90 days.

## Error reports

When analytics is on, errors are reported to the Hintio owner so they can be fixed quickly. The desktop app reports crashes, failed answers, screenshots, speech and screen or microphone capture, session start failures and update check failures. The website reports script errors, failed sign-in, checkout and key delivery, and errors shown on the billing page. A report holds a fixed error code and title, the error message and up to six stack lines, the app version, operating system, distribution and page, plus the random install identifier (desktop). Desktop reports during a session include the session token, which the server converts to a hash to find the licence (plan, email and key reference) so the owner can help the affected customer. Before anything is sent, keys, tokens, emails, long numbers and user folder names are removed on the device and again on the server. Reports never include transcripts, answers, prompts, screenshots, audio, resumes or file contents. Turning analytics off stops desktop and website reports. Browsers that send Global Privacy Control or Do Not Track send no error reports.

The Hintio servers also record their own errors (gateway, payment, trial and analytics services), with the licence reference where a key or session is involved. Reports are stored in the Hintio database for 30 days and summarised in Telegram messages to the owner.

## Local desktop records

The desktop stores configuration, credentials, preferences, shortcuts, and history under `hintio-config`:

| OS      | Folder                                        |
| ------- | --------------------------------------------- |
| Windows | `%USERPROFILE%/AppData/Roaming/hintio-config` |
| macOS   | `~/Library/Application Support/hintio-config` |
| Linux   | `~/.config/hintio-config`                     |

Legacy EXE profiles use unencrypted JSON. Store builds encrypt configuration, credentials and history with AES-256-GCM, a random nonce per record and a Windows DPAPI-protected key. Missing protection or authentication errors fail closed. DPAPI protects against other Windows accounts, not every program running as the same user. Exports may be unencrypted. History can contain responses, transcripts and screen analyses. Installed Windows protection verification remains a release check.

## Data controls

In Settings → Privacy & Data:

- **Restore settings** resets preferences, shortcuts, resume text, and custom instructions. Session history is retained.
- **Delete local data** requires confirmation, resets the entire Hintio configuration folder including credentials and history, and closes the app.

Deleting local records does not delete exports or records held by AI, authentication, or payment providers. Their retention and processing terms apply separately.

## Website and access

The website uses Google sign-in through its authentication service and Razorpay for checkout. Pending payment recovery stores the selected plan and payment reference locally; it does not store the access key, payment signature, or login credentials in that recovery reminder. A closed browser cannot continue checking delivery.

## Questions and requests

Email **admin@builtbygsv.in** or contact **+91 8438365095**. Describe whether the request concerns desktop records, website access, or a connected provider. Do not attach private session content or credentials.

## Microsoft Store build

Store builds configure the settings/history root as `hintio-config` under Electron `app.getPath('userData')`. Windows may virtualize this path under the app package's per-user data. The package installation directory is read-only and is not used for mutable settings, credentials, or model downloads. First Store launch uses a separate profile; existing EXE settings/history are not automatically imported or deleted. Keep an export before uninstalling either distribution. Windows manages packaged app data during uninstall/reset.

First-run onboarding explains cloud processing and requires affirmative acknowledgement before completion. Stopping a session stops capture; No Audio limits audio collection, and the app's screen-capture controls limit screenshot context. Local model downloads and access validation may still use the network.

## Consent withdrawal and AI reporting

Cloud consent is required before session initialization and credit consumption. Withdraw it in Settings > Privacy & Data or use Stop & withdraw consent during a live session. Withdrawal stops the session, retains records and returns to onboarding; it does not retract already-sent provider data.

AI responses are labelled and can be inaccurate. Reporting and feedback prepare an email draft to admin@builtbygsv.in. Review and redact response excerpts before sending. Opening a draft does not submit a report. Never include access tokens, provider keys or private third-party content.

## Managed gateway (1.0.6)

Managed context passes through Hintio’s Supabase-hosted gateway to OpenAI for answers and Groq for transcription. This can include selected audio, transcripts, screenshots and supplied document context. Company provider keys stay server-side. Gateway code stores session hashes and access/rate counters, not request content. Infrastructure and AI providers process requests under their own terms. Google sign-in remains enabled; unused email/password and anonymous sign-in are disabled.
