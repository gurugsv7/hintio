# Privacy & data handling

This is a technical description of the implemented data flow, not a promise about third-party retention or a replacement for the [public privacy information](https://www.hintio.tech/privacy).

## Session context

Depending on your settings, Hintio can capture speaker output, microphone audio, screen images, resume text, and custom instructions. Only capture material you have permission to use. Choose No Audio for screenshot-only sessions.

Cloud providers can receive audio or transcripts, screenshots, resume text, and custom instructions included in requests. BYOK uses your selected provider and key; it does not keep remote processing on your computer. Local mode components use Ollama and on-device transcription after setup. Access validation, model downloads, and other connected services may still require internet access. Availability depends on your build and configuration.

## Local desktop records

The desktop stores configuration, credentials, preferences, shortcuts, and history under `hintio-config`:

| OS      | Folder                                        |
| ------- | --------------------------------------------- |
| Windows | `%USERPROFILE%/AppData/Roaming/hintio-config` |
| macOS   | `~/Library/Application Support/hintio-config` |
| Linux   | `~/.config/hintio-config`                     |

The current storage implementation writes JSON files. It does **not** implement encrypted-at-rest storage for these files. Protect your user account, backups, and disk accordingly. History can include responses, transcripts, and screen analyses. Exported records are separate copies.

## Data controls

In Settings → Privacy & Data:

- **Restore settings** resets preferences, shortcuts, resume text, and custom instructions. Session history is retained.
- **Delete local data** requires confirmation, resets the entire Hintio configuration folder including credentials and history, and closes the app.

Deleting local records does not delete exports or records held by AI, authentication, or payment providers. Their retention and processing terms apply separately.

## Website and access

The website uses Google sign-in through its authentication service and Razorpay for checkout. Pending payment recovery stores the selected plan and payment reference locally; it does not store the access key, payment signature, or login credentials in that recovery reminder. A closed browser cannot continue checking delivery.

## Product usage analytics

When analytics is enabled, Hintio counts selected page visits and website actions, desktop onboarding steps, session milestones, settings and feature use. It records whether context was blank or provided during setup. Random browser and install identifiers support repeat-usage counts. Analytics events exclude account details and session content. You can turn collection off using Analytics preferences in the website footer or Settings → Privacy & Data in supported desktop builds. The website also respects Global Privacy Control and Do Not Track. Events are retained for up to 90 days.

PostHog receives journey analytics when its project key is configured and analytics is on. Website: page views, autocaptured clicks, page leave, heatmaps and session replay with all inputs masked (add `data-ph-mask` to hide other text). Desktop: launch and exit with time open, `$screen` views, shortcuts, session settings, answer counts and timings, session summary, and error types. Desktop events are sent from the main process with fixed names and short label or number properties (`src/utils/posthog.js`); no overlay content, transcripts, screenshots, answers, keys or file contents. PostHog receives the client IP address for GeoIP. Persons: browsers are anonymous until joined; a desktop install is `install_<install ID>`, and a signed-in browser is identified by the Supabase user ID. Opening hintio.tech from the app adds `hd=<install ID>` to the URL fragment so the browser and install become one person. Retention follows the PostHog project's settings.

Browsers that send Global Privacy Control or Do Not Track get anonymous counting only: PostHog runs with in-memory persistence (no cookie or localStorage), no autocapture, heatmaps, session replay, surveys or feature flags, no person profiles, and no identify or alias. Page views, page leave and the fixed download, trial and upgrade actions are sent with `tracking: anonymous`. The Supabase collector receives nothing from these browsers.

## Error reports

When analytics is on, errors are reported to the Hintio owner so they can be fixed quickly. The desktop app reports crashes, failed answers, screenshots, speech and screen or microphone capture, session start failures and update check failures. The website reports script errors, failed sign-in, checkout and key delivery, and errors shown on the billing page. A report holds a fixed error code and title, the error message and up to six stack lines, the app version, operating system, distribution and page, plus the random install identifier (desktop). Desktop reports during a session include the session token, which the server converts to a hash to find the licence (plan, email and key reference) so the owner can help the affected customer. Before anything is sent, keys, tokens, emails, long numbers and user folder names are removed on the device and again on the server. Reports never include transcripts, answers, prompts, screenshots, audio, resumes or file contents. Turning analytics off stops desktop and website reports. Browsers that send Global Privacy Control or Do Not Track send no error reports.

The Hintio servers also record their own errors (gateway, payment, trial and analytics services), with the licence reference where a key or session is involved. Reports are stored in the Hintio database for 30 days and summarised in Telegram messages to the owner.

## Questions and requests

Email **admin@builtbygsv.in** or contact **+91 8438365095**. Describe whether the request concerns desktop records, website access, or a connected provider. Do not attach private session content or credentials.

## Managed gateway (1.0.6)

Managed context passes through Hintio’s Supabase-hosted gateway to OpenAI for answers and Groq for transcription. This can include selected audio, transcripts, screenshots and supplied document context. Company provider keys stay server-side. Gateway code stores session hashes and access/rate counters, not request content. Infrastructure and AI providers process requests under their own terms. Google sign-in remains enabled; unused email/password and anonymous sign-in are disabled.
