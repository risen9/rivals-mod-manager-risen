//! Extracting mod archives and finding the installable pak sets inside them.

use anyhow::{Context, Result, anyhow, bail};
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use walkdir::WalkDir;

const ARCHIVE_EXTS: &[&str] = &["zip", "7z", "rar"];
/// Files that belong to an Unreal pak mod.
pub const PAK_EXTS: &[&str] = &["pak", "utoc", "ucas", "sig"];

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

pub fn is_archive(p: &Path) -> bool {
    ARCHIVE_EXTS.contains(&ext_of(p).as_str())
}

/// Extract `archive` into `dest`, then extract any archives nested inside it
/// (many mods ship a zip of zips, one per option).
pub fn extract_recursive(archive: &Path, dest: &Path) -> Result<()> {
    extract_one(archive, dest)?;
    for _ in 0..3 {
        let nested: Vec<PathBuf> = WalkDir::new(dest)
            .into_iter()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_type().is_file() && is_archive(e.path()))
            .map(|e| e.into_path())
            .collect();
        if nested.is_empty() {
            break;
        }
        for n in nested {
            let stem = n.file_stem().map(|s| s.to_string_lossy().to_string()).unwrap_or_default();
            let target = n.parent().unwrap_or(dest).join(stem);
            extract_one(&n, &target)?;
            fs::remove_file(&n).ok();
        }
    }
    Ok(())
}

fn extract_one(archive: &Path, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest)?;
    match ext_of(archive).as_str() {
        "zip" => {
            let f = fs::File::open(archive)?;
            let mut z = zip::ZipArchive::new(f).context("not a valid zip file")?;
            for i in 0..z.len() {
                let mut entry = z.by_index(i)?;
                let Some(rel) = entry.enclosed_name() else { continue };
                let out = dest.join(rel);
                if entry.is_dir() {
                    fs::create_dir_all(&out)?;
                } else {
                    if let Some(p) = out.parent() {
                        fs::create_dir_all(p)?;
                    }
                    let mut w = fs::File::create(&out)?;
                    std::io::copy(&mut entry, &mut w)?;
                }
            }
        }
        "7z" => {
            sevenz_rust2::decompress_file(archive, dest).map_err(|e| anyhow!("7z extraction failed: {e}"))?;
            ensure_contained(dest)?;
        }
        "rar" => {
            let mut a = unrar::Archive::new(archive)
                .open_for_processing()
                .map_err(|e| anyhow!("rar open failed: {e}"))?;
            while let Some(header) = a.read_header().map_err(|e| anyhow!("rar read failed: {e}"))? {
                let rel = header.entry().filename.clone();
                if !is_safe_relative(&rel) {
                    a = header.skip().map_err(|e| anyhow!("{e}"))?;
                    continue;
                }
                a = if header.entry().is_file() {
                    let out = dest.join(&rel);
                    if let Some(p) = out.parent() {
                        fs::create_dir_all(p)?;
                    }
                    header.extract_to(&out).map_err(|e| anyhow!("rar extract failed: {e}"))?
                } else {
                    header.skip().map_err(|e| anyhow!("{e}"))?
                };
            }
        }
        other => bail!("unsupported archive type: .{other}"),
    }
    Ok(())
}

fn is_safe_relative(p: &Path) -> bool {
    !p.is_absolute() && p.components().all(|c| matches!(c, Component::Normal(_) | Component::CurDir))
}

/// Defence in depth for extractors we don't control: nothing may escape `dest`.
fn ensure_contained(dest: &Path) -> Result<()> {
    let root = dest.canonicalize()?;
    for e in WalkDir::new(dest).into_iter().filter_map(|e| e.ok()) {
        if !e.path().canonicalize()?.starts_with(&root) {
            bail!("archive tried to write outside its folder");
        }
    }
    Ok(())
}

/// One installable choice found in an archive: the pak files in one folder.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PakOption {
    /// Folder inside the archive ("" for the root).
    pub label: String,
    /// Paths relative to the staging folder.
    pub files: Vec<String>,
    pub size: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ScanResult {
    pub options: Vec<PakOption>,
    /// DLLs/ASIs etc. that we deliberately don't install automatically.
    pub ignored: Vec<String>,
}

/// Group pak/utoc/ucas files by folder. Each folder is one option the user can pick.
pub fn scan(staging: &Path) -> Result<ScanResult> {
    let mut groups: BTreeMap<String, PakOption> = BTreeMap::new();
    let mut ignored = vec![];
    for e in WalkDir::new(staging).into_iter().filter_map(|e| e.ok()) {
        if !e.file_type().is_file() {
            continue;
        }
        let rel = e.path().strip_prefix(staging)?.to_path_buf();
        let rel_s = rel.to_string_lossy().replace('\\', "/");
        let ext = ext_of(&rel);
        if PAK_EXTS.contains(&ext.as_str()) {
            let folder = rel.parent().map(|p| p.to_string_lossy().replace('\\', "/")).unwrap_or_default();
            let g = groups.entry(folder.clone()).or_insert_with(|| PakOption { label: folder, files: vec![], size: 0 });
            g.size += e.metadata().map(|m| m.len()).unwrap_or(0);
            g.files.push(rel_s);
        } else if ["dll", "asi", "exe"].contains(&ext.as_str()) {
            ignored.push(rel_s);
        }
    }
    // A folder with only .sig files isn't a mod.
    let options: Vec<PakOption> = groups
        .into_values()
        .filter(|g| g.files.iter().any(|f| f.to_lowercase().ends_with(".pak")))
        .collect();
    Ok(ScanResult { options, ignored })
}

/// Last path segment of a `/`-separated relative path.
pub fn file_name(rel: &str) -> String {
    rel.rsplit('/').next().unwrap_or(rel).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn zip_roundtrip_and_scan() {
        let tmp = std::env::temp_dir().join(format!("rmm-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).unwrap();
        let zpath = tmp.join("m.zip");
        {
            let f = fs::File::create(&zpath).unwrap();
            let mut z = zip::ZipWriter::new(f);
            let o = zip::write::SimpleFileOptions::default();
            for name in ["Red/Hero_9999999_P.pak", "Red/Hero_9999999_P.utoc", "Red/Hero_9999999_P.ucas", "Blue/Hero_9999999_P.pak", "readme.txt", "Blue/evil.dll"] {
                z.start_file(name, o).unwrap();
                z.write_all(b"x").unwrap();
            }
            z.finish().unwrap();
        }
        let out = tmp.join("out");
        extract_recursive(&zpath, &out).unwrap();
        let s = scan(&out).unwrap();
        assert_eq!(s.options.len(), 2);
        assert_eq!(s.options[1].label, "Red");
        assert_eq!(s.options[1].files.len(), 3);
        assert_eq!(s.ignored, vec!["Blue/evil.dll".to_string()]);
        fs::remove_dir_all(&tmp).ok();
    }
}
