use crate::worker::EngineError;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Computes a deterministic 64-bit FNV-1a hex hash over normalized PoB 2 XML,
/// ignoring CRLF differences and volatile calculated stat lines.
pub fn normalized_xml_hash(xml: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for raw_line in xml.replace("\r\n", "\n").lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty()
            || trimmed.starts_with("<PlayerStat ")
            || trimmed.starts_with("<MinionStat ")
            || trimmed.starts_with("<FullDPSSkill ")
        {
            continue;
        }
        for b in trimmed.as_bytes() {
            hash ^= *b as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash ^= b'\n' as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct LibrarySettings {
    pub custom_builds_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedBuildMeta {
    pub rel_path: String,
    pub name: String,
    pub folder: String,
    pub level: u32,
    pub class_name: String,
    pub ascend_class_name: String,
    pub modified_epoch_s: u64,
    pub xml_hash: String,
    /// The file cannot be read as a Path of Building 2 build.
    pub damaged: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryState {
    pub builds_dir: String,
    pub default_builds_dir: String,
    pub is_custom_dir: bool,
    pub pob2_detected_dir: Option<String>,
    pub pob2_build_count: usize,
    /// The builds saved last in Path of Building 2, newest first.
    pub pob2_recent: Vec<SavedBuildMeta>,
    pub folders: Vec<String>,
    pub builds: Vec<SavedBuildMeta>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pob2ImportResult {
    pub imported: usize,
    pub skipped: usize,
    pub source_dir: String,
    pub target_dir: String,
}

fn home_dir() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(p) = std::env::var("USERPROFILE") {
            if !p.trim().is_empty() {
                return PathBuf::from(p);
            }
        }
    }
    if let Ok(p) = std::env::var("HOME") {
        if !p.trim().is_empty() {
            return PathBuf::from(p);
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

pub fn default_builds_dir() -> PathBuf {
    #[cfg(windows)]
    {
        home_dir().join("Documents").join("PathTune").join("Builds")
    }
    #[cfg(not(windows))]
    {
        home_dir()
            .join(".local")
            .join("share")
            .join("pathtune")
            .join("Builds")
    }
}

fn settings_file_path() -> PathBuf {
    #[cfg(windows)]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            if !appdata.trim().is_empty() {
                return PathBuf::from(appdata).join("PathTune").join("settings.json");
            }
        }
        home_dir()
            .join("AppData")
            .join("Roaming")
            .join("PathTune")
            .join("settings.json")
    }
    #[cfg(not(windows))]
    {
        home_dir()
            .join(".config")
            .join("pathtune")
            .join("settings.json")
    }
}

pub fn detect_classic_pob2_builds_dir() -> Option<PathBuf> {
    // shortcut: a "Build save path" changed in Path of Building is not found, because its settings
    // file also holds the player's login. Upgrade when players ask for it.
    let mut documents = vec![home_dir().join("Documents")];
    if let Some(one_drive) = std::env::var_os("OneDrive").filter(|v| !v.is_empty()) {
        documents.push(PathBuf::from(one_drive).join("Documents"));
    }
    let found: Vec<PathBuf> = documents
        .iter()
        .flat_map(|d| {
            ["Path of Building (PoE2)", "Path of Building Community (PoE2)"].map(|n| d.join(n).join("Builds"))
        })
        .filter(|d| d.is_dir())
        .collect();
    // An old, empty folder must not hide the one in use
    found.iter().find(|d| count_xml_files(d) > 0).or(found.first()).cloned()
}

/// Reads one build from the Path of Building 2 folder. That folder is never written to.
pub fn read_pob2_build(rel_path: &str) -> Result<(String, String), EngineError> {
    let dir = detect_classic_pob2_builds_dir()
        .ok_or_else(|| EngineError::Lua("No Path of Building 2 builds folder was found on this PC.".into()))?;
    read_build_from(&dir, rel_path)
}

pub fn load_settings() -> LibrarySettings {
    let path = settings_file_path();
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(s) = serde_json::from_str::<LibrarySettings>(&raw) {
            return s;
        }
    }
    LibrarySettings::default()
}

pub fn save_settings(settings: &LibrarySettings) -> Result<(), EngineError> {
    let path = settings_file_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let body = serde_json::to_string_pretty(settings)
        .map_err(|e| EngineError::Ipc(format!("settings serialize error: {}", e)))?;
    fs::write(path, body)?;
    Ok(())
}

pub fn active_builds_dir() -> (PathBuf, bool) {
    let settings = load_settings();
    if let Some(custom) = settings.custom_builds_dir {
        let trimmed = custom.trim();
        if !trimmed.is_empty() {
            return (PathBuf::from(trimmed), true);
        }
    }
    (default_builds_dir(), false)
}

fn sanitize_rel_path(rel: &str, force_xml_ext: bool) -> Result<PathBuf, EngineError> {
    let cleaned = rel.trim().replace('\\', "/");
    if cleaned.is_empty() {
        return Err(EngineError::Lua("Build path cannot be empty.".into()));
    }
    let mut out = PathBuf::new();
    for comp in Path::new(&cleaned).components() {
        match comp {
            Component::Normal(os) => {
                let s = os.to_string_lossy();
                let safe: String = s
                    .chars()
                    .map(|c| match c {
                        ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
                        _ => c,
                    })
                    .collect();
                if !safe.is_empty() && safe != "." && safe != ".." {
                    out.push(safe);
                }
            }
            Component::CurDir => {}
            _ => {
                return Err(EngineError::Lua(
                    "Invalid build path (parent directory traversal is not allowed).".into(),
                ));
            }
        }
    }
    if out.as_os_str().is_empty() {
        return Err(EngineError::Lua("Invalid build name.".into()));
    }
    if force_xml_ext {
        let is_xml = out
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("xml"))
            .unwrap_or(false);
        if !is_xml {
            let mut fname = out.file_name().unwrap_or_default().to_os_string();
            fname.push(".xml");
            out.set_file_name(fname);
        }
    }
    Ok(out)
}

fn extract_xml_attr(xml_head: &str, attr: &str) -> Option<String> {
    let needle = format!("{}=\"", attr);
    let idx = xml_head.find(&needle)?;
    let rest = &xml_head[idx + needle.len()..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

/// First `max` bytes of `s`, shortened so the cut never lands inside a multi-byte character.
pub(crate) fn safe_head(s: &str, max: usize) -> &str {
    let mut end = s.len().min(max);
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

fn parse_build_meta(root: &Path, full_path: &Path) -> Option<SavedBuildMeta> {
    let rel = full_path.strip_prefix(root).ok()?;
    let rel_str = rel.to_string_lossy().replace('\\', "/");
    let folder = rel
        .parent()
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_default();
    let name = full_path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Untitled".into());

    let modified_epoch_s = fs::metadata(full_path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);

    // Read file for header metadata + normalized content hash
    let mut level = 1u32;
    let mut class_name = String::new();
    let mut ascend_class_name = String::new();
    let mut xml_hash = String::new();
    let mut damaged = true;
    if let Ok(raw) = fs::read_to_string(full_path) {
        xml_hash = normalized_xml_hash(&raw);
        damaged = crate::worker::validate_pob_xml(&raw).is_err();
        let head = safe_head(&raw, 2048);
        if let Some(build_pos) = head.find("<Build") {
            let slice = &head[build_pos..];
            let end_tag = slice.find('>').unwrap_or(slice.len());
            let tag = &slice[..end_tag];
            if let Some(lv) = extract_xml_attr(tag, "level") {
                level = lv.parse().unwrap_or(1);
            }
            if let Some(cn) = extract_xml_attr(tag, "className") {
                class_name = cn;
            }
            if let Some(an) = extract_xml_attr(tag, "ascendClassName") {
                ascend_class_name = an;
            }
        }
    }

    Some(SavedBuildMeta {
        rel_path: rel_str,
        name,
        folder,
        level,
        class_name,
        ascend_class_name,
        modified_epoch_s,
        xml_hash,
        damaged,
    })
}

fn walk_builds(root: &Path, dir: &Path, folders: &mut Vec<String>, builds: &mut Vec<SavedBuildMeta>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
            if fname.starts_with('.') {
                continue;
            }
        }
        if p.is_dir() {
            if let Ok(rel) = p.strip_prefix(root) {
                let s = rel.to_string_lossy().replace('\\', "/");
                if !s.is_empty() && !s.starts_with('.') {
                    folders.push(s);
                }
            }
            walk_builds(root, &p, folders, builds);
        } else if p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("xml"))
            .unwrap_or(false)
        {
            if let Some(meta) = parse_build_meta(root, &p) {
                builds.push(meta);
            }
        }
    }
}

fn count_xml_files(dir: &Path) -> usize {
    xml_files(dir).len()
}

/// The builds saved last, newest first. Only these are opened, so a big folder stays fast.
pub fn newest_builds_in(dir: &Path, max: usize) -> Vec<SavedBuildMeta> {
    let mut files: Vec<(SystemTime, PathBuf)> = xml_files(dir)
        .into_iter()
        .filter_map(|p| Some((fs::metadata(&p).ok()?.modified().ok()?, p)))
        .collect();
    files.sort_by(|a, b| b.cmp(a));
    files.iter().take(max).filter_map(|(_, p)| parse_build_meta(dir, p)).collect()
}

fn xml_files(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return found;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            found.extend(xml_files(&p));
        } else if p
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("xml"))
            .unwrap_or(false)
        {
            found.push(p);
        }
    }
    found
}

