# anw-downloads

Public release artifacts for the ANW **desktop** and **mobile** apps, plus the source for the **Action Network Worldwide browser extension**.

This repo serves three purposes:

1. **Desktop installer mirror.** It hosts signed installer binaries on a public URL so the in-app auto-updater (which runs without GitHub authentication on end-user machines) can fetch them. The desktop app's *source* stays private in [`welt-weit/anw-desktop`](https://github.com/welt-weit/anw-desktop) — only its build artifacts are mirrored here.
2. **Mobile beta mirror.** The NGOstack mobile app's signed **Android APK** is mirrored here for sideload download (tagged `mobile-v*` / rolling `mobile-latest`) — see [Mobile (beta)](#mobile-beta). Source stays private in [`welt-weit/anw-mobile`](https://github.com/welt-weit/anw-mobile); iOS betas go through TestFlight, not this repo.
3. **Browser extension source + distribution.** The Action Network Worldwide browser extension lives in [`extensions/anw-extension/`](extensions/anw-extension/) and is distributed as a `.zip` from this repo's GitHub Releases. Its source is public on purpose: it's client-side JavaScript with no embedded secrets (each member connects it to their own account at runtime), so there's nothing to hide — and being JS, it's inspectable regardless of where it's hosted. Until v0.2.0 it was the ANW Curator extension.

## Why a separate repo?

