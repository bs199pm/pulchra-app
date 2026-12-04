# Pulchra frontend

Shared Angular interface for a browser and a Windows desktop application. The installer uses **@pulchra/standard-library 0.1.70**, bundled **pulchra-host 0.1.227**, and **protocol 0.1.62**. Existing members can open their locally stored community while the creator and other peers are offline. Physical computer 2 displayed its community, avatar and banner with computer 1 stopped; a desktop reload completed in 2.78 seconds. An isolated full member restart with every other host stopped completed in 880 ms and allowed local message creation. Membership, device and permission checks still apply. Communities show rules only when configured. Idle communities show no download indicator. Members can interact with bot embeds by default, independently of slash-command access; community role and channel settings expose the separate Interact with bot embeds permission. Backup is excluded. Sustained 100-messages/second mixed-load acceptance remains unresolved.

The production connection is `Angular UI -> @pulchra/standard-library -> running Pulchra host`. The desktop launcher starts the native host when needed and leaves it running independently; the frontend opens no Node HTTP listener. Electron serves its packaged resources through an in-process `pulchra-ui://app` protocol handler. The host owns account control, community APIs, media delivery, and bounded public HTTPS downloads.

With browser access enabled in the installer, the same host also serves `https://pulchra.mors` and redirects HTTP there. Both interfaces load the same packaged UI from `resources/host/ui` and use the same native account and session. The installer provisions the loopback address and current-user certificate; the host reads its browser settings from `%LOCALAPPDATA%/Pulchra/browser`. Browser access remains available after Electron quits. Disabling browser access suppresses its HTTP/HTTPS listeners while leaving the native API available.

After UI packaging, set `PULCHRA_DIRECT_HOST_BINARY` to the updated standalone host and run `npm run test:hosted-browser`. This checks the real packaged UI, trusted HTTPS, redirects, enrollment, messaging, reload and shared native account with disposable data. No intermediary server or request fixtures are used.

For development, start an updated standalone host separately:

```powershell
$env:PULCHRA_HOST_UI_ORIGIN = 'http://127.0.0.1:4200'
& 'path/to/pulchra-host.exe' --serve
```

Then run `npm start` here. That command starts only Angular's development server. The SDK connects to `http://127.0.0.1:4318`. The desktop accepts `PULCHRA_HOST_ORIGIN` to select another loopback host. The desktop installer includes the native host and media tools. Opening the desktop reuses the host or starts it if absent. Closing the desktop window hides the UI in its tray; Quit ends the UI and leaves the host running. The desktop checks for a missing host every five seconds while running; a per-user Windows scheduled task checks once a minute and at sign-in, including after Quit. Recovery adds no persistent server process. Uninstall removes the task and stops its host. Windows Hello is unavailable through the persistent connection: its existing window authorization only accepts the original launcher, so it cannot attach a reopened desktop. Password sign-in remains available; the host validation is not weakened.

Set `PULCHRA_DIRECT_HOST_BINARY` to the standalone executable and run `npm run test:acceptance` for direct SDK acceptance. With `npm start` running, `npm run test:browser` checks rendered account creation, community creation, messaging, logout/login, and reload without request interception or bridge routes. Older feature tests retain an explicitly test-only HTTP fixture; they are not acceptance evidence for this production connection path. The deployment and historical test notes below predate this migration where they refer to a Node background host or HTTPS browser-access installer.

## Browser

Community invitations use `https://pulchra.mors/join/<code>`. Opening a link retains it through account creation/sign-in and shows the existing preview; only the Join/Request to join action starts admission. Old `pulchra://join/` links are not supported. The updated frontend must be paired with the updated host/protocol; this source change does not update an already installed application.

