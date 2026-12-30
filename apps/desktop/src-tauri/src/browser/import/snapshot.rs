//! The private copy a cookie database is read from, so the other browser's
//! files are only ever read, and never opened by SQLite.

use super::Blocked;
use rusqlite::{Connection, OpenFlags};
use std::{
    fs::File,
    io::{self, Read},
    path::{Path, PathBuf},
};
use tempfile::TempDir;

/// The most a cookie database may weigh, so a wrong file can't fill memory.
const LARGEST: u64 = 512 * 1024 * 1024;

/// A copy in a folder only this user can open, removed when it's dropped,
/// whatever happened in between.
pub struct Snapshot {
    _folder: TempDir,
    path: PathBuf,
}

impl Snapshot {
    /// Opens the copy. It's ours, so SQLite may replay its journal into it.
    pub fn open(&self) -> Result<Connection, Blocked> {
        Connection::open_with_flags(&self.path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|_| Blocked::UnknownFormat)
    }

    #[cfg(test)]
    pub fn folder(&self) -> &Path {
        self._folder.path()
    }
}

/// Reads a file of another browser, telling a missing permission apart.
pub fn read_file(path: &Path) -> Result<Vec<u8>, Blocked> {
    let file = File::open(path).map_err(|error| denied(&error))?;
    let size = file.metadata().map_err(|error| denied(&error))?.len();
    if size > LARGEST {
        return Err(Blocked::UnknownFormat);
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(LARGEST)
        .read_to_end(&mut bytes)
        .map_err(|error| denied(&error))?;
    Ok(bytes)
}

/// macOS's privacy protection refuses with `EPERM`, which Full Disk Access
/// fixes. `EACCES` is the file's own permissions, which it doesn't.
pub fn denied(error: &io::Error) -> Blocked {
    #[cfg(unix)]
    if error.raw_os_error() == Some(libc::EPERM) {
        return Blocked::NeedsFullDiskAccess;
    }
    match error.kind() {
        io::ErrorKind::NotFound => Blocked::UnknownProfile,
        _ => Blocked::ReadFailed,
    }
}

/// Copies a SQLite database and its write-ahead log, after making sure no
/// program holds it.
pub fn copy_database(path: &Path) -> Result<Snapshot, Blocked> {
    let wal = sibling(path, "-wal");
    let shm = sibling(path, "-shm");
    if is_locked(path)? || (shm.exists() && is_locked(&shm)?) {
        return Err(Blocked::DatabaseLocked);
    }
    let database = read_file(path)?;
    let log = match read_file(&wal) {
        Ok(log) => Some(log),
        Err(Blocked::UnknownProfile) => None,
        Err(blocked) => return Err(blocked),
    };
    let mut builder = tempfile::Builder::new();
    builder.prefix("rcode-cookie-import-");
    #[cfg(unix)]
    builder.permissions(std::os::unix::fs::PermissionsExt::from_mode(0o700));
    let folder = builder.tempdir().map_err(|_| Blocked::ReadFailed)?;
    let copy = folder.path().join("Cookies");
    write_private(&copy, &database)?;
    if let Some(log) = log {
        write_private(&sibling(&copy, "-wal"), &log)?;
    }
    Ok(Snapshot {
        _folder: folder,
        path: copy,
    })
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(suffix);
    PathBuf::from(name)
}

fn write_private(path: &Path, bytes: &[u8]) -> Result<(), Blocked> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut file = options.open(path).map_err(|_| Blocked::ReadFailed)?;
    file.write_all(bytes).map_err(|_| Blocked::ReadFailed)
}

/// Whether another program holds a lock on the file, which is how SQLite
/// says a database is in use. Asking needs no more than reading it.
#[cfg(unix)]
pub fn is_locked(path: &Path) -> Result<bool, Blocked> {
    use std::os::fd::AsRawFd;
    let file = File::open(path).map_err(|error| denied(&error))?;
    // SAFETY: a zeroed `flock` is a valid value, filled in below.
    let mut lock: libc::flock = unsafe { std::mem::zeroed() };
    lock.l_type = libc::F_WRLCK as _;
    lock.l_whence = libc::SEEK_SET as _;
    lock.l_start = 0;
    lock.l_len = 0;
    // SAFETY: the descriptor is open for as long as `file` lives, and `lock`
    // is a valid `flock` that F_GETLK only writes into.
    let result = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETLK, &mut lock) };
    if result == -1 {
        return Ok(false);
    }
    Ok(lock.l_type as i32 != libc::F_UNLCK as i32)
}

