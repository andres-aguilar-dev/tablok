use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::config::{backup, write_json};
use crate::error::AppResult;

/// Sidebar folder (one level: folders don't nest)
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Folder {
    #[serde(default)]
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub order: i64,
    #[serde(default)]
    pub collapsed: bool,
    /// `#rrggbb` of the folder icon (gray by default)
    #[serde(default = "default_folder_color")]
    pub color: String,
}

/// Gray, the default folder color
pub const DEFAULT_FOLDER_COLOR: &str = "#6b7280";

fn default_folder_color() -> String {
    DEFAULT_FOLDER_COLOR.into()
}

/// Connection tag. The built-in ones (Production, Testing, Local) are fixed: always there, with
/// their own name and color (the UI shows the name in its language). The user's own tags can be
/// renamed, recolored and deleted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tag {
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// `#rrggbb`
    pub color: String,
    /// Production, Testing or Local
    #[serde(default)]
    pub builtin: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Library {
    pub folders: Vec<Folder>,
    pub tags: Vec<Tag>,
}

/// Color of tags whose saved color is invalid
const FALLBACK_COLOR: &str = "#6b7280";

fn builtin_tags() -> Vec<Tag> {
    [
        ("production", "Production", "#ef4444"),
        ("testing", "Testing", "#f59e0b"),
        ("local", "Local", "#22c55e"),
    ]
    .into_iter()
    .map(|(id, name, color)| Tag {
        id: id.into(),
        name: name.into(),
        color: color.into(),
        builtin: true,
    })
    .collect()
}

/// The built-in tags first, as they ship (whatever was saved for them), then the user's own tags
fn with_builtin_tags(tags: impl IntoIterator<Item = Tag>) -> Vec<Tag> {
    let builtin = builtin_tags();
    let custom: Vec<Tag> = tags
        .into_iter()
        .filter(|tag| !builtin.iter().any(|fixed| fixed.id == tag.id))
        .map(|tag| Tag { builtin: false, ..tag })
        .collect();
    builtin.into_iter().chain(custom).collect()
}

/// Sidebar folders and tag definitions, saved in `library.json` next to `connections.json`
/// (connections point to them with `folderId` / `tagId`). Same approach as `ConnectionStore`:
/// unreadable entries are skipped after backing up the file, and before every change the previous
/// file is copied to `backups/library-<timestamp>.json`.
pub struct LibraryStore {
    path: PathBuf,
    library: Mutex<Library>,
}

impl LibraryStore {
    /// Loads the library. Without a file (first launch) or with an unreadable one, the built-in
    /// tags are seeded in memory; nothing is written until the first change.
    pub fn load(path: PathBuf) -> Self {
        let library = match fs::read_to_string(&path) {
            Ok(json) => {
                let (library, complete) = parse_library(&json);
                if !complete {
                    match backup(&path, "-unreadable") {
                        Ok(Some(copy)) => eprintln!(
                            "Some saved folders or tags could not be read; the original file was backed up to {}",
                            copy.display()
                        ),
                        Ok(None) => {}
                        Err(error) => eprintln!("Could not back up {}: {error}", path.display()),
                    }
                }
                library
            }
            Err(_) => Library {
                folders: Vec::new(),
                tags: builtin_tags(),
            },
        };
        Self {
            path,
            library: Mutex::new(library),
        }
    }

    pub fn get(&self) -> Library {
        self.library.lock().unwrap().clone()
    }

    pub fn has_folder(&self, id: &str) -> bool {
        self.library
            .lock()
            .unwrap()
            .folders
            .iter()
            .any(|folder| folder.id == id)
    }

    pub fn has_tag(&self, id: &str) -> bool {
        self.library.lock().unwrap().tags.iter().any(|tag| tag.id == id)
    }