Codes preserve the full invitation secret, peer identities, address order and expiration. Five single-address IPv4/TCP Ed25519 routes take 307 characters. Other supported route types, multiple addresses per peer and internal admission artifacts use the `~`-prefixed extended encoding. Neither encoding encrypts the addresses. Browser access must be enabled and listening on HTTPS port 443 for the portless sharing URL to open directly; if the runtime uses another port, users can paste the canonical link into the running app.

Profile sharing uses `https://pulchra.mors/connect/<code>`. Select **Copy profile link** on your own profile. The code stores the full transport public key and account identity once, followed by one or two IPv4/TCP routes: 94 characters with one route, 102 with both public and local routes. The local route supports networks without NAT loopback. Opening it authenticates both identities and opens the existing profile page without following or joining a community. The owner must be online and reachable; generate a fresh link after addresses change. These are public discovery details encoded in base64url, not encrypted addresses.

With the same dev server and host override described below, `npm.cmd run test:profile-links` checks actual HTTPS navigation through account creation between two accounts with no communities, the clipboard action, reverse discovery, and rejection of mismatched identities. The isolated browser uses a disposable certificate with a browser-only trust exception; this does not test Windows certificate installation.

For real join-link acceptance, start `node node_modules/@angular/cli/bin/ng.js serve --host 127.0.0.1 --port 4307`, set `PULCHRA_TEST_HOST` to the updated host binary, then run `npm.cmd run test:join-links`. The test uses disposable accounts, a temporary trusted certificate, and isolated loopback HTTPS port 443. It verifies sign-up, preview without membership or consumption, cancellation, approval, completed membership, and rejection of the retired scheme. Diagnostics go to `test-results/compact-join-links.json`.

```powershell
New-Item -ItemType Directory -Path vendor -Force | Out-Null
gh release download v0.1.62 --repo matthewMelang/pulchra-bot-std-lib --pattern pulchra-standard-library-0.1.62.tgz --dir vendor
npm.cmd ci --ignore-scripts
npm.cmd run sdk:check
npm.cmd start
```

Open **http://127.0.0.1:4200**. Node 24 or newer is required. Angular proxies `/api` to the trusted bridge on port 4318. Only that Node process imports the SDK; the renderer never receives bearer credentials. The SDK owns host startup, private transport, credentials, renewal/invalidation and shutdown.

The SDK archive is excluded from Git. Download the published archive as shown above; `package-lock.json` pins its exact integrity.

Browser development data lives in `%LOCALAPPDATA%/pulchra-browser-dev/account` and uses host listener 57921, separate from the desktop account. All checkouts use this per-user development profile. On first startup, an existing checkout's `.pulchra/` directory is moved there, preserving its original Windows credential-store association in `browser-profile.json` (a namespace only, no secrets). Stop the old development server before migrating. Startup refuses to merge two existing accounts or follow a linked account directory; if an atomic move fails, the original data remains in place. New profiles use credential service `pulchra-browser-dev-account`. Validated invite/profile links can be supplied through the URL-encoded `open` query parameter; invitation search/import remains available.

Viewing a notification's referenced content in a focused, unlocked app marks that notification read after a brief viewport exposure (400 ms), retaining its history entry. Unseen messages and background tabs stay unread. This applies to mentions, profile activity, and the corresponding request, report, moderation, and storage views. Selective read updates persist in the host and update unread counts and icon dots. After `npm.cmd run package:ui`, `npm.cmd run test:viewed-notifications` verifies real two-account mentions, offscreen/background content, and retained history; the favicon acceptance test also verifies reading a follow notification by viewing its profile.

## Desktop

Opening setup when Pulchra is already installed shows **Manage Pulchra**, with **Update / reinstall** and **Uninstall Pulchra** actions. Uninstall stays in setup's branded interface and uses the removal engine bundled in that setup executable, including for older installed versions or a missing installed uninstaller. No upgrade is required first. Canceling returns to setup. Fresh installations keep the normal install flow.