pub fn list_library_in(builds_dir: &Path, is_custom: bool) -> Result<LibraryState, EngineError> {
    fs::create_dir_all(builds_dir)?;
    let mut folders = Vec::new();
    let mut builds = Vec::new();
    walk_builds(builds_dir, builds_dir, &mut folders, &mut builds);
    folders.sort();
    builds.sort_by(|a, b| {
        b.modified_epoch_s
            .cmp(&a.modified_epoch_s)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let pob2 = detect_classic_pob2_builds_dir();
    let pob2_count = pob2.as_ref().map(|d| count_xml_files(d)).unwrap_or(0);
    let pob2_recent = pob2.as_ref().map(|d| newest_builds_in(d, 5)).unwrap_or_default();

    Ok(LibraryState {
        builds_dir: builds_dir.to_string_lossy().into_owned(),
        default_builds_dir: default_builds_dir().to_string_lossy().into_owned(),
        is_custom_dir: is_custom,
        pob2_detected_dir: pob2.map(|d| d.to_string_lossy().into_owned()),
        pob2_build_count: pob2_count,
        pob2_recent,
        folders,
        builds,
    })
}

pub fn list_library() -> Result<LibraryState, EngineError> {
    let (dir, is_custom) = active_builds_dir();
    list_library_in(&dir, is_custom)
}

pub fn save_build_to(root: &Path, rel_path: &str, xml: &str) -> Result<SavedBuildMeta, EngineError> {
    fs::create_dir_all(root)?;
    let safe_rel = sanitize_rel_path(rel_path, true)?;
    let full = root.join(&safe_rel);
    if let Some(parent) = full.parent() {
        fs::create_dir_all(parent)?;
    }
    // Backup previous version before replacing
    if full.is_file() {
        let bak_name = format!(
            "{}.bak",
            full.file_name().unwrap_or_default().to_string_lossy()
        );
        let bak = full.with_file_name(bak_name);
        let _ = fs::copy(&full, &bak);
    }
    // Atomic write via temp file + sync_all + rename
    let tmp_name = format!(
        "{}.tmp",
        full.file_name().unwrap_or_default().to_string_lossy()
    );
    let tmp = full.with_file_name(tmp_name);
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(xml.as_bytes())?;
        f.sync_all()?;
    }
    fs::rename(&tmp, &full)?;
    parse_build_meta(root, &full)
        .ok_or_else(|| EngineError::Lua("Saved build could not be indexed.".into()))
}

/// Saves an imported character without ever replacing a build that is already there.
/// Picks "Name.xml", then "Name (import 2).xml" and so on. An identical earlier import is reused.
pub fn save_import_to(root: &Path, name: &str, xml: &str) -> Result<SavedBuildMeta, EngineError> {
    let safe: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == ' ' || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let stem = match safe.trim() {
        "" => "Imported Character",
        s => s,
    };
    let hash = normalized_xml_hash(xml);
    let mut rel = format!("{}.xml", stem);
    let mut idx = 2;
    loop {
        let full = root.join(&rel);
        if !full.exists() {
            return save_build_to(root, &rel, xml);
        }
        if let Some(meta) = parse_build_meta(root, &full).filter(|m| m.xml_hash == hash) {
            return Ok(meta);
        }
        rel = format!("{} (import {}).xml", stem, idx);
        idx += 1;
    }
}

/// Saves under a new file name, never over an existing file.
pub fn save_new_build(root: &Path, name: &str, xml: &str) -> Result<SavedBuildMeta, EngineError> {
    let stem: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || " _-()".contains(c) { c } else { '_' })
        .collect();
    let stem = stem.trim();
    let mut rel = format!("{}.xml", stem);
    let mut idx = 2;
    while root.join(&rel).exists() {
        rel = format!("{} {}.xml", stem, idx);
        idx += 1;
    }
    save_build_to(root, &rel, xml)
}

