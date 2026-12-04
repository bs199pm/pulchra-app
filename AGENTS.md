# Frontend work

Only edit this repository. Host, protocol, and standard-library changes belong to their respective projects.

All host operations must use the installed `@pulchra/standard-library` as a client library talking directly to the already-running host. Neither the frontend nor the SDK may run an intermediary server. The desktop launcher starts the native host if it is absent, reuses it when running, and leaves it running when the UI exits. The SDK only connects; it never owns desktop host lifecycle. Host-owned APIs belong in the host repository; browser-compatible client APIs belong in the standard-library repository. Window controls and UI presentation are frontend responsibilities.

Do not run npm build or ng build. Run Angular tests only with `npm run test:angular -- [args]`; the wrapper captures output and terminates lingering runners. Type checking uses `npm run typecheck`.

Prefer the simplest complete implementation. Trace the production path and reproduce its first failure before expanding a patch. Component or transport contract tests do not establish end-to-end acceptance. After two failed fixes at one acceptance checkpoint, reassess and report evidence before expanding scope.

`npm run test:acceptance` runs the direct browser-SDK-to-host scenario. Set `PULCHRA_DIRECT_HOST_BINARY` to an independently built standalone host. Older feature tests retain a test-only HTTP fixture; they do not establish acceptance for the production connection path. `npm run test:browser` exercises the rendered account/community/messaging workflow against a disposable test host while `npm start` serves the app. Tests must clean their own data and credential namespace. Keep the remaining integration gaps explicit when reporting acceptance results; do not fabricate native state.

Acceptance tests must allocate disposable files with `testDirectory(t, prefix)` from `acceptance/test-workspace.mjs`. Register resource shutdown with `onCleanup` before launching it, and wrap each independent shutdown/credential operation with its `attempt` argument. The helper deletes each test's directories even when setup or cleanup fails. Do not create ad hoc `tmp` or `.tmp` directories; put test diagnostics in `test-results/`. Reports are retained for review; `npm run clean:test` removes them and legacy scratch directories. It does not remove live accounts or other tests' data.