Setup's uninstaller defaults to keeping accounts, messages, settings, and saved sign-in credentials. Removing all local account data requires acknowledging the possible loss of account access. Removal progress, completion, and errors stay in the purple interface; silent upgrades continue to preserve account data. Windows Settings uses the installed uninstaller, which has this styling in version 0.1.138 and later.

The installer offers **Enable browser access at pulchra.mors**. It is selected for fresh installs and remembers the previous choice on upgrades. Turning it off removes Pulchra's local browser address and certificate; the desktop, background host, and notifications continue to work without ports 80/443. Re-run setup to change the choice. Silent setup accepts `--enable-browser-access` or `--disable-browser-access`; without either flag it preserves the saved choice. Keep NSIS's `/D=` installation folder argument last. `npm.cmd run test:browser-access-options` verifies both choices and desktop account creation with browser access disabled.

Browser access prefers HTTPS port 443. If it is occupied or unavailable, Windows assigns a free local port; Pulchra remembers it for later starts. The installer's Browser button and the background tray open the actual address, including its port when needed (for example, `https://pulchra.mors:54321`). Port 80 is only an optional HTTP redirect; another application using it no longer blocks installation or startup. Browser setup failures show the failing step and underlying reason, with retry guidance. The background-browser acceptance test reserves both default web ports and verifies trusted HTTPS, shared history, a stable address after restart, and browser update checks on the selected port.

Incoming community and direct messages are processed by the background host. A focused app receives an in-app toast through `AppNotificationService.sendAppNotification`; a minimized, unfocused, or closed desktop window receives a native notification. Messages in the focused conversation are suppressed. Existing mute, blocked-sender, silent-message, spoiler, and NSFW rules apply before delivery. Closing the desktop window leaves the background host running; choosing **Quit background host** stops notification delivery.

On Windows, the open desktop app's taskbar icon shows a small red dot when the Notifications inbox contains unread items, including while minimized. Reading all notifications or locking the account clears it. The badge follows the persisted inbox, not transient toasts or channel unread counts; updates can take a few seconds. Closing the window removes its taskbar button. `npm.cmd run test:taskbar-notifications` verifies real peer notifications, marking the inbox read, minimized arrivals, and account lock through the production desktop and bridge, and captures the taskbar for visual review.

Browser tabs show a small red dot on the existing Pulchra favicon using the same background inbox state. It works across routes and inactive tabs, survives reload, and restores the original icon when everything is read, the account locks, or the host disconnects. No browser notification permission is required. After `npm.cmd run package:ui`, run `npm.cmd run test:favicon-notifications` for the real two-account browser scenario; `PULCHRA_NOTIFICATION_UI` can select another compiled UI directory.

Presence follows the open app and website connections. A background-only host publishes Away; an active client restores Online, and a live call takes priority as Busy. Closing one client keeps another active client's status. Closing the last client clears its channel location and publishes Away while background notifications continue. Account privacy still controls whether presence is shared. `npm.cmd run test:background-presence` verifies the status observed by a second real account across desktop and browser open/close/reopen transitions.

Clicking a native notification opens or focuses Pulchra and resolves an account-scoped message target after unlocking. Targets expire after 15 minutes and are cleared on account changes; community targets are rejected after switching communities. Ordinary local UI feedback, such as save confirmations, remains in-app.

`npm.cmd run test:background-notifications` exercises real two-account community replication through the background bridge to a custom Electron notification window with the main frontend closed. It verifies formatted previews, resolved mentions, community/channel artwork, sender avatars, click-target authorization, and channel/community quick mute persistence and suppression. Rendered-window tests cover actual card clicks, focus, stacking, hover timing, dismissal, pause, quick mute failure/retry and lock-screen cleanup. The complete cold-launch navigation flow remains a manual check. Direct-message policy has automated coverage; real peer-to-peer direct-message notification acceptance is not yet established.