    /// Replaces the folders (new ones have an empty id), ordered as given. Returns the library and
    /// the ids of the folders that were removed. Only expanding or collapsing folders skips the backup.
    pub fn save_folders(&self, folders: Vec<Folder>) -> AppResult<(Library, Vec<String>)> {
        let mut library = self.library.lock().unwrap();
        let mut folders: Vec<Folder> = folders
            .into_iter()
            .map(|mut folder| {
                if folder.id.is_empty() {
                    folder.id = uuid::Uuid::new_v4().to_string();
                }
                folder.name = clean_name(&folder.name, "New folder");
                folder.color = clean_color(&folder.color);
                folder
            })
            .collect();
        folders.sort_by_key(|folder| folder.order);
        for (order, folder) in folders.iter_mut().enumerate() {
            folder.order = order as i64;
        }
        let removed = removed_ids(library.folders.iter().map(|f| &f.id), folders.iter().map(|f| &f.id));
        let only_collapsed = removed.is_empty()
            && folders.len() == library.folders.len()
            && folders.iter().zip(&library.folders).all(|(new, old)| {
                new.id == old.id && new.name == old.name && new.order == old.order && new.color == old.color
            });
        let mut next = library.clone();
        next.folders = folders;
        self.persist(&next, !only_collapsed)?;
        *library = next;
        Ok((library.clone(), removed))
    }

    /// Replaces the user's tags (new ones have an empty id). The built-in tags stay as they are,
    /// whatever is sent for them. Returns the library and the ids of the tags that were removed.
    pub fn save_tags(&self, tags: Vec<Tag>) -> AppResult<(Library, Vec<String>)> {
        let mut library = self.library.lock().unwrap();
        let tags = with_builtin_tags(tags.into_iter().map(|mut tag| {
            if tag.id.is_empty() {
                tag.id = uuid::Uuid::new_v4().to_string();
            }
            tag.name = clean_name(&tag.name, "Tag");
            tag.color = clean_color(&tag.color);
            tag
        }));
        let removed = removed_ids(library.tags.iter().map(|t| &t.id), tags.iter().map(|t| &t.id));
        let mut next = library.clone();
        next.tags = tags;
        self.persist(&next, true)?;
        *library = next;
        Ok((library.clone(), removed))
    }

    fn persist(&self, library: &Library, backup_first: bool) -> AppResult<()> {
        write_json(&self.path, &serde_json::to_string_pretty(library)?, backup_first)
    }
}

fn removed_ids<'a>(
    old: impl Iterator<Item = &'a String>,
    new: impl Iterator<Item = &'a String> + Clone,
) -> Vec<String> {
    old.filter(|id| !new.clone().any(|kept| kept == *id)).cloned().collect()
}

fn clean_name(name: &str, fallback: &str) -> String {
    match name.trim() {
        "" => fallback.into(),
        name => name.into(),
    }
}

/// Lowercase `#rrggbb`, or the fallback gray
fn clean_color(color: &str) -> String {
    let hex = color.trim().trim_start_matches('#');
    if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        format!("#{}", hex.to_ascii_lowercase())
    } else {
        FALLBACK_COLOR.into()
    }
}

/// Parses `library.json` entry by entry. Returns what could be read and whether everything could.
/// A file without a `tags` list (or that isn't JSON at all) gets the built-in tags.
fn parse_library(json: &str) -> (Library, bool) {
    let Ok(serde_json::Value::Object(mut root)) = serde_json::from_str::<serde_json::Value>(json) else {
        return (
            Library {
                folders: Vec::new(),
                tags: builtin_tags(),
            },
            false,
        );
    };
    let mut complete = true;
    let mut entries = |key: &str| -> Option<Vec<serde_json::Value>> {
        match root.remove(key) {
            Some(serde_json::Value::Array(entries)) => Some(entries),
            None => None,
            Some(_) => {
                complete = false;
                None
            }
        }
    };
    let folders = entries("folders");
    let tags = entries("tags");

    let mut folders: Vec<Folder> = folders.map(|f| parse_entries(f, &mut complete)).unwrap_or_default();
    folders.retain(|folder| !folder.id.is_empty());
    folders.sort_by_key(|folder| folder.order);
    let tags: Vec<Tag> = match tags {
        // Built-in tags deleted or changed by older versions come back as they ship
        Some(tags) => with_builtin_tags(
            parse_entries(tags, &mut complete)
                .into_iter()
                .filter(|tag: &Tag| !tag.id.is_empty())
                .map(|tag| Tag {
                    color: clean_color(&tag.color),
                    ..tag
                }),
        ),
        None => builtin_tags(),
    };
    (Library { folders, tags }, complete)
}

