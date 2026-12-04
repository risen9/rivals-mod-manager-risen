//! The mod library: what's installed, what's enabled, profiles, and the file
//! moves that make it real on disk.
//!
//! Model: every managed mod owns a set of pak files (flat names). When enabled
//! those files live in `Paks/~mods`; when disabled they're parked in
//! `<game>/_RivalsModManager/library/<mod id>/`. Same drive, so toggling is a
//! rename. Files in `~mods` that no managed mod owns are left alone.

use crate::archive::{self, PakOption, ScanResult};
use crate::game::GamePaths;
use anyhow::{Context, Result, anyhow, bail};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModSource {
    /// "nexus" or "gamebanana".
    #[serde(default = "default_provider")]
    pub provider: String,
    pub mod_id: i64,
    pub file_id: i64,
    pub file_name: String,
    pub file_version: String,
}

fn default_provider() -> String {
    "nexus".into()
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InstalledMod {
    pub id: String,
    pub name: String,
    pub author: String,
    pub version: String,
    pub summary: String,
    pub thumbnail_url: Option<String>,
    pub category: String,
    pub source: Option<ModSource>,
    /// File names (no folders) this mod places in `~mods`.
    pub files: Vec<String>,
    pub enabled: bool,
    pub size: u64,
    pub installed_at: DateTime<Utc>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub enabled: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub mods: Vec<InstalledMod>,
    pub profiles: Vec<Profile>,
    pub active_profile: String,
    /// True after "Launch Vanilla" parked every mod; "Launch Modded" restores.
    #[serde(default)]
    pub vanilla_mode: bool,
}

impl Default for Library {
    fn default() -> Self {
        Self {
            mods: vec![],
            profiles: vec![Profile { id: "default".into(), name: "Default".into(), enabled: vec![] }],
            active_profile: "default".into(),
            vanilla_mode: false,
        }
    }
}

/// Metadata supplied by the caller when finishing an install.
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstallMeta {
    pub name: String,
    pub author: String,
    pub version: String,
    pub summary: String,
    pub thumbnail_url: Option<String>,
    pub category: String,
    pub source: Option<ModSource>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Staged {
    pub staging_id: String,
    pub scan: ScanResult,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub file: String,
    pub mods: Vec<String>,
}

pub struct Store {
    path: PathBuf,
    pub lib: Library,
}

impl Store {
    pub fn load(path: PathBuf) -> Self {
        let lib = fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        Self { path, lib }
    }

    pub fn save(&self) -> Result<()> {
        if let Some(p) = self.path.parent() {
            fs::create_dir_all(p)?;
        }
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, serde_json::to_vec_pretty(&self.lib)?)?;
        fs::rename(tmp, &self.path)?;
        Ok(())
    }

    fn find(&self, id: &str) -> Result<usize> {
        self.lib.mods.iter().position(|m| m.id == id).ok_or_else(|| anyhow!("mod not found"))
    }

    /// Bring recorded state in line with the disk (e.g. after a game update or
    /// the user moving files by hand).
    pub fn reconcile(&mut self, g: &GamePaths) {
        for m in &mut self.lib.mods {
            let in_mods = m.files.iter().all(|f| g.mods().join(f).exists());
            let in_lib = m.files.iter().all(|f| g.library().join(&m.id).join(f).exists());
            if m.enabled && !in_mods && in_lib {
                m.enabled = false;
            } else if !m.enabled && in_mods && !in_lib {
                m.enabled = true;
            }
        }
    }

    // ---------- install ----------

    #[cfg(test)]
    pub fn stage(&self, g: &GamePaths, archive_path: &Path) -> Result<Staged> {
        stage(g, archive_path)
    }

    pub fn discard_staging(&self, g: &GamePaths, staging_id: &str) {
        if is_simple_id(staging_id) {
            fs::remove_dir_all(g.staging().join(staging_id)).ok();
        }
    }

    pub fn finalize(&mut self, g: &GamePaths, staging_id: &str, choices: &[usize], meta: InstallMeta, enable: bool) -> Result<InstalledMod> {
        if !is_simple_id(staging_id) {
            bail!("bad staging id");
        }
        let dir = g.staging().join(staging_id);
        let scan = archive::scan(&dir)?;
        let chosen: Vec<&PakOption> = choices.iter().filter_map(|i| scan.options.get(*i)).collect();
        if chosen.is_empty() {
            bail!("Pick at least one option to install.");
        }

        // Flatten, refusing two picks that ship the same file name.
        let mut files: BTreeMap<String, PathBuf> = BTreeMap::new();
        for opt in &chosen {
            for rel in &opt.files {
                let name = archive::file_name(rel);
                if files.insert(name.clone(), dir.join(rel)).is_some() {
                    bail!("Two of the chosen options both contain {name}. Pick only one of them.");
                }
            }
        }

        // Reinstalling or updating a file from the same mod page replaces the
        // old copy: same file id, or the same pak names (a newer version).
        // Other components of that mod (different paks) stay installed.
        if let Some(src) = &meta.source {
            let new_names: HashSet<String> = files.keys().map(|n| n.to_lowercase()).collect();
            let replaced: Vec<String> = self
                .lib
                .mods
                .iter()
                .filter(|m| {
                    m.source.as_ref().is_some_and(|s| s.provider == src.provider && s.mod_id == src.mod_id)
                        && (m.source.as_ref().is_some_and(|s| s.file_id == src.file_id) || m.files.iter().any(|f| new_names.contains(&f.to_lowercase())))
                })
                .map(|m| m.id.clone())
                .collect();
            for old in replaced {
                self.uninstall(g, &old)?;
            }
        }

        let owned: HashSet<String> = self.lib.mods.iter().flat_map(|m| m.files.iter().map(|f| f.to_lowercase())).collect();
        for name in files.keys() {
            if owned.contains(&name.to_lowercase()) {
                let other = self.lib.mods.iter().find(|m| m.files.iter().any(|f| f.eq_ignore_ascii_case(name))).map(|m| m.name.clone()).unwrap_or_default();
                bail!("{name} is already installed by \"{other}\". Uninstall that first or pick a different option.");
            }
            if g.mods().join(name).exists() {
                bail!("{name} is already in ~mods (installed outside this app). Remove or import it first.");
            }
        }

        let id = uuid::Uuid::new_v4().to_string();
        let lib_dir = g.library().join(&id);
        fs::create_dir_all(&lib_dir)?;
        let mut size = 0;
        for (name, src) in &files {
            size += fs::metadata(src).map(|m| m.len()).unwrap_or(0);
            move_file(src, &lib_dir.join(name))?;
        }
        fs::remove_dir_all(&dir).ok();

        let m = InstalledMod {
            id: id.clone(),
            name: if meta.name.is_empty() { "Unnamed mod".into() } else { meta.name },
            author: meta.author,
            version: meta.version,
            summary: meta.summary,
            thumbnail_url: meta.thumbnail_url,
            category: meta.category,
            source: meta.source,
            files: files.into_keys().collect(),
            enabled: false,
            size,
            installed_at: Utc::now(),
        };
        self.lib.mods.push(m);
        if enable {
            self.set_enabled(g, &id, true)?;
        }
        self.save()?;
        Ok(self.lib.mods[self.find(&id)?].clone())
    }

    // ---------- enable / disable ----------

    fn place(&mut self, g: &GamePaths, idx: usize, enable: bool) -> Result<()> {
        let m = &self.lib.mods[idx];
        if m.enabled == enable {
            return Ok(());
        }
        let parked = g.library().join(&m.id);
        let (from, to) = if enable { (parked, g.mods()) } else { (g.mods(), parked) };
        fs::create_dir_all(&to)?;
        for f in &m.files {
            if enable && to.join(f).exists() {
                bail!("{f} already exists in ~mods; another mod uses the same file name.");
            }
        }
        for f in &m.files {
            let src = from.join(f);
            if src.exists() {
                move_file(&src, &to.join(f)).with_context(|| format!("moving {f}"))?;
            }
        }
        self.lib.mods[idx].enabled = enable;
        Ok(())
    }

    pub fn set_enabled(&mut self, g: &GamePaths, id: &str, enable: bool) -> Result<()> {
        let idx = self.find(id)?;
        self.place(g, idx, enable)?;
        self.lib.vanilla_mode = false;
        let active = self.lib.active_profile.clone();
        if let Some(p) = self.lib.profiles.iter_mut().find(|p| p.id == active) {
            p.enabled.retain(|x| x != id);
            if enable {
                p.enabled.push(id.to_string());
            }
        }
        self.save()
    }

    pub fn uninstall(&mut self, g: &GamePaths, id: &str) -> Result<()> {
        let idx = self.find(id)?;
        self.place(g, idx, false)?;
        fs::remove_dir_all(g.library().join(id)).ok();
        self.lib.mods.remove(idx);
        for p in &mut self.lib.profiles {
            p.enabled.retain(|x| x != id);
        }
        self.save()
    }

    // ---------- profiles ----------

    fn apply_set(&mut self, g: &GamePaths, want: &HashSet<String>) -> Result<()> {
        // Disable first so file-name clashes between profiles can't block enables.
        for i in 0..self.lib.mods.len() {
            if !want.contains(&self.lib.mods[i].id) {
                self.place(g, i, false)?;
            }
        }
        for i in 0..self.lib.mods.len() {
            if want.contains(&self.lib.mods[i].id) {
                self.place(g, i, true)?;
            }
        }
        Ok(())
    }

    pub fn apply_profile(&mut self, g: &GamePaths, profile_id: &str) -> Result<()> {
        let p = self.lib.profiles.iter().find(|p| p.id == profile_id).ok_or_else(|| anyhow!("profile not found"))?;
        let want: HashSet<String> = p.enabled.iter().cloned().collect();
        self.apply_set(g, &want)?;
        self.lib.active_profile = profile_id.to_string();
        self.lib.vanilla_mode = false;
        self.save()
    }

    pub fn create_profile(&mut self, name: &str, copy_current: bool) -> Result<Profile> {
        let enabled = if copy_current { self.lib.mods.iter().filter(|m| m.enabled).map(|m| m.id.clone()).collect() } else { vec![] };
        let p = Profile { id: uuid::Uuid::new_v4().to_string(), name: name.trim().to_string(), enabled };
        self.lib.profiles.push(p.clone());
        self.save()?;
        Ok(p)
    }

    pub fn rename_profile(&mut self, id: &str, name: &str) -> Result<()> {
        let p = self.lib.profiles.iter_mut().find(|p| p.id == id).ok_or_else(|| anyhow!("profile not found"))?;
        p.name = name.trim().to_string();
        self.save()
    }

    pub fn delete_profile(&mut self, id: &str) -> Result<()> {
        if self.lib.profiles.len() <= 1 {
            bail!("You need at least one profile.");
        }
        if self.lib.active_profile == id {
            bail!("Switch to another profile before deleting this one.");
        }
        self.lib.profiles.retain(|p| p.id != id);
        self.save()
    }

    /// Park every mod for a clean game launch without touching the profile.
    pub fn vanilla(&mut self, g: &GamePaths) -> Result<()> {
        self.apply_set(g, &HashSet::new())?;
        self.lib.vanilla_mode = true;
        self.save()
    }

    pub fn modded(&mut self, g: &GamePaths) -> Result<()> {
        let active = self.lib.active_profile.clone();
        self.apply_profile(g, &active)
    }

    // ---------- inspection ----------

    /// Pak sets in `~mods` that this app doesn't manage (e.g. from Vortex).
    pub fn unmanaged(&self, g: &GamePaths) -> Vec<String> {
        let owned: HashSet<String> = self.lib.mods.iter().filter(|m| m.enabled).flat_map(|m| m.files.iter().map(|f| f.to_lowercase())).collect();
        let mut out: Vec<String> = fs::read_dir(g.mods())
            .map(|rd| {
                rd.filter_map(|e| e.ok())
                    .filter(|e| e.file_type().map(|t| t.is_file()).unwrap_or(false))
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .filter(|n| !owned.contains(&n.to_lowercase()))
                    .collect()
            })
            .unwrap_or_default();
        out.sort();
        out
    }

    /// Adopt an unmanaged pak set (by stem) found in `~mods`.
    pub fn import_unmanaged(&mut self, g: &GamePaths, stem: &str) -> Result<InstalledMod> {
        let files: Vec<String> = self.unmanaged(g).into_iter().filter(|n| Path::new(n).file_stem().is_some_and(|s| s.to_string_lossy() == stem)).collect();
        if files.is_empty() {
            bail!("nothing to import");
        }
        let size = files.iter().map(|f| fs::metadata(g.mods().join(f)).map(|m| m.len()).unwrap_or(0)).sum();
        let m = InstalledMod {
            id: uuid::Uuid::new_v4().to_string(),
            name: stem.trim_end_matches("_P").trim_end_matches(|c: char| c.is_ascii_digit()).trim_end_matches('_').to_string(),
            author: String::new(),
            version: String::new(),
            summary: "Imported from ~mods".into(),
            thumbnail_url: None,
            category: String::new(),
            source: None,
            files,
            enabled: true,
            size,
            installed_at: Utc::now(),
        };
        let active = self.lib.active_profile.clone();
        if let Some(p) = self.lib.profiles.iter_mut().find(|p| p.id == active) {
            p.enabled.push(m.id.clone());
        }
        self.lib.mods.push(m.clone());
        self.save()?;
        Ok(m)
    }

    /// Mods whose file names collide. With flat names this can only happen
    /// across disabled mods (enabled ones can't share a file on disk).
    /// Delete files in ~mods that no managed mod owns (by file stem).
    pub fn delete_unmanaged(&self, g: &GamePaths, stem: &str) -> Result<usize> {
        let files: Vec<String> = self.unmanaged(g).into_iter().filter(|n| Path::new(n).file_stem().is_some_and(|s| s.to_string_lossy() == stem)).collect();
        for f in &files {
            fs::remove_file(g.mods().join(f))?;
        }
        Ok(files.len())
    }

    /// Folder that holds a mod's files right now.
    pub fn mod_dir(&self, g: &GamePaths, id: &str) -> Result<PathBuf> {
        let m = &self.lib.mods[self.find(id)?];
        Ok(if m.enabled { g.mods() } else { g.library().join(&m.id) })
    }

    pub fn conflicts(&self) -> Vec<Conflict> {
        let mut by_file: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for m in &self.lib.mods {
            for f in &m.files {
                by_file.entry(f.to_lowercase()).or_default().push(m.name.clone());
            }
        }
        by_file.into_iter().filter(|(_, v)| v.len() > 1).map(|(file, mods)| Conflict { file, mods }).collect()
    }
}

/// Extract an archive (or copy a bare .pak set) into a fresh staging folder
/// and list the installable options.
pub fn stage(g: &GamePaths, archive_path: &Path) -> Result<Staged> {
    let staging_id = uuid::Uuid::new_v4().to_string();
    let dir = g.staging().join(&staging_id);
    if archive::is_archive(archive_path) {
        archive::extract_recursive(archive_path, &dir)?;
    } else {
        // A bare .pak picked by the user: stage it alongside its siblings.
        fs::create_dir_all(&dir)?;
        let stem = archive_path.file_stem().unwrap_or_default().to_string_lossy().to_string();
        let parent = archive_path.parent().ok_or_else(|| anyhow!("bad path"))?;
        for ext in archive::PAK_EXTS {
            let p = parent.join(format!("{stem}.{ext}"));
            if p.exists() {
                fs::copy(&p, dir.join(p.file_name().unwrap()))?;
            }
        }
    }
    let scan = archive::scan(&dir)?;
    if scan.options.is_empty() {
        fs::remove_dir_all(&dir).ok();
        if !scan.ignored.is_empty() {
            bail!(
                "This archive has no .pak files, only {}. It's probably a loader or tool; install it by hand.",
                scan.ignored.join(", ")
            );
        }
        bail!("No .pak/.utoc/.ucas files found in this archive.");
    }
    Ok(Staged { staging_id, scan })
}

/// Zip every file in ~mods (paks are already compressed, so store them as is).
pub fn backup_mods(g: &GamePaths, dest: &Path) -> Result<usize> {
    let out = fs::File::create(dest).with_context(|| format!("creating {}", dest.display()))?;
    let mut zip = zip::ZipWriter::new(out);
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored).large_file(true);
    let mut n = 0;
    for e in walkdir::WalkDir::new(g.mods()).into_iter().filter_map(|e| e.ok()).filter(|e| e.file_type().is_file()) {
        let rel = e.path().strip_prefix(g.mods())?.to_string_lossy().replace('\\', "/");
        zip.start_file(rel, opts)?;
        std::io::copy(&mut fs::File::open(e.path())?, &mut zip)?;
        n += 1;
    }
    zip.finish()?;
    Ok(n)
}