pub fn read_build_from(root: &Path, rel_path: &str) -> Result<(String, String), EngineError> {
    let safe_rel = sanitize_rel_path(rel_path, true)?;
    let full = root.join(&safe_rel);
    if !full.is_file() {
        return Err(EngineError::Lua(format!("Build not found: {}", rel_path)));
    }
    let xml = fs::read_to_string(&full)?;
    let name = full
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "Saved Build".into());
    Ok((name, xml))
}

pub fn delete_build_from(root: &Path, rel_path: &str) -> Result<(), EngineError> {
    let safe_rel = sanitize_rel_path(rel_path, true)?;
    let full = root.join(&safe_rel);
    if full.is_file() {
        let trash_dir = root.join(".trash");
        fs::create_dir_all(&trash_dir)?;
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let fname = full.file_name().unwrap_or_default().to_string_lossy();
        let dest = trash_dir.join(format!("{}_{}", ts, fname));
        if fs::rename(&full, &dest).is_err() {
            fs::copy(&full, &dest)?;
            fs::remove_file(&full)?;
        }
    }
    Ok(())
}

pub fn rename_build_in(
    root: &Path,
    old_rel_path: &str,
    new_rel_path: &str,
) -> Result<SavedBuildMeta, EngineError> {
    let old_rel = sanitize_rel_path(old_rel_path, true)?;
    let new_rel = sanitize_rel_path(new_rel_path, true)?;
    let old_full = root.join(&old_rel);
    let new_full = root.join(&new_rel);
    if !old_full.is_file() {
        return Err(EngineError::Lua(format!("Build not found: {}", old_rel_path)));
    }
    // Changing only capital letters points at the same file on Windows, so that stays allowed
    let same_file = matches!(
        (old_full.canonicalize(), new_full.canonicalize()),
        (Ok(a), Ok(b)) if a == b
    );
    if new_full.exists() && !same_file {
        return Err(EngineError::Lua(format!(
            "A build named \"{}\" already exists. Choose a different name.",
            new_full.file_stem().unwrap_or_default().to_string_lossy()
        )));
    }
    if let Some(parent) = new_full.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&old_full, &new_full)?;
    parse_build_meta(root, &new_full)
        .ok_or_else(|| EngineError::Lua("Renamed build could not be indexed.".into()))
}

