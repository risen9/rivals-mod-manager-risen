//! Locating the Marvel Rivals install and inspecting its mod-related state.

use serde::Serialize;
use std::path::{Path, PathBuf};

pub const STEAM_APP_ID: &str = "2767030";
pub const GAME_FOLDER: &str = "MarvelRivals";

/// Well-known paths inside a Marvel Rivals install.
pub struct GamePaths {
    pub root: PathBuf,
}

impl GamePaths {
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }
    pub fn paks(&self) -> PathBuf {
        self.root.join("MarvelGame").join("Marvel").join("Content").join("Paks")
    }
    pub fn mods(&self) -> PathBuf {
        self.paks().join("~mods")
    }
    pub fn win64(&self) -> PathBuf {
        self.root.join("MarvelGame").join("Marvel").join("Binaries").join("Win64")
    }
    /// Where disabled mods are parked. Kept on the same drive as the game so
    /// enabling/disabling is an instant rename instead of a copy, and outside
    /// `Paks` so the engine never mounts them.
    pub fn library(&self) -> PathBuf {
        self.root.join("_RivalsModManager").join("library")
    }
    pub fn staging(&self) -> PathBuf {
        self.root.join("_RivalsModManager").join("staging")
    }
    pub fn is_valid(&self) -> bool {
        self.paks().is_dir()
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LoaderStatus {
    pub installed: bool,
    pub files: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus {
    pub game_path: Option<String>,
    pub valid: bool,
    pub mods_dir_exists: bool,
    /// Project Galacta loader paks in the Paks root.
    pub galacta: LoaderStatus,
    /// Ultimate ASI Loader (dsound.dll) in Win64.
    pub asi_loader: LoaderStatus,
    /// The UTOC signature bypass .asi in Win64/plugins.
    pub sig_bypass: LoaderStatus,
    /// Any other .asi plugins (may be unblockers with ban risk).
    pub other_asi: Vec<String>,
    /// True when another manager (Vortex) has deployed files into the game.
    pub vortex_detected: bool,
}

const ASI_LOADER_NAMES: &[&str] = &["dsound.dll", "winmm.dll", "version.dll", "dinput8.dll"];

fn list_names(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().to_string())
                .collect()
        })
        .unwrap_or_default()
}

pub fn status(game_path: Option<&str>) -> GameStatus {
    let empty = LoaderStatus { installed: false, files: vec![] };
    let Some(gp) = game_path else {
        return GameStatus {
            game_path: None,
            valid: false,
            mods_dir_exists: false,
            galacta: empty.clone(),
            asi_loader: empty.clone(),
            sig_bypass: empty,
            other_asi: vec![],
            vortex_detected: false,
        };
    };
    let paths = GamePaths::new(gp);

    let galacta_files: Vec<String> = list_names(&paths.paks())
        .into_iter()
        .filter(|n| n.to_lowercase().contains("projectgalacta"))
        .collect();

    let win64 = list_names(&paths.win64());
    let loader_files: Vec<String> = win64
        .iter()
        .filter(|n| ASI_LOADER_NAMES.contains(&n.to_lowercase().as_str()))
        .cloned()
        .collect();
    let vortex_detected = win64.iter().any(|n| n.starts_with("vortex.deployment"));

    let plugins = list_names(&paths.win64().join("plugins"));
    let (bypass, other): (Vec<String>, Vec<String>) = plugins
        .into_iter()
        .filter(|n| n.to_lowercase().ends_with(".asi"))
        .partition(|n| {
            let l = n.to_lowercase();
            l.contains("signaturebypass") || l.contains("sigbypass")
        });

    GameStatus {
        game_path: Some(gp.to_string()),
        valid: paths.is_valid(),
        mods_dir_exists: paths.mods().is_dir(),
        galacta: LoaderStatus { installed: !galacta_files.is_empty(), files: galacta_files },
        asi_loader: LoaderStatus { installed: !loader_files.is_empty(), files: loader_files },
        sig_bypass: LoaderStatus { installed: !bypass.is_empty(), files: bypass },
        other_asi: other,
        vortex_detected,
    }
}

/// Try to find the game through Steam's library folders, then by scanning drives.
pub fn detect() -> Option<String> {
    for lib in steam_libraries() {
        let candidate = lib.join("steamapps").join("common").join(GAME_FOLDER);
        if GamePaths::new(&candidate).is_valid() {
            return Some(candidate.to_string_lossy().to_string());
        }
    }
    #[cfg(windows)]
    for letter in b'C'..=b'Z' {
        let drive = format!("{}:\\", letter as char);
        for sub in [
            "SteamLibrary\\steamapps\\common",
            "Steam\\steamapps\\common",
            "Program Files (x86)\\Steam\\steamapps\\common",
            "Program Files\\Steam\\steamapps\\common",
            "Games\\SteamLibrary\\steamapps\\common",
        ] {
            let candidate = Path::new(&drive).join(sub).join(GAME_FOLDER);
            if GamePaths::new(&candidate).is_valid() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn steam_libraries() -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = vec![];
    #[cfg(windows)]
    {
        use winreg::RegKey;
        use winreg::enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE};
        if let Ok(k) = RegKey::predef(HKEY_CURRENT_USER).open_subkey("Software\\Valve\\Steam") {
            if let Ok(p) = k.get_value::<String, _>("SteamPath") {
                roots.push(PathBuf::from(p.replace('/', "\\")));
            }
        }
        if let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey("SOFTWARE\\WOW6432Node\\Valve\\Steam") {
            if let Ok(p) = k.get_value::<String, _>("InstallPath") {
                roots.push(PathBuf::from(p));
            }
        }
    }
    #[cfg(not(windows))]
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(Path::new(&home).join(".steam/steam"));
        roots.push(Path::new(&home).join(".local/share/Steam"));
    }

    let mut libs = roots.clone();
    for root in &roots {
        let vdf = root.join("steamapps").join("libraryfolders.vdf");
        if let Ok(text) = std::fs::read_to_string(&vdf) {
            libs.extend(parse_library_paths(&text));
        }
    }
    libs.dedup();
    libs
}

/// Pull every `"path"  "..."` value out of libraryfolders.vdf.
fn parse_library_paths(vdf: &str) -> Vec<PathBuf> {
    vdf.lines()
        .filter_map(|line| {
            let parts: Vec<&str> = line.split('"').collect();
            // ["\t\t", "path", "\t\t", "F:\\\\SteamLibrary", ""]
            if parts.len() >= 4 && parts[1].eq_ignore_ascii_case("path") {
                Some(PathBuf::from(parts[3].replace("\\\\", "\\")))
            } else {
                None
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_vdf_paths() {
        let vdf = "\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"C:\\\\Program Files (x86)\\\\Steam\"\n\t}\n\t\"1\"\n\t{\n\t\t\"path\"\t\t\"F:\\\\SteamLibrary\"\n\t}\n}";
        let p = parse_library_paths(vdf);
        assert_eq!(p, vec![PathBuf::from("C:\\Program Files (x86)\\Steam"), PathBuf::from("F:\\SteamLibrary")]);
    }
}
