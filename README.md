# Rivals Mod Manager

A desktop mod manager for **Marvel Rivals** on Windows, with a built-in mod browser. The layout and feature set follow [Deadlock Mod Manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager). The code here is written from scratch and doesn't reuse any of its code or branding.

## Features

- **Mods Store** with a source switcher:
  - **Nexus Mods**: search, category filter, sorting, full descriptions and file lists. Premium accounts install in one click. Free accounts click "Slow download" on the Nexus page, and the `nxm://` link it opens comes back to the app and installs automatically.
  - **GameBanana**: search, hero categories and sorting. No account or key needed, and every install is one click.
- **One-click install**: downloads, unpacks `.zip`, `.7z` and `.rar` files (including archives inside archives), and places `.pak`, `.utoc` and `.ucas` sets in `Paks\~mods`. When an archive has several variants, the app asks which ones to install.
- **Enable/disable** instantly. Disabled mods move to `MarvelRivals\_RivalsModManager\library`, which is on the same drive and outside `Paks`, so the game never loads them.
- **Profiles**: named sets of enabled mods that you can switch between.
- **Launch Modded / Launch Vanilla**: Vanilla parks every mod before it starts the game through Steam, and Modded restores your active profile.
- **Update checks** for mods installed from either store.
- **Game setup checks**: finds the game through Steam's library folders, and checks for the ASI loader, the UTOC signature bypass and the Project Galacta loader. It also flags unknown `.asi` plugins and Vortex deployments.
- **Install from file** for archives or loose `.pak` files you've already downloaded.
- Files in `~mods` that the app didn't install are left alone. They're listed under My Mods, where you can import them.

## How Marvel Rivals mods are laid out

| What | Where |
| --- | --- |
| Pak mods | `MarvelGame\Marvel\Content\Paks\~mods` |
| Project Galacta loader | `MarvelGame\Marvel\Content\Paks` (`!ProjectGalacta_9999999_P.*`) |
| SIG bypass | `MarvelGame\Marvel\Binaries\Win64\dsound.dll` + `plugins\MarvelRivalsUTOCSignatureBypass.asi` |

The app manages pak mods only. Install loaders such as the SIG bypass by hand. The Dashboard links to their pages.

## Stack

Tauri 2 (Rust) · React 19 + TypeScript · Tailwind CSS 4 · Zustand · TanStack Query

```
src/                 React UI
  lib/sources/       one file per mod site (Nexus, GameBanana). Add new sites here.
  pages/             Dashboard, Mods Store, My Mods, Downloads, Settings
src-tauri/src/
  game.rs            game detection and loader status
  archive.rs         zip/7z/rar extraction and pak-set discovery
  mods.rs            library, enable/disable, profiles (unit-tested)
  nexus.rs           Nexus GraphQL + v1 download links, nxm:// parsing
  gamebanana.rs      GameBanana apiv11
  lib.rs             Tauri commands, downloads, deep links
```

## Development

```sh
pnpm install
pnpm tauri dev          # run the app
cd src-tauri && cargo test
pnpm tauri build        # NSIS installer in src-tauri/target/release/bundle/nsis
```

Each push to `main` builds a Windows installer in GitHub Actions. Download it from the run's **Artifacts**.

### Releases and auto-update

To ship an update, bump `version` in `package.json` and push to `main`. CI then builds a signed installer and publishes the `vX.Y.Z` GitHub Release with a `latest.json`. Installed apps check that file at startup and update in one click.

Signing uses the `TAURI_SIGNING_PRIVATE_KEY` repository secret. Its public half is `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`. If you lose the private key, installed copies can't verify new updates and have to be reinstalled by hand once you set up a new key.

## Data

- Settings and library: `%APPDATA%\app.rivalsmodmanager.desktop\`
- Your Nexus API key is stored only in that settings file.

Fan-made tool, not affiliated with NetEase, Marvel, Nexus Mods or GameBanana.