pub fn duplicate_build_in(
    root: &Path,
    rel_path: &str,
    new_name: Option<&str>,
) -> Result<SavedBuildMeta, EngineError> {
    let (orig_name, xml) = read_build_from(root, rel_path)?;
    let safe_old = sanitize_rel_path(rel_path, true)?;
    let parent = safe_old.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let target_stem = new_name
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(String::from)
        .unwrap_or_else(|| format!("{} (Copy)", orig_name));
    let mut candidate = parent.join(format!("{}.xml", target_stem));
    let mut idx = 2;
    while root.join(&candidate).exists() {
        candidate = parent.join(format!("{} ({}).xml", target_stem, idx));
        idx += 1;
    }
    save_build_to(root, &candidate.to_string_lossy(), &xml)
}

pub fn create_folder_in(root: &Path, rel_folder: &str) -> Result<String, EngineError> {
    fs::create_dir_all(root)?;
    let safe_rel = sanitize_rel_path(rel_folder, false)?;
    let full = root.join(&safe_rel);
    fs::create_dir_all(&full)?;
    Ok(safe_rel.to_string_lossy().replace('\\', "/"))
}

pub fn set_custom_builds_dir(custom_dir: Option<String>) -> Result<LibraryState, EngineError> {
    let mut settings = load_settings();
    let cleaned = custom_dir
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(ref dir) = cleaned {
        fs::create_dir_all(dir)?;
    }
    settings.custom_builds_dir = cleaned;
    save_settings(&settings)?;
    list_library()
}