#[cfg(not(unix))]
pub fn is_locked(_path: &Path) -> Result<bool, Blocked> {
    Ok(false)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::{
        io::{BufRead, BufReader, Write},
        process::{Command, Stdio},
    };

    fn database(folder: &Path) -> PathBuf {
        let path = folder.join("Cookies");
        let connection = Connection::open(&path).unwrap();
        connection
            .execute_batch(
                "pragma journal_mode = wal; create table t (a); insert into t values (1);",
            )
            .unwrap();
        // Left open, so the last write is only in the log.
        std::mem::forget(connection);
        path
    }

    #[test]
    fn reads_a_private_copy_and_removes_it() {
        let source = tempfile::tempdir().unwrap();
        let path = database(source.path());
        let before = std::fs::read(&path).unwrap();
        let snapshot = copy_database(&path).unwrap();
        let folder = snapshot.folder().to_path_buf();
        let mode = std::os::unix::fs::PermissionsExt::mode(
            &std::fs::metadata(&folder).unwrap().permissions(),
        );
        assert_eq!(mode & 0o077, 0, "only this user can open it");
        let count: i64 = snapshot
            .open()
            .unwrap()
            .query_row("select count(*) from t", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1, "the log came along");
        drop(snapshot);
        assert!(!folder.exists());
        assert_eq!(
            std::fs::read(&path).unwrap(),
            before,
            "the source is as it was"
        );
    }

    #[test]
    fn says_what_keeps_a_file_from_being_read() {
        let folder = tempfile::tempdir().unwrap();
        assert!(matches!(
            copy_database(&folder.path().join("missing")),
            Err(Blocked::UnknownProfile)
        ));
        let eperm = io::Error::from_raw_os_error(libc::EPERM);
        assert_eq!(denied(&eperm), Blocked::NeedsFullDiskAccess);
        let eacces = io::Error::from_raw_os_error(libc::EACCES);
        assert_eq!(denied(&eacces), Blocked::ReadFailed);
    }

    /// Holds a lock on `RCODE_HOLD_LOCK` for the test below, from another
    /// process, since a process never sees its own locks.
    #[test]
    #[ignore = "a helper of finds_a_database_another_program_holds"]
    fn hold_lock() {
        let Some(path) = std::env::var_os("RCODE_HOLD_LOCK") else {
            return;
        };
        let connection = Connection::open(path).unwrap();
        connection.execute_batch("begin exclusive;").unwrap();
        println!("locked");
        std::io::stdout().flush().unwrap();
        let mut line = String::new();
        let _ = std::io::stdin().read_line(&mut line);
    }

    #[test]
    fn finds_a_database_another_program_holds() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("Cookies");
        Connection::open(&path)
            .unwrap()
            .execute_batch("create table t (a);")
            .unwrap();
        assert!(!is_locked(&path).unwrap());
        let mut holder = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "browser::import::snapshot::tests::hold_lock"])
            .args(["--ignored", "--nocapture", "--test-threads=1"])
            .env("RCODE_HOLD_LOCK", &path)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap();
        let mut output = BufReader::new(holder.stdout.take().unwrap());
        let mut line = String::new();
        while output.read_line(&mut line).unwrap() > 0 && !line.contains("locked") {
            line.clear();
        }
        assert!(line.contains("locked"), "the helper ran");
        assert!(is_locked(&path).unwrap());
        assert!(matches!(copy_database(&path), Err(Blocked::DatabaseLocked)));
        drop(holder.stdin.take());
        holder.wait().unwrap();
        assert!(!is_locked(&path).unwrap());
    }
}