Community notification headers show the community icon and name followed by the channel icon and name. The sender's avatar and formatted message appear below on the app's gradient background. The mute button beside close offers channel or community muting for 15 minutes, 1 hour, 8 hours, 1 day, 1 week, or indefinitely. Mute controls open in a separate popup above the desktop card without changing its size or screen position; Escape or clicking outside closes the popup. Opening the mute controls pauses dismissal; successful saves use the existing account notification preferences and dismiss matching cards.

Desktop notifications share the in-app message card and markdown renderer, including display-name styling. Spoilers and NSFW message content stay concealed; links are inert previews, and clicking a card opens its conversation. Up to three cards appear without stealing focus and dismiss after eight seconds (paused while hovered). Cards slide and fade in and out, respecting reduced motion; the native window stays open until the exit animation completes. A full stack replaces its oldest card immediately rather than queuing older messages, and limited screen height can reduce the stack further. New arrivals restart the dismissal timers. Screen lock, pausing notifications and shutdown clear cards immediately. The background tray's **Pause desktop notifications** setting persists across restarts. The background host must remain running after the main app closes. These custom windows do not appear in Windows Notification Center or automatically follow Windows Do Not Disturb. Remote images are not loaded into desktop previews. Authorized custom community emoji (including animation and historical shortcode aliases), standard emoji, animated channel icons, and community/avatar artwork are supported. Channel icons use their original authorized media rather than the static asset preview. APNG avatars use the same media-size limit as the app.

Notification artwork loads independently: a slow channel icon does not delay the avatar, community icon, or custom emoji. Desktop cards accept image updates until dismissed instead of abandoning them after two seconds. The bridge shares successful image reads between notifications in a bounded, account-owned memory cache (32 MiB / 128 entries), keyed by media identity or community branding revision; account changes clear it. Temporary read errors receive bounded retries, and failed reads are never cached. A cold image may still require authorized peer transfer; having its reference or static thumbnail does not mean its original bytes are already local.

The local Windows artifacts are:

- `dist/v<version>/Pulchra-Desktop-<version>-Windows-x64-Setup.exe`
- `dist/v<version>/win-unpacked/Pulchra Desktop.exe` — keep the entire folder beside this executable.

Artifacts are unsigned. The existing installed desktop and its Windows `pulchra://` association were left untouched. The installer payload was checked separately; installing/upgrading and replacing that association requires an intentional user action.

Desktop data uses Electron's `pulchra-desktop` user-data directory (`%APPDATA%/pulchra-desktop/account` on Windows), credential service `pulchra-desktop-account`, and host listener 57931. The local UI/bridge shares an ephemeral loopback port. Browser and desktop do not import, move, or concurrently open each other's account stores.

Debug logging is automatic. Desktop writes `%APPDATA%/pulchra-desktop/debug.log` beside the account directory; `npm start` writes `%LOCALAPPDATA%/pulchra-browser-dev/debug.log`. Each application launch clears the previous log. Desktop records control actions and navigation; both modes record SDK/native diagnostics and correlated bridge requests/results with UTC timestamps and request durations. Request bodies, typed values, message contents, and invite links are excluded. Separate bot processes have their own output and are not captured here. `npm run test:logging` verifies real desktop actions and restart behavior using an existing packaged UI.

Electron main is the direct SDK host parent. It supplies its own HWND through the private SDK launch option; the host validates OS ownership and executes Hello. Browser startup supplies no desktop window. OS lock/suspend observation belongs to the host. Preload exposes only window controls, validated incoming links, and the exact owned asset origin. It exposes no credentials, filesystem API, or general SDK dispatcher.

The packaged host/media executables are outside ASAR under `resources/host`; the bridge explicitly passes that host path. SDK runtime modules and existing frontend/SDK/media/Angular notices are included. The bot worker has a separate CSP denying network, imported scripts and subworkers while permitting its existing WebAssembly engine.

## Package, publish and retain releases