pub fn safe_copy_import_from(source: &Path, target: &Path) -> Result<Pob2ImportResult, EngineError> {
    if !source.is_dir() {
        return Err(EngineError::Lua(format!(
            "Source PoB 2 Builds folder not found: {}",
            source.display()
        )));
    }
    if source.canonicalize().ok() == target.canonicalize().ok() {
        return Ok(Pob2ImportResult {
            imported: 0,
            skipped: 0,
            source_dir: source.to_string_lossy().into_owned(),
            target_dir: target.to_string_lossy().into_owned(),
        });
    }
    fs::create_dir_all(target)?;
    let mut imported = 0usize;
    let mut skipped = 0usize;

    fn copy_dir_rec(
        src_root: &Path,
        src_dir: &Path,
        dst_root: &Path,
        imported: &mut usize,
        skipped: &mut usize,
    ) -> Result<(), EngineError> {
        for entry in fs::read_dir(src_dir)?.flatten() {
            let p = entry.path();
            if p.is_dir() {
                copy_dir_rec(src_root, &p, dst_root, imported, skipped)?;
            } else if p
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("xml"))
                .unwrap_or(false)
            {
                let rel = p.strip_prefix(src_root).unwrap_or(&p);
                let mut dst = dst_root.join(rel);
                if let Some(parent) = dst.parent() {
                    fs::create_dir_all(parent)?;
                }
                let stem = dst
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_else(|| "Build".into());
                let src_bytes = fs::read(&p)?;
                let mut idx = 1;
                let mut already_there = false;
                // Never copy over a file that differs: it may hold the user's own changes
                while dst.exists() {
                    if fs::read(&dst).is_ok_and(|b| b == src_bytes) {
                        already_there = true;
                        break;
                    }
                    dst.set_file_name(if idx == 1 {
                        format!("{} (PoB2 Import).xml", stem)
                    } else {
                        format!("{} (PoB2 Import {}).xml", stem, idx)
                    });
                    idx += 1;
                }
                if already_there {
                    *skipped += 1;
                    continue;
                }
                fs::copy(&p, &dst)?;
                *imported += 1;
            }
        }
        Ok(())
    }

    copy_dir_rec(source, source, target, &mut imported, &mut skipped)?;
    Ok(Pob2ImportResult {
        imported,
        skipped,
        source_dir: source.to_string_lossy().into_owned(),
        target_dir: target.to_string_lossy().into_owned(),
    })
}

pub fn import_classic_pob2_builds(custom_source: Option<&str>) -> Result<Pob2ImportResult, EngineError> {
    let source = match custom_source.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        Some(p) => PathBuf::from(p),
        None => detect_classic_pob2_builds_dir().ok_or_else(|| {
            EngineError::Lua(
                "No classic Path of Building 2 Builds folder was detected on this PC.".into(),
            )
        })?,
    };
    let (target, _) = active_builds_dir();
    safe_copy_import_from(&source, &target)
}
