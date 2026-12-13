# pulchra-app

The app for Pulchra, an experimental communication platform. It provides Windows, Linux x86-64, Apple silicon macOS, and browser interfaces for accounts, communities, and messaging.

**Experimental software. Use at your own risk.** Expect bugs, breaking changes, and possible data loss. Security and reliability are not guaranteed.

## Desktop releases

The workspace release pipeline builds the Windows x64 installer, Linux x86-64 AppImage and Apple silicon ZIP from the same desktop code and packaged UI. The Mac mini builds over LAN SSH using the SDK-pinned native host and media tools. Install the Mac app by extracting the ZIP and moving Pulchra Desktop.app to a location where your account can replace it. The bundle uses ad-hoc Apple code signing. macOS may require first-open approval.

On Linux, save the AppImage in a directory you own, make it executable with `chmod +x`, and open it from your desktop session. The host uses the session keyring and systemd-logind. The release workstation builds and tests the Linux package in local Docker.

All three desktop clients require a Pulchra Desktop ML-DSA-65 signature covering the platform-specific filename, version, byte length, and SHA-256 digest. Updates remain optional and can be applied on restart or on close. Install the first signed-update build from a trusted release to establish the public key.

The workstation holds the encrypted private key in `%LOCALAPPDATA%\PulchraAppRelease\update-ml-dsa-65.pk8`. Back up that file and save its passphrase separately. Use `scripts\sign-updates.ps1 -CopyBackupPassphrase` to copy the passphrase. On another signing workstation, set `PULCHRA_APP_SIGNING_DIRECTORY` to the restored key directory and supply `PULCHRA_APP_UPDATE_PASSPHRASE` from your password manager.
