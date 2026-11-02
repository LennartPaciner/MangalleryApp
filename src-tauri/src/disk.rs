//! Angaben zum Laufwerk für Export, Import und den Speicherort der Datenbank: freier Platz,
//! Dateisystem und Netzlaufwerk. Nur unter Windows ermittelt; anderswo liefert `volume` `None`
//! und die Prüfungen entfallen.

use std::path::Path;

/// Größte Datei, die FAT32 speichern kann (4 GiB − 1 Byte)
pub const FAT32_MAX_FILE: u64 = u32::MAX as u64;

/// Platz, der über die eigentliche Datei hinaus frei bleiben soll (WAL, Dateisystem, andere Programme)
pub const SPACE_RESERVE: u64 = 512 * 1000 * 1000;

pub struct Volume {
    /// Für den aktuellen Benutzer verfügbarer Platz in Byte
    pub free_bytes: u64,
    /// z. B. „NTFS“, „exFAT“, „FAT32“
    pub file_system: String,
    /// Netzlaufwerk oder Freigabe (\\server\freigabe)
    pub is_remote: bool,
}

impl Volume {
    pub fn is_fat32(&self) -> bool {
        self.file_system.eq_ignore_ascii_case("FAT32") || self.file_system.eq_ignore_ascii_case("FAT")
    }
}

/// Laufwerk, auf dem das (bereits vorhandene) Verzeichnis `dir` liegt
#[cfg(windows)]
pub fn volume(dir: &Path) -> Option<Volume> {
    use std::os::windows::ffi::OsStrExt;
    use std::ptr::null_mut;
    use windows_sys::Win32::Storage::FileSystem::{
        GetDiskFreeSpaceExW, GetDriveTypeW, GetVolumeInformationW, GetVolumePathNameW,
    };
    use windows_sys::Win32::System::WindowsProgramming::DRIVE_REMOTE;

    let dir: Vec<u16> = dir.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free_bytes = 0u64;
    let mut root = [0u16; 1024];
    let mut fs_name = [0u16; 64];
    // SAFETY: alle Zeiger zeigen auf lokale, nullterminierte bzw. ausreichend große Puffer
    let ok = unsafe {
        GetDiskFreeSpaceExW(dir.as_ptr(), &mut free_bytes, null_mut(), null_mut()) != 0
            && GetVolumePathNameW(dir.as_ptr(), root.as_mut_ptr(), root.len() as u32) != 0
            && GetVolumeInformationW(
                root.as_ptr(),
                null_mut(),
                0,
                null_mut(),
                null_mut(),
                null_mut(),
                fs_name.as_mut_ptr(),
                fs_name.len() as u32,
            ) != 0
    };
    if !ok {
        return None;
    }
    let len = fs_name.iter().position(|&c| c == 0).unwrap_or(fs_name.len());
    // SAFETY: `root` ist von GetVolumePathNameW nullterminiert befüllt
    let is_remote = unsafe { GetDriveTypeW(root.as_ptr()) } == DRIVE_REMOTE;
    Some(Volume {
        free_bytes,
        file_system: String::from_utf16_lossy(&fs_name[..len]),
        is_remote,
    })
}

#[cfg(not(windows))]
pub fn volume(_dir: &Path) -> Option<Volume> {
    None
}

/// Prüft, ob eine Datei mit `size` Byte im Verzeichnis `dir` Platz hat; sonst eine Meldung
/// für den Benutzer. Lässt sich das Laufwerk nicht abfragen, wird nichts geprüft.
pub fn check_room(dir: &Path, size: u64) -> Result<(), String> {
    let Some(volume) = volume(dir) else { return Ok(()) };
    if volume.is_fat32() && size > FAT32_MAX_FILE {
        return Err(format!(
            "Das Laufwerk ist mit {} formatiert und erlaubt nur Dateien bis 4 GB, die Datenbank ist aber {} groß. \
             Bitte ein Laufwerk mit exFAT oder NTFS wählen.",
            volume.file_system,
            format_size(size)
        ));
    }
    if volume.free_bytes < size + SPACE_RESERVE {
        return Err(format!(
            "Nicht genug Speicherplatz: benötigt werden etwa {}, frei sind nur {}.",
            format_size(size + SPACE_RESERVE),
            format_size(volume.free_bytes)
        ));
    }
    Ok(())
}

/// `a` und `b` (beide vorhanden) liegen auf demselben Laufwerk, eine Datei lässt sich also
/// durch Umbenennen verschieben. Im Zweifel `false` (dann wird kopiert).
#[cfg(windows)]
pub fn same_volume(a: &Path, b: &Path) -> bool {
    match (volume_root(a), volume_root(b)) {
        (Some(a), Some(b)) => a.eq_ignore_ascii_case(&b),
        _ => false,
    }
}

#[cfg(not(windows))]
pub fn same_volume(_a: &Path, _b: &Path) -> bool {
    false
}

/// Wurzel des Laufwerks, z. B. „D:\“ oder der Bereitstellungspunkt eines eingehängten Laufwerks
#[cfg(windows)]
fn volume_root(path: &Path) -> Option<String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetVolumePathNameW;

    let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut root = [0u16; 1024];
    // SAFETY: `path` ist nullterminiert, `root` ausreichend groß
    if unsafe { GetVolumePathNameW(path.as_ptr(), root.as_mut_ptr(), root.len() as u32) } == 0 {
        return None;
    }
    let len = root.iter().position(|&c| c == 0).unwrap_or(root.len());
    Some(String::from_utf16_lossy(&root[..len]))
}

/// Prüft, ob die Datenbank dauerhaft im Verzeichnis `dir` liegen kann; sonst eine Meldung für
/// den Benutzer. Die Datei wächst mit der Sammlung weit über 4 GB, und über das Netzwerk
/// funktioniert der WAL-Modus von SQLite nicht zuverlässig.
pub fn check_database_dir(dir: &Path) -> Result<(), String> {
    if !dir.is_dir() {
        return Err(format!("Der Ordner {} ist nicht erreichbar.", dir.display()));
    }
    let Some(volume) = volume(dir) else { return Ok(()) };
    if volume.is_remote {
        return Err("Netzlaufwerke werden nicht unterstützt, SQLite kann die Datenbank dort beschädigen. \
                    Bitte einen Ordner auf einem eingebauten oder per USB angeschlossenen Laufwerk wählen."
            .into());
    }
    if volume.is_fat32() {
        return Err(format!(
            "Das Laufwerk ist mit {} formatiert und erlaubt nur Dateien bis 4 GB – zu wenig für die Datenbank. \
             Bitte ein Laufwerk mit exFAT oder NTFS wählen.",
            volume.file_system
        ));
    }
    Ok(())
}

/// Bytegröße mit metrischen Präfixen wie in der Oberfläche (1 GB = 1000 MB), z. B. „1,2 GB“
pub fn format_size(bytes: u64) -> String {
    const UNITS: [&str; 5] = ["B", "kB", "MB", "GB", "TB"];
    let mut value = bytes as f64;
    let mut unit = 0;
    while value >= 1000.0 && unit < UNITS.len() - 1 {
        value /= 1000.0;
        unit += 1;
    }
    let text = if unit >= 2 { format!("{value:.1}") } else { format!("{value:.0}") };
    format!("{} {}", text.replace('.', ","), UNITS[unit])
}