/// Put files from a backup zip back into ~mods. Never overwrites: files that
/// already exist are skipped. Restored files show up as "not managed" until
/// the user imports them.
pub fn restore_mods(g: &GamePaths, src: &Path) -> Result<(usize, usize)> {
    let mut zip = zip::ZipArchive::new(fs::File::open(src)?)?;
    fs::create_dir_all(g.mods())?;
    let (mut restored, mut skipped) = (0, 0);
    for i in 0..zip.len() {
        let mut entry = zip.by_index(i)?;
        if entry.is_dir() {
            continue;
        }
        let Some(name) = entry.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string())) else { continue };
        let lower = name.to_lowercase();
        if ![".pak", ".utoc", ".ucas", ".sig"].iter().any(|ext| lower.ends_with(ext)) {
            continue;
        }
        let to = g.mods().join(&name);
        if to.exists() {
            skipped += 1;
            continue;
        }
        std::io::copy(&mut entry, &mut fs::File::create(&to)?)?;
        restored += 1;
    }
    Ok((restored, skipped))
}

fn is_simple_id(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Rename, falling back to copy+delete across drives.
pub fn move_file(from: &Path, to: &Path) -> Result<()> {
    if let Some(p) = to.parent() {
        fs::create_dir_all(p)?;
    }
    if fs::rename(from, to).is_err() {
        fs::copy(from, to)?;
        fs::remove_file(from)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn fake_game() -> (PathBuf, GamePaths) {
        let root = std::env::temp_dir().join(format!("rmm-game-{}", uuid::Uuid::new_v4()));
        let g = GamePaths::new(&root);
        fs::create_dir_all(g.mods()).unwrap();
        (root, g)
    }

    fn make_zip(path: &Path, names: &[&str]) {
        let f = fs::File::create(path).unwrap();
        let mut z = zip::ZipWriter::new(f);
        for n in names {
            z.start_file(*n, zip::write::SimpleFileOptions::default()).unwrap();
            z.write_all(b"data").unwrap();
        }
        z.finish().unwrap();
    }

    #[test]
    fn backup_restore_and_delete_unmanaged() {
        let (root, g) = fake_game();
        fs::create_dir_all(g.mods()).unwrap();
        fs::write(g.mods().join("Loose_P.pak"), b"x").unwrap();
        fs::write(g.mods().join("Loose_P.utoc"), b"y").unwrap();
        let zip = root.join("backup.zip");
        assert_eq!(backup_mods(&g, &zip).unwrap(), 2);
        let st = Store::load(root.join("lib.json"));
        assert_eq!(st.delete_unmanaged(&g, "Loose_P").unwrap(), 2);
        assert!(st.unmanaged(&g).is_empty());
        assert_eq!(restore_mods(&g, &zip).unwrap(), (2, 0));
        assert_eq!(restore_mods(&g, &zip).unwrap(), (0, 2));
        fs::remove_dir_all(root).ok();
    }

    #[test]
    fn install_toggle_profiles_uninstall() {
        let (root, g) = fake_game();
        let mut s = Store::load(root.join("library.json"));

        let z = root.join("a.zip");
        make_zip(&z, &["Opt A/Skin_9999999_P.pak", "Opt A/Skin_9999999_P.utoc", "Opt A/Skin_9999999_P.ucas", "Opt B/Skin_9999999_P.pak"]);
        let st = s.stage(&g, &z).unwrap();
        assert_eq!(st.scan.options.len(), 2);
        assert!(s.finalize(&g, &st.staging_id, &[0, 1], InstallMeta::default(), true).is_err());
        let m = s.finalize(&g, &st.staging_id, &[0], InstallMeta { name: "Skin".into(), ..Default::default() }, true).unwrap();
        assert!(g.mods().join("Skin_9999999_P.utoc").exists());
        assert_eq!(s.lib.profiles[0].enabled, vec![m.id.clone()]);

        s.set_enabled(&g, &m.id, false).unwrap();
        assert!(!g.mods().join("Skin_9999999_P.pak").exists());
        assert!(g.library().join(&m.id).join("Skin_9999999_P.pak").exists());

        let p2 = s.create_profile("Empty", false).unwrap();
        s.set_enabled(&g, &m.id, true).unwrap();
        s.apply_profile(&g, &p2.id).unwrap();
        assert!(!g.mods().join("Skin_9999999_P.pak").exists());
        s.apply_profile(&g, "default").unwrap();
        assert!(g.mods().join("Skin_9999999_P.pak").exists());

        s.vanilla(&g).unwrap();
        assert!(!g.mods().join("Skin_9999999_P.pak").exists());
        s.modded(&g).unwrap();
        assert!(g.mods().join("Skin_9999999_P.pak").exists());

        // Unmanaged files are reported and can be imported.
        fs::write(g.mods().join("Other_P.pak"), b"x").unwrap();
        assert_eq!(s.unmanaged(&g), vec!["Other_P.pak".to_string()]);
        s.import_unmanaged(&g, "Other_P").unwrap();
        assert!(s.unmanaged(&g).is_empty());

        // Reload from disk keeps state.
        let s2 = Store::load(root.join("library.json"));
        assert_eq!(s2.lib.mods.len(), 2);

        // Two components of one Nexus mod live side by side; a newer file
        // with the same paks replaces its older copy.
        let src = |file_id| Some(ModSource { provider: "nexus".into(), mod_id: 7, file_id, file_name: String::new(), file_version: String::new() });
        let za = root.join("c1.zip");
        make_zip(&za, &["Body_P.pak"]);
        let zb = root.join("c2.zip");
        make_zip(&zb, &["Hair_P.pak"]);
        let st = s.stage(&g, &za).unwrap();
        s.finalize(&g, &st.staging_id, &[0], InstallMeta { name: "Body".into(), source: src(1), ..Default::default() }, true).unwrap();
        let st = s.stage(&g, &zb).unwrap();
        s.finalize(&g, &st.staging_id, &[0], InstallMeta { name: "Hair".into(), source: src(2), ..Default::default() }, true).unwrap();
        assert!(g.mods().join("Body_P.pak").exists() && g.mods().join("Hair_P.pak").exists());
        let zc = root.join("c1v2.zip");
        make_zip(&zc, &["Body_P.pak"]);
        let st = s.stage(&g, &zc).unwrap();
        s.finalize(&g, &st.staging_id, &[0], InstallMeta { name: "Body v2".into(), source: src(3), ..Default::default() }, true).unwrap();
        assert_eq!(s.lib.mods.iter().filter(|m| m.source.as_ref().is_some_and(|x| x.mod_id == 7)).count(), 2);

        s.uninstall(&g, &m.id).unwrap();
        assert!(!g.mods().join("Skin_9999999_P.pak").exists());
        assert!(!g.library().join(&m.id).exists());
        fs::remove_dir_all(&root).ok();
    }
}
