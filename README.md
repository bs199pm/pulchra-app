# pulchra-app

The app for Pulchra, an experimental communication platform. It provides Windows, Linux x86-64, Apple silicon macOS, and browser interfaces for accounts, communities, and messaging.

**Experimental software. Use at your own risk.** Expect bugs, breaking changes, and possible data loss. Security and reliability are not guaranteed.

## Desktop releases

On an Apple silicon Mac, open the downloaded DMG, drag **Pulchra Desktop** onto **Applications**, then launch it from Applications. The application uses ad-hoc Apple code signing and macOS may require first-open approval. The release pipeline also supplies the ZIP used by the signed updater.

On Ubuntu, Debian or Linux Mint (x86-64), open the downloaded `.deb` in your package installer, then open Pulchra Desktop from the applications menu. The first launch creates a per-user app copy for signed updates. Other x86-64 Linux distributions can use the portable AppImage: make it executable and open it from your desktop session. The host needs an unlocked desktop keyring and systemd-logind.

All three desktop clients require a Pulchra Desktop ML-DSA-65 signature covering the platform-specific filename, version, byte length, and SHA-256 digest. Updates remain optional and can be applied on restart or on close. Install the first signed-update build from a trusted release to establish the public key.

The workstation holds the encrypted private key in `%LOCALAPPDATA%\PulchraAppRelease\update-ml-dsa-65.pk8`. Back up that file and save its passphrase separately. Use `scripts\sign-updates.ps1 -CopyBackupPassphrase` to copy the passphrase. On another signing workstation, set `PULCHRA_APP_SIGNING_DIRECTORY` to the restored key directory and supply `PULCHRA_APP_UPDATE_PASSPHRASE` from your password manager.
