<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="96" alt="Rivals Mod Manager icon" />

# Rivals Mod Manager

**A fast, simple mod manager for Marvel Rivals, with a built-in mod browser.**

Browse Nexus Mods and GameBanana inside the app, install with one click, and switch mod setups in seconds.

[![Latest release](https://img.shields.io/github/v/release/risen9/rivals-mod-manager-risen?label=download&color=f5c518)](https://github.com/risen9/rivals-mod-manager-risen/releases/latest)
[![Build](https://img.shields.io/github/actions/workflow/status/risen9/rivals-mod-manager-risen/build.yml?branch=main)](https://github.com/risen9/rivals-mod-manager-risen/actions/workflows/build.yml)
![Platform](https://img.shields.io/badge/platform-Windows%2010%2F11-0d0f14)

<img src="docs/screenshots/store.png" alt="Mods Store" width="900" />

</div>

## Features

- **Built-in Mods Store.** Browse, search and preview mods from **Nexus Mods** and **GameBanana** without leaving the app, and switch sources with one click.
- **Filters that actually help.** Filter by hero, category, updated or uploaded date, minimum likes or endorsements, downloads, file size, author and tag, or hide mods you already have.
- **One-click installs.** The app downloads the archive, unpacks `.zip`, `.7z` and `.rar` files (including archives inside archives) and puts the `.pak`, `.utoc` and `.ucas` files in the right place. If a mod ships several variants, it asks which ones you want.
- **Enable or disable instantly.** Mods you turn off are moved out of the game's folder, not deleted, so turning them back on takes no time.
- **Profiles.** Keep named sets of mods, such as "Ranked-safe" or "Funny skins", and switch between them.
- **Launch Modded / Launch Vanilla.** Vanilla mode moves every mod out of the game's folder before it starts the game, and Modded puts your profile back.
- **Update checks.** See which installed mods have newer files on their mod page.
- **Setup checks.** The app finds your game automatically and checks that the signature bypass and the optional Project Galacta loader are installed. It also warns about unknown `.asi` plugins.
- **Plays nicely with existing setups.** Mods already in `~mods`, for example ones Vortex put there, stay untouched until you choose to import them.
- **Auto-updates.** New versions install with one click, and each update is signature-checked.

<table>
  <tr>
    <td><img src="docs/screenshots/filters.png" alt="Store filters" /></td>
    <td><img src="docs/screenshots/library.png" alt="My Mods with profiles" /></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/dashboard.png" alt="Dashboard with setup checks" /></td>
    <td><img src="docs/screenshots/settings.png" alt="Settings" /></td>
  </tr>
</table>

## Getting started

1. Download the latest **`Rivals.Mod.Manager_x.y.z_x64-setup.exe`** from [Releases](https://github.com/risen9/rivals-mod-manager-risen/releases/latest) and run it. No admin rights needed.
2. Open the app. It finds Marvel Rivals through Steam on its own. If it doesn't, go to **Settings → Game → Browse…** and pick the `MarvelRivals` folder.
3. Check the **Dashboard**. Pak mods need the **signature bypass** (the [Rivals SIG Bypasser](https://www.nexusmods.com/marvelrivals/mods/2940)) in `MarvelGame\Marvel\Binaries\Win64`. The Dashboard shows whether it's installed and links to it if it's missing.
4. Browse the **Mods Store**, press **Install** on a file, and hit **Launch Modded**.

### Using Nexus Mods

Nexus requires a personal API key. Get yours at [nexusmods.com/settings/api-keys](https://www.nexusmods.com/settings/api-keys) and paste it in **Settings → Nexus Mods**.

- **Premium accounts** install with one click, right from the app.
- **Free accounts** turn on **"Handle Mod Manager Download links"** in Settings. **Install** then opens the mod's page, and after you click **Slow download**, the app finishes the install by itself.

GameBanana needs no account or key.

## How it works

Marvel Rivals loads pak mods from `MarvelGame\Marvel\Content\Paks\~mods`. Rivals Mod Manager:

| | |
| --- | --- |
| **Enabled mods** | live in `Paks\~mods`, where the game loads them |
| **Disabled mods** | move to `MarvelRivals\_RivalsModManager\library`. That's on the same drive, so toggling is instant, and it's outside `Paks`, so the game never loads them |
| **Settings & library** | `%APPDATA%\app.rivalsmodmanager.desktop\`. Your Nexus API key stays on your PC |

The app only touches files it installed. Loaders such as the signature bypass and Project Galacta are left for you to install yourself.

## FAQ

**Can I get banned for using mods?**
Marvel Rivals doesn't officially support mods. Cosmetic, client-side mods are widely used, but anything that changes gameplay is risky, and so are some "unblocker" plugins. Use **Launch Vanilla** when you want a clean game. Mod at your own risk.

**Some mods don't show up in a hero's category on Nexus.**
Nexus has categories for only some heroes, and many hero mods sit under plain "Characters". The **Hero** filter matches both the hero's category and the hero's name in the mod title.

**Can I keep using Vortex?**
Yes, but don't manage the same mod in both apps. Files Vortex placed in `~mods` show up under **My Mods** as "not managed", and you can import them.

**The app says a file "already exists in ~mods".**
Two mods ship a pak with the same file name, and only one of them can be enabled at a time. Disable or uninstall the other one first.

## Building from source

Requirements: [Node.js 22+](https://nodejs.org/), [pnpm](https://pnpm.io/), [Rust](https://rustup.rs/) and the [Tauri prerequisites for Windows](https://tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm tauri dev           # run the app in development mode
cd src-tauri && cargo test
pnpm tauri build         # installer: src-tauri/target/release/bundle/nsis
```

### Project layout

```
src/                     React + TypeScript UI (Tailwind CSS, Zustand, TanStack Query)
  lib/sources/           one adapter per mod site. Add new sites here
  pages/                 Dashboard, Mods Store, My Mods, Downloads, Settings
src-tauri/src/           Rust backend (Tauri 2)
  game.rs                game detection and loader checks
  archive.rs             zip/7z/rar extraction, finding pak sets
  mods.rs                library, enable/disable, profiles (unit-tested)
  nexus.rs, gamebanana.rs  API clients
  lib.rs                 commands, downloads, nxm:// links
```

### Releasing

Bump `version` in `package.json` and push to `main`. GitHub Actions builds the installer, signs it with the `TAURI_SIGNING_PRIVATE_KEY` repository secret, and publishes a release with a `latest.json` that installed apps update from.

## Contributing

Bug reports and pull requests are welcome. Please open an [issue](https://github.com/risen9/rivals-mod-manager-risen/issues) describing the problem: include your app version (Settings → About) and, for install problems, the mod's link.

## Credits

- Inspired by the design of [Deadlock Mod Manager](https://github.com/deadlock-mod-manager/deadlock-mod-manager). No code or branding was copied from it.
- Mod data comes from the [Nexus Mods](https://www.nexusmods.com/games/marvelrivals) and [GameBanana](https://gamebanana.com/games/21533) APIs. Thanks to the mod authors who make everything here possible.

---

<sub>Rivals Mod Manager is a fan-made project and is not affiliated with or endorsed by NetEase Games, Marvel, Nexus Mods or GameBanana. Marvel Rivals is a trademark of its respective owners.</sub>
