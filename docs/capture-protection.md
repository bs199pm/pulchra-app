# Capture protection

Import `CaptureProtectionDirective` from `@core/directives/capture-protection.directive` in the component's Angular imports. Wrap a single component or a group of elements.

```html
<private-preview *captureProtection />

<ng-container *captureProtection="true; else unavailable">
  <private-header />
  <private-details />
</ng-container>
<ng-template #unavailable>Capture protection is unavailable on this device.</ng-template>
```

The directive waits for the native window to report protection before creating the view. If protection is unavailable, only the optional fallback renders. Passing `false` explicitly renders the content **without** protection. Use an outer `@if` to mount and remove a protected section. Hiding a mounted section with CSS or scrolling it offscreen keeps protection active.

Electron excludes the **entire Pulchra window** from supported capture methods while any protected view is mounted. The template controls the lifetime of protection. It cannot mask a rectangle independently. If two sections overlap, removing one keeps the other protected.

## Dialogs and programmatic use

Inject `CaptureProtectionService` from `@core/services/capture-protection.service`. For a dialog, wait for the final close animation and removal of the private content before releasing the request.

```ts
const request = this.captureProtection.acquire();
try {
  if (!await request.ready) return;
  await this.showUntilDismissed();
} finally {
  request.release();
}
```

Release is idempotent. Releasing while activation is pending cancels that request. Use the directive for ordinary Angular views so destruction automatically releases protection.

The view-once gallery uses the service in best-effort mode. It waits for activation before reserving a view, keeps the same request across attachments and releases it on close. If native protection is unavailable, the gallery still opens without a warning. The directive keeps its stricter fallback behavior.

## Limits

This is best effort. A successful request means Electron reported the native setting enabled. Windows applies capture exclusion during desktop composition. Modern macOS capture tools using ScreenCaptureKit can still record protected windows. Web browsers, Linux and older desktop builds without the bridge report protection unavailable. Separate native windows and external cameras are outside this window's protection.

[Electron content protection reference](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows)