The source code lives in [`welt-weit/anw-desktop`](https://github.com/welt-weit/anw-desktop), which is private. Tauri's updater plugin makes anonymous HTTP requests to `releases/latest/download/latest.json` from installed user machines — those requests can't authenticate, so a private repo returns 404 to them. By mirroring release artifacts to this public repo, the updater can fetch what it needs without exposing source.

## Browser extension

A Manifest V3 extension for Chrome and Edge that works beside a member on a funder's application form, in a side panel: it reads the step of the form they see into their proposal and fills their answers back in, one step at a time, never pressing Next, Save or Submit. Curators also send pages to curation from it. Source lives in [`extensions/anw-extension/`](extensions/anw-extension/); packaged builds ship as `anw-extension-v*.zip` on the [Releases page](https://github.com/welt-weit/anw-downloads/releases). Releases are tagged `extension-v*` and built by `.github/workflows/extension-release.yml`, which runs the extension's unit and browser tests first.

**Install (Chrome/Edge, load unpacked):**

1. Download the latest `anw-extension-v*.zip` from Releases and **unzip** it (Chrome loads a folder, not the zip).
2. **Move the folder somewhere permanent** (e.g. `~/Documents/anw-extension/`) — *not* Downloads or a temp dir. Chrome reads it from that path on every launch, so moving or deleting it breaks the extension. (Cloned the repo? Just point at [`extensions/anw-extension/`](extensions/anw-extension/) directly.)
3. Open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, select the `anw-extension` folder.
4. Click the toolbar icon → **Connect to my account** → allow access on the page that opens.

Updating later: replace the folder's contents with the new version (or `git pull`), then hit **reload ↻** on `chrome://extensions`. The connection persists. Full details, and how to run its tests, in the [extension README](extensions/anw-extension/README.md).

## Download links

These URLs always serve the latest published release — safe to embed on landing pages, in emails, in onboarding docs:

- **macOS (Apple Silicon)** — [`ANW.Desktop_aarch64.dmg`](https://github.com/welt-weit/anw-downloads/releases/latest/download/ANW.Desktop_aarch64.dmg)
- **macOS (Intel)** — [`ANW.Desktop_x64.dmg`](https://github.com/welt-weit/anw-downloads/releases/latest/download/ANW.Desktop_x64.dmg)
- **Linux (x86_64, AppImage)** — [`ANW.Desktop_amd64.AppImage`](https://github.com/welt-weit/anw-downloads/releases/latest/download/ANW.Desktop_amd64.AppImage)
- **Windows (x86_64)** — [`ANW.Desktop_x64-setup.exe`](https://github.com/welt-weit/anw-downloads/releases/latest/download/ANW.Desktop_x64-setup.exe)

Versioned filenames (e.g. `ANW.Desktop_0.0.17_aarch64.dmg`) are also attached to each release for traceability. Linux Debian/Ubuntu users can grab the versioned `.deb`; Fedora/RHEL users the `.rpm` — both from the [release page](https://github.com/welt-weit/anw-downloads/releases/latest).

## Mobile (beta)

The **NGOstack mobile app** (the field companion — Projects, Workspaces, on-device evidence) ships its beta here too. A CI job in [`welt-weit/anw-mobile`](https://github.com/welt-weit/anw-mobile) mirrors the signed build on each `mobile-v*` tag.

**Android** — sideload the signed APK (scan the QR / open this link *on the phone*):

- **[`ANW.Mobile_universal.apk`](https://github.com/welt-weit/anw-downloads/releases/download/mobile-latest/ANW.Mobile_universal.apk)** — always the latest beta (arm64 + armv7).

> NB: this is the `mobile-latest` *fixed-tag* URL (`releases/download/mobile-latest/…`), **not** `releases/latest/download/…` — the latter is the desktop app's "Latest" pointer. Mobile releases are always **pre-release**, so they never affect it.

First install shows a one-time **"install from unknown sources"** prompt — expected for a sideloaded beta. Verify the download against **`SHA256SUMS.txt`** on the [`mobile-latest` release](https://github.com/welt-weit/anw-downloads/releases/tag/mobile-latest). Versioned builds (`ANW.Mobile_<version>_universal.apk`) are attached to each `mobile-v*` release for traceability.

**iOS** — via **TestFlight** (Apple doesn't permit public sideloading); the join link will be posted here once external testing is set up.

## Per-platform install notes

### macOS

Open the `.dmg`, drag **ANW Desktop** into Applications. The bundle is Apple-signed + notarised — no Gatekeeper override needed. The in-app updater downloads and installs new versions automatically; you'll see a "Restart to apply" prompt when one is ready.

### Linux

**AppImage** (recommended, distro-agnostic) is a self-contained portable runnable — no install required, no root needed:

```bash
chmod +x ANW.Desktop_amd64.AppImage
./ANW.Desktop_amd64.AppImage
```

The in-app auto-updater replaces the AppImage in place.

**Debian/Ubuntu** (`.deb`):
```bash
sudo dpkg -i ANW.Desktop_0.0.17_amd64.deb
```

**Fedora/RHEL** (`.rpm`):
```bash
sudo rpm -i ANW.Desktop-0.0.17-1.x86_64.rpm
```

`.deb` and `.rpm` installs do NOT participate in the in-app updater — re-download from this page when a new release ships. Use the AppImage if you want zero-friction updates.

### Windows

**Heads-up: SmartScreen will warn on first install.** The installer is currently unsigned (no Authenticode certificate — accepted trade-off vs. ~$300+/yr EV cert cost). When you double-click `ANW.Desktop_x64-setup.exe`:

1. Windows shows "Windows protected your PC" with a small **More info** link.
2. Click **More info** → **Run anyway**.
3. The installer runs in passive mode and lands the app under `%LOCALAPPDATA%\ANW Desktop\` — no UAC prompt, no admin needed (per-user install).
4. After install, the in-app auto-updater downloads and installs new versions silently in the background. SmartScreen typically does NOT re-prompt for in-place upgrades from the same publisher.

If your IT policy blocks unsigned installers, you'll need to whitelist this binary or wait for a future signed release.

## What's in each release

End-user installers (versioned + stable aliases):

| File                                       | Platform                | Purpose                              |
| ------------------------------------------ | ----------------------- | ------------------------------------ |
| `ANW.Desktop_<version>_aarch64.dmg`        | macOS Apple Silicon     | Installer (versioned)                |
| `ANW.Desktop_aarch64.dmg`                  | macOS Apple Silicon     | Installer (stable alias)             |
| `ANW.Desktop_<version>_x64.dmg`            | macOS Intel             | Installer (versioned)                |
| `ANW.Desktop_x64.dmg`                      | macOS Intel             | Installer (stable alias)             |
| `ANW.Desktop_<version>_amd64.AppImage`     | Linux x86_64            | Portable runnable (versioned)        |
| `ANW.Desktop_amd64.AppImage`               | Linux x86_64            | Portable runnable (stable alias)     |
| `ANW.Desktop_<version>_amd64.deb`          | Linux (Debian/Ubuntu)   | Native `.deb` package                |
| `ANW.Desktop-<version>-1.x86_64.rpm`       | Linux (Fedora/RHEL)     | Native `.rpm` package                |
| `ANW.Desktop_<version>_x64-setup.exe`      | Windows x86_64          | NSIS installer (versioned)           |
| `ANW.Desktop_x64-setup.exe`                | Windows x86_64          | NSIS installer (stable alias)        |

Auto-updater payloads (the running app fetches these directly — no need to download manually):

| File                              | Platform     | Notes                                    |
| --------------------------------- | ------------ | ---------------------------------------- |
| `*.app.tar.gz` + `.app.tar.gz.sig`| macOS        | Per-arch tarball + minisign signature    |
| `*.AppImage` + `.AppImage.sig`    | Linux        | The AppImage is its own updater payload  |
| `*-setup.exe` + `-setup.exe.sig`  | Windows      | The NSIS installer is its own payload    |
| `*.deb.sig` / `*.rpm.sig`         | Linux pkg    | Signatures for the native packages       |
| `latest.json`                     | All          | Update manifest the auto-updater fetches |

Other:

| File                              | Purpose                                          |
| --------------------------------- | ------------------------------------------------ |
| `anw-desktop-rust-sbom.cdx.json`  | Software Bill of Materials (CycloneDX, Rust deps)|

## How releases get here

A GitHub Actions job in `welt-weit/anw-desktop` builds, signs (where applicable), and notarises (macOS) each release, then mirrors all artifacts here. See [`welt-weit/anw-desktop/docs/DEPLOYMENT.md`](https://github.com/welt-weit/anw-desktop/blob/main/docs/DEPLOYMENT.md) for the full release runbook.

Manual edits to the **desktop** releases are unsupported — they'll get overwritten by the next mirror run for the same tag. (Browser extension releases use their own tags, `extension-v*`, and are not touched by the desktop mirror.)

## Verifying integrity

**macOS** installers are:

1. **Signed** with `Developer ID Application: Frank Mueller (CY8BS8Z3GB)`. Verify with `spctl --assess --type install /Applications/ANW\ Desktop.app` → should report `Notarized Developer ID`.
2. **Notarised** by Apple. The notarisation ticket is stapled to the `.app` bundle so verification works offline.

**Linux + Windows** auto-update payloads are signed with a minisign keypair whose public key is embedded in the running app. The updater verifies signatures before installing any update.

**Windows first-install** is the only platform where the binary has no chain of trust at the OS level — that's the SmartScreen warning you see. After install, updates ride the same minisign-verified channel as the other platforms.

## Security

Found a vulnerability in the app? See [security policy in the source repo](https://github.com/welt-weit/anw-desktop/blob/main/SECURITY.md). Don't open public issues for security reports.