/// Entries that can be read; `complete` is cleared if any can't
fn parse_entries<T: serde::de::DeserializeOwned>(entries: Vec<serde_json::Value>, complete: &mut bool) -> Vec<T> {
    let total = entries.len();
    let parsed: Vec<T> = entries
        .into_iter()
        .filter_map(|entry| serde_json::from_value(entry).ok())
        .collect();
    *complete &= parsed.len() == total;
    parsed
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;
    use crate::config::tests::{backup_files, temp_dir};

    fn folder(id: &str, name: &str, order: i64) -> Folder {
        Folder {
            id: id.into(),
            name: name.into(),
            order,
            collapsed: false,
            color: DEFAULT_FOLDER_COLOR.into(),
        }
    }

    fn tag(id: &str, name: &str, color: &str) -> Tag {
        Tag {
            id: id.into(),
            name: name.into(),
            color: color.into(),
            builtin: false,
        }
    }

    fn tag_ids(library: &Library) -> Vec<&str> {
        library.tags.iter().map(|t| t.id.as_str()).collect()
    }

    fn library_backups(dir: &Path) -> Vec<PathBuf> {
        backup_files(dir)
            .into_iter()
            .filter(|p| p.file_name().unwrap().to_string_lossy().starts_with("library-"))
            .collect()
    }

    #[test]
    fn seeds_the_builtin_tags_without_writing() {
        let dir = temp_dir("library-seed");
        let store = LibraryStore::load(dir.join("library.json"));
        let library = store.get();
        assert!(library.folders.is_empty());
        assert_eq!(tag_ids(&library), ["production", "testing", "local"]);
        assert!(library.tags.iter().all(|t| t.builtin));
        assert_eq!(library.tags[0].color, "#ef4444");
        assert!(!dir.exists());
    }

    #[test]
    fn builtin_tags_cant_be_deleted_or_changed() {
        let dir = temp_dir("library-builtin");
        let path = dir.join("library.json");
        let store = LibraryStore::load(path.clone());
        let mut tags: Vec<Tag> = store.get().tags.into_iter().filter(|t| t.id != "testing").collect();
        tags[0].name = "Prod".into();
        tags[0].color = "#000000".into();
        let (library, removed) = store.save_tags(tags).unwrap();
        assert!(removed.is_empty());
        assert_eq!(library.tags, builtin_tags());

        LibraryStore::load(path.clone()).save_tags(vec![]).unwrap();
        assert_eq!(LibraryStore::load(path).get().tags, builtin_tags());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn builtin_tags_changed_by_older_versions_come_back() {
        let dir = temp_dir("library-old-builtin");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.json");
        let json = serde_json::json!({
            "tags": [
                { "id": "mine", "name": "Mine", "color": "#123456" },
                { "id": "production", "name": "Prod", "color": "#000000", "builtin": true }
            ]
        });
        fs::write(&path, json.to_string()).unwrap();
        let library = LibraryStore::load(path).get();
        assert_eq!(tag_ids(&library), ["production", "testing", "local", "mine"]);
        assert_eq!(library.tags[0], builtin_tags()[0]);
        assert!(!library.tags[3].builtin);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn saves_folders_and_tags_and_reloads_them() {
        let dir = temp_dir("library-roundtrip");
        let path = dir.join("library.json");
        let store = LibraryStore::load(path.clone());

        let (library, removed) = store
            .save_folders(vec![folder("", "  Clients  ", 1), folder("", "", 0)])
            .unwrap();
        assert!(removed.is_empty());
        let names: Vec<&str> = library.folders.iter().map(|f| f.name.as_str()).collect();
        assert_eq!(names, ["New folder", "Clients"]);
        assert!(library.folders.iter().all(|f| !f.id.is_empty()));
        assert_eq!(library.folders.iter().map(|f| f.order).collect::<Vec<_>>(), [0, 1]);

        let mut tags = store.get().tags;
        // A new tag can't make itself built-in, and an invalid color falls back to gray
        tags.push(Tag {
            builtin: true,
            ..tag("", "Staging", "blue")
        });
        tags.push(tag("", "  Clients ", "#AA00FF"));
        let (library, _) = store.save_tags(tags).unwrap();
        assert!(!library.tags[3].builtin);
        assert_eq!(library.tags[3].color, FALLBACK_COLOR);
        assert_eq!(library.tags[4].name, "Clients");
        assert_eq!(library.tags[4].color, "#aa00ff");

        assert_eq!(LibraryStore::load(path).get(), library);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn reports_removed_folders() {
        let dir = temp_dir("library-removed");
        let store = LibraryStore::load(dir.join("library.json"));
        store
            .save_folders(vec![folder("a", "A", 0), folder("b", "B", 1)])
            .unwrap();
        let (library, removed) = store.save_folders(vec![folder("b", "B", 0)]).unwrap();
        assert_eq!(removed, ["a"]);
        assert_eq!(library.folders, [folder("b", "B", 0)]);
        assert!(store.has_folder("b") && !store.has_folder("a"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn backs_up_before_changes_but_not_for_collapsing() {
        let dir = temp_dir("library-backups");
        let store = LibraryStore::load(dir.join("library.json"));
        // Nothing to back up the first time
        store.save_folders(vec![folder("a", "A", 0)]).unwrap();
        assert!(library_backups(&dir).is_empty());

        store.save_folders(vec![folder("a", "Renamed", 0)]).unwrap();
        assert_eq!(library_backups(&dir).len(), 1);

        let mut collapsed = folder("a", "Renamed", 0);
        collapsed.collapsed = true;
        store.save_folders(vec![collapsed]).unwrap();
        assert_eq!(library_backups(&dir).len(), 1);
        assert!(LibraryStore::load(dir.join("library.json")).get().folders[0].collapsed);

        store.save_tags(vec![tag("x", "X", "#000000")]).unwrap();
        let backups = library_backups(&dir);
        assert_eq!(backups.len(), 2);
        assert!(fs::read_to_string(&backups[1]).unwrap().contains("\"collapsed\": true"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn keeps_readable_entries_and_backs_up_a_partly_invalid_file() {
        let dir = temp_dir("library-partly-invalid");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.json");
        let json = serde_json::json!({
            "folders": [{ "id": "f", "name": "Ok", "order": 2 }, { "id": "g" }],
            "tags": [{ "id": "t", "name": "T", "color": "#123ABC" }, { "name": 3 }],
            "somethingNew": true
        })
        .to_string();
        fs::write(&path, &json).unwrap();

        let library = LibraryStore::load(path).get();
        assert_eq!(library.folders, [folder("f", "Ok", 2)]);
        assert_eq!(tag_ids(&library), ["production", "testing", "local", "t"]);
        assert_eq!(library.tags[3], tag("t", "T", "#123abc"));
        let backups = library_backups(&dir);
        assert_eq!(backups.len(), 1);
        assert!(backups[0].to_string_lossy().ends_with("-unreadable.json"));
        assert_eq!(fs::read_to_string(&backups[0]).unwrap(), json);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_corrupt_file_is_backed_up_and_reseeded() {
        let dir = temp_dir("library-corrupt");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.json");
        fs::write(&path, "[1, 2").unwrap();
        let library = LibraryStore::load(path).get();
        assert_eq!(tag_ids(&library), ["production", "testing", "local"]);
        assert!(library_backups(&dir)[0].to_string_lossy().ends_with("-unreadable.json"));
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_file_without_tags_gets_the_builtin_ones() {
        let dir = temp_dir("library-no-tags");
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("library.json");
        fs::write(&path, r#"{ "folders": [] }"#).unwrap();
        assert_eq!(tag_ids(&LibraryStore::load(path).get()).len(), 3);
        assert!(library_backups(&dir).is_empty());
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn library_and_connection_backups_are_pruned_separately() {
        let dir = temp_dir("library-prune");
        let backups = dir.join("backups");
        fs::create_dir_all(&backups).unwrap();
        for i in 0..crate::config::MAX_BACKUPS {
            fs::write(backups.join(format!("connections-00000000-{i:06}.000.json")), "[]").unwrap();
            fs::write(backups.join(format!("library-00000000-{i:06}.000.json")), "{}").unwrap();
        }
        let path = dir.join("library.json");
        fs::write(&path, r#"{ "folders": [], "tags": [] }"#).unwrap();

        LibraryStore::load(path)
            .save_folders(vec![folder("a", "A", 0)])
            .unwrap();
        let files = backup_files(&dir);
        let count = |prefix: &str| {
            files
                .iter()
                .filter(|p| p.file_name().unwrap().to_string_lossy().starts_with(prefix))
                .count()
        };
        assert_eq!(count("library-"), crate::config::MAX_BACKUPS);
        assert_eq!(count("connections-"), crate::config::MAX_BACKUPS);
        assert!(
            !files
                .iter()
                .any(|p| p.to_string_lossy().ends_with("library-00000000-000000.000.json"))
        );
        let _ = fs::remove_dir_all(dir);
    }
}