The desktop checks `bs199pm/pulchra-app` for stable GitHub releases at startup, every 30 minutes, and after resume from sleep. A newer release with an uploaded Windows installer and GitHub SHA-256 digest shows an **Update** button immediately left of the profile picture (also available on the account title bar). Clicking it downloads in the background with percentage progress and verifies the installer before offering **Restart now**. Cancel keeps the app usable and leaves **Restart to update** available. Download failures can be retried.

Confirming restart stops the owned host to release its executable, launches the silent installer in the current installation directory, and exits the desktop. The installer preserves account data, starts the host, and reopens the app. Normal desktop closes still leave the host running. Checks use the public unauthenticated GitHub API; unavailable or invalid feeds never block the app. Browser sessions do not install desktop updates. Existing installations need a release containing this updater before they can use the new flow.

Run these commands on Windows x64 with Node 24 or newer, after installing dependencies and the pinned SDK as described above:

```powershell
# After a fresh npm ci --ignore-scripts, install the pinned Electron runtime once:
node node_modules/electron/install.js

npm.cmd run package  # Build and verify locally; no GitHub access required.
npm.cmd run release  # Build, verify, publish to GitHub, then prune old releases.
npm.cmd run publish  # Publish/retry the existing verified dist build without rebuilding.
```

Publishing requires `gh auth login`, a clean frontend working tree, the configured `origin`, and source already committed and pushed to GitHub. It never creates a source commit for you. Releases target the exact source commit recorded in `release.json`.

The version advances one patch beyond the highest package baseline, retained local build, and (for `release`) GitHub release/tag version. `package.json` supplies the development baseline; the generated desktop package receives the computed release version without dirtying the committed source. A local build made with uncommitted source is marked in its manifest and cannot be published.

The command checks the SDK binding, TypeScript, bridge tests and release-workflow tests, compiles the shared UI using the bounded Architect worker, packages the desktop, runs real packaged account/message/restart acceptance, and compares the extracted installer payload with that tested application. It does not install the app, replace Windows associations, or trigger biometric consent.

Routine packaging and releases omit the two interactive browser-access tests, so they do not install test certificates or wait for Windows certificate approval. Set `$env:PULCHRA_VERIFY_BROWSER_ACCESS='1'` before `npm.cmd run package` or `npm.cmd run release` to include them, then remove that environment variable afterward. Run these checks when changing browser setup, HTTPS, certificate handling, or shared browser/background-host behavior. The release manifest explicitly lists omitted checks under `skipped`, and their previous reports are not copied into the new build. The standalone `test:background-browser` and `test:browser-access-options` commands remain available for attended verification.

After those checks succeed, **`dist/` contains exactly one version directory** with the installer, blockmap, unpacked desktop, UI hash inventory, verification reports, `release.json`, and `SHA256SUMS`. Working files use ignored `.package-work/`, which is removed after success. Previous builds and the legacy `installer-output/` are removed only after the new build passes verification. Failed compilation or acceptance preserves the previous completed build. Cleanup refuses symlinks/junctions that redirect generated output.

Publishing uploads the installer, blockmap, UI hash inventory, source/dependency manifest and checksums into a draft. It verifies every uploaded SHA256 before publishing, then retains the **five newest stable versioned GitHub releases** and their tags. Older version tags are deleted, including orphaned tags from previously deleted releases. Drafts, prereleases, their tags, newer tags and unrelated releases/tags remain untouched. The browser remains available from source; the installer contains the same compiled interface, and this command does not deploy a browser server.

An upload failure retains the verified local build and any partial draft. Fix authentication/network access and use `npm run publish` to resume; matching assets are reused and different assets are never overwritten. If retention fails after publication, the command reports failure and `npm run publish` retries cleanup. A package/release lock prevents concurrent workflows; after a forcibly terminated process, confirm it has stopped before removing `.frontend-package.lock`. Do not delete a live lock.

