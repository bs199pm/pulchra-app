# Capture protection

## Protect an element or section

Import `CaptureRegion` from `@shared/components/capture-region/capture-region` in the component's Angular imports.

```html
<header>Visible in screenshots</header>
<capture-region>
  <private-preview />
</capture-region>
<footer>Also visible in screenshots</footer>
```

The wrapper keeps a layout slot on the page. On supported desktops it moves the live content into a transparent, capture-excluded child window aligned with that slot. A supported screenshot shows the background of the slot. Surrounding controls, text and overlays remain visible. On unsupported platforms the content renders inline.

Use this for a self-contained visual area. Group adjacent elements together. Each mounted region uses a native window, with a limit of 16 concurrent regions. The child does not take keyboard focus. Keep keyboard controls outside the region. The child has its own document, so avoid styles that rely on ancestors outside the region, viewport units relative to the main window, and overlapping popovers. Remove the wrapper with `@if` to release its window.

For programmatic use, pass a dedicated, unpadded block containing one stable wrapper element to `CaptureProtectionService.protectElement(slot)`. Await `ready` before loading media and call `release()` after hiding it. The view-once gallery uses this path and keeps the same child across attachments. If native protection is unavailable it still opens without a warning.

## Protect the whole window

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

### Programmatic whole-window protection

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

## Channel settings

Channel managers can enable **Capture protection** in channel settings. The
setting defaults to off. It travels with the encrypted channel metadata and
requires a host that supports the field. Older hosts leave the switch disabled.

The active channel panel, protected sidebar rows, unread indicators,
in-app message toasts and forwarded messages share one click-through
protected child. The original panel handles input and scrolling. The app
header and unrelated sidebar entries remain visible in supported captures.
Channel protection never requests whole-window exclusion. If the native
layer is unavailable, content remains visible without capture protection.

Opening a protected forward's attachment gives the full-size gallery its
own interactive protected child. The gallery slot in the main window sets
the size and position. Closing the gallery releases that child.

The host reports the original channel's policy when resolving an authorized
forward. The notification client refreshes the policy after message sync.
Native desktop notifications are unchanged. This setting does not restrict
copying, downloading or access to messages.

## Limits

This is best effort. A successful request means Electron reported the native setting enabled. Windows applies capture exclusion during desktop composition. Modern macOS capture tools using ScreenCaptureKit can still record protected windows. Web browsers, Linux and older desktop builds without the bridge report protection unavailable. Separate native windows and external cameras are outside this window's protection.

[Electron content protection reference](https://www.electronjs.org/docs/latest/api/browser-window#winsetcontentprotectionenable-macos-windows)