## Additional verification

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run test:release
npm.cmd run test:angular -- --include=src/core/services/browser-files.spec.ts --include=src/core/interfaces/bot-embed-script-runner.spec.ts --include=src/core/services/desktop-window.service.spec.ts
npm.cmd run test:acceptance
npm.cmd run test:desktop
npm.cmd run test:updates
# While npm start serves the browser:
npm.cmd run test:browser
# Existing membership with every other peer offline (requires npm start):
$env:PULCHRA_ACCEPTANCE_OWNER_OFFLINE='1'
node --test acceptance/community-open.mjs
Remove-Item Env:PULCHRA_ACCEPTANCE_OWNER_OFFLINE
# Focused owner-only invite deletion acceptance:
node --test acceptance/invite-deletion-browser.mjs
```

Do not run `npm build` or `ng build`. The low-level `package:ui` and `package:desktop` commands write only to `.package-work/`; use `package` or `release` for a verified, retained build. `package:ui` uses the public Angular Architect API in a bounded worker, verifies fresh output and emits `.package-work/ui-manifest.json`. The desktop-only configuration uses measured budgets for the existing copied interface and omits CSP-incompatible inline stylesheet handlers. `package:desktop -- --dir` creates only an unpacked staging application. Angular tests must use the terminating wrapper shown above.

`test:desktop` uses the actual packaged executable, production providers and real disposable accounts. It verifies enrollment, community/messages, restart/history, window controls, QuickJS worker execution, native account invalidation and hot/cold executable link delivery. It writes a screenshot and structured evidence to `test-results/` and cleans its scoped credentials/data.

Acceptance workspaces are registered for deletion as soon as they are created, including when setup fails. Cleanup attempts shutdown, credentials and directory deletion independently and reports errors. Screenshots and reports remain in `test-results/` for review; run `npm run clean:test` to remove them and the legacy `tmp`/`.tmp` scratch directories. This command preserves account data and test fixtures. A forcibly killed test process cannot run its cleanup hooks.

Community Hub uses the original invite-link field. The migration-added invitation-file and relay-file controls have been removed, along with the acceptance steps that required them. Relay operations remain in the SDK/host; no replacement relay setup UI is introduced here.

HTTPS link delivery is covered by `test:join-links` and `test:profile-links`. `acceptance/installer-artifact.mjs` instead extracts the installer into owned temporary data and compares its payload against the accepted unpacked app without registry changes. It uses the pinned electron-builder extraction tool; `PULCHRA_7ZIP` can override that path. Desktop tests find the single completed version in `dist/` automatically.

Actual biometric consent and physical workstation lock/suspend are manual acceptance limits. Profile links still show the old app's unavailable notice. Browser development does not expose the restricted desktop bot-worker endpoint, so scripted cards remain unavailable there. Calls, broad administration, MFA/PIN, and secondary screens are not certified by these acceptance scenarios.

## Provenance

`src/`, `libs/`, and `public/` originated in `pulchra-protocol/apps/desktop`. The UI calls the installed SDK directly through `SDK_REQUEST`; application dispatch and session validation belong to the SDK. Shared UI event, presence, and notification logic lives in `src/core/runtime/`, and desktop logging lives in `desktop/debug-log.mjs`. The former `bridge/` directory has been removed. HTTP helpers needed by older tests live only in `acceptance/fixtures/legacy-http/` and are excluded from desktop packaging.

The SDK archive is pinned under `vendor/`; `src/core/interfaces/sdk-binding.ts` is generated from its public schema. After an SDK update, regenerate with `node scripts/sdk-binding.mjs` and review the contract changes. The private source repository is [matthewMelang/pulchra-frontend](https://github.com/matthewMelang/pulchra-frontend). Local account data, dependencies, SDK archives, test output and installers are excluded from Git.


## Command timing and call counts

`/morsbot ping` is the debug command. Its private reply includes all available instrumented-stage statistics, not a raw log dump: bot-native calls in an expandable report plus submitting-host and renderer counts, total milliseconds, and maximum milliseconds. The submitting client adds its local report to the same private timeline item; it does not send those local statistics to peers. Bot-native report publication itself is excluded because an edit cannot report its own completed display latency. A missing native report is explicitly marked unavailable.

Native counters retain 120 seconds of **completed spans in one-second buckets**. These are host-wide statistics and include concurrent/background work; they are not precise invocation attribution or an exhaustive count of every function. No first-N-stage cutoff is applied. The reply states the actual window and whether older history expired. Nested/concurrent timings overlap and must not be summed as end-to-end latency. Counters do not persist or replicate; the bot's report follows the usual private reply storage/retention path.

Ping automatically captures renderer events (100,000 retained by default unless a manual capture is already active), and stops an automatic capture after collecting the reports or after 90 seconds. Event logging to the console remains off. Summary statistics group instrumented calls; individual events remain available for optional diagnosis. The timing header also includes request-to-bot, queue wait, handler preparation, initial reply-write duration, first-visible elapsed time, and bot reply API calls issued.

Detailed tracing is separate and opt-in. In the updated frontend's DevTools console, before sending a command:

```js
pulchraCommandTrace.start({maxEvents: 100000, log: false});
// Send /morsbot ping and wait for its final stats update.
pulchraCommandTrace.stop();
pulchraCommandTrace.summary();
copy(JSON.stringify(pulchraCommandTrace.snapshot(), null, 2));
```

The summary groups calls by stage, request kind and action, reporting calls, total duration and maximum duration. Entries include epoch milliseconds and invocation/response IDs, but no command arguments or message bodies. `timeline.reply_paint` records focused viewport paint opportunities, including edits; repeated paints are possible and are not unique responses. `timeline.first_visible` corresponds to the single display acknowledgement. Instant event markers have near-zero duration. `commands.request` includes SDK/host roundtrip time; `timeline.refresh` also includes child requests. Durations are inclusive and may overlap.

The default renderer history is 4,000 events; `maxEvents` accepts any positive safe integer. Older entries are overwritten in constant time and counted in `dropped`; aggregate call counts continue for the entire capture. Large captures consume memory and can affect timings. Use `log: true` only to also print each captured event to the console. Starting a capture resets its history and counts. Stopping ignores spans still in flight; wait for the final reply first. Capture state is not persisted or replicated.

For native stages, set `PULCHRA_PROFILE_DIR` to an absolute directory outside the account's storage budget **before starting each native host**. Existing host processes must be restarted to inherit it; reopening the desktop alone reuses its running host. The existing profiler writes per-process JSONL containing database/checkpoint, replication, signature-validation and command spans. New `host.command.*` spans separate preparation of authority, operation type, execution and authorized delivery. These are instrumented-stage counts, not exhaustive function-call counts; native spans have process/thread/time correlation, not invocation IDs.

Summarize a capture from the workspace root:

```powershell
python pulchra-host/tools/summarize_profile.py C:\path\to\capture
# Optionally restrict by span-start epoch milliseconds from the renderer capture:
python pulchra-host/tools/summarize_profile.py C:\path\to\capture --from-ms 123000 --to-ms 124000
```

The native summary keeps processes separate and reports calls, total and maximum milliseconds. Nested spans and concurrent work overlap; summing all rows is not total latency or CPU time. `dropped` reports native writer queue losses across the input files, including outside a selected time window. Files continue growing during capture; disable the environment variable and restart hosts after recording. Cross-machine timestamps require synchronized clocks.

For Morsbot's detailed initial-write and final-edit events, launch it with `PULCHRA_COMMAND_TRACE=1`. These events go to its existing activity log, not chat. Normal ping stats do not require tracing. Use invocation and response IDs to associate bot events with renderer events. New frontend, bot and host code must be built/distributed before these additions are available in an installed app.
