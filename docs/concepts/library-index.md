# The library index

The JSON records and downloaded files are the source of truth. `LibraryIndex` builds a disposable SQLite database for library browsing and search. Losing this database does not lose downloaded content or viewing marks: it can be rebuilt from `post.json`, `viewer.json`, `author.json` and `locked.json`.

## What it stores

The index contains authors, posts, tags, media and full-text search rows. Post identity includes the author and full post ID. Media identity also includes the post ID, because the same media ID can occur in different posts. Saved viewing marks and playback positions belong to the corresponding post.

A locked observation updates the displayed metadata and access state while keeping any saved body, media and marks. Media counts describe pieces in the current body. Retained downloaded pieces that the author removed remain indexed for storage accounting. Cover paths are derived from available saved images, video previews and locked teasers.

Search keeps original plain text for display and folded text for matching, including `ё` to `е`. It indexes user content, without page-template labels. File modification times and sizes are recorded alongside each canonical source for later synchronization.

A download reuses the decoded `locked.json` for one author while the file identity and timestamps stay the same. Confirming access to an already open post skips index writes when the saved sources match a complete projection. As with ordinary synchronization, an external edit that preserves both file size and modification time can require a full index rebuild.

## Reads and rebuilds

Boosty Downloader pins [sqlean.py](https://pypi.org/project/sqlean.py/) in its installation dependencies. The driver includes SQLite and handles index creation, ownership checks, reads, writes and search tokenization. Python's standard `sqlite3` module and the standalone SQLite command can report different versions. To check the index runtime, run `python -c "import sqlean; print(sqlean.sqlite_version)"` in the downloader environment.

Before opening the index, the downloader checks for the [SQLite WAL-reset fix](https://sqlite.org/wal.html) and probes FTS5 and JSON in memory. An unsupported runtime leaves the index intact. Downloads can still save canonical content with indexing disabled for that run. Reinstall Boosty Downloader with its dependencies to restore the tested driver.

The cache directory reserves `index.db` and its SQLite journals for one library. Leave these files in place while the downloader or viewer is running. SQLite can delete its journal files on close. New databases carry the SQLite application ID `BstY`. The reader checks the ID in the main file header before opening any journal. It verifies ownership again on the SQLite connection and checks integrity with committed WAL pages included. Older unmarked indexes must have the recognized Boosty tables, source fingerprints and metadata. A damaged database can be replaced only if it still has an identifiable Boosty header.

Index schema 7 separates the first word of each list and heading from the preceding text. Inline formatting and links can still split a single word across several text runs. On first open, the application rebuilds older recognized indexes from saved JSON without downloading files or changing viewing marks.

For an unknown, empty or unidentifiable file, keep it and choose a separate empty directory with `--cache-dir PATH`. The same applies if a journal remains without its database. Use `reindex` directly for a recognized cache. Deleting only `index.db` can leave its journals behind. Use a different local cache for each library. If the error instead names a canonical JSON file, restore that file from backup or use a compatible build for a newer record version. A fresh index cannot recover missing record contents.

The scanner reads recognized author and post records directly, with their existing schema validation. It does not search the author directory again for each post or walk every media file. Only candidate cover files are inspected; recorded sizes support storage accounting. Contained source aliases are allowed, but sources escaping the library and conflicting full post identities are rejected.

`LibraryIndex` construction performs no I/O. `status()` checks the schema and data pages; `ensure()` rebuilds a missing, incompatible or corrupt index. Call `ensure()` when preparing a run. The database records its schema version and resolved library root, so an index from another location is rebuilt. A download command reuses one SQLite connection to avoid a last-connection WAL checkpoint after each file. Every save commits independently. The viewer can read progress and write marks while the downloader waits for the network. A replaced or repurposed index stops updates for the rest of the run and leaves saved JSON intact. Reads and writes check the schema version and library root inside their transaction, so a shared cache cannot silently return another library's rows. A read with incompatible metadata raises `IndexNotPreparedError`. Incremental writes avoid scanning every database page and refresh counts only for the affected author. Newly encountered corruption during a write remains an error until the next explicit preparation rebuilds the index. Rebuilding a readable database is transactional, and concurrent readers keep their previous complete snapshot. A failed rebuild preserves the previous index. A corrupt database is replaced only after its replacement has been built successfully.

Rebuilding writes only index files. Canonical records, marks, pages and media stay unchanged. Database and SQLite sidecar paths must be ordinary unshared files. Library compatibility is checked before index operations.

Offline `render` reads canonical post records directly and never opens the index. A damaged or unwritable index cannot prevent page generation. Rendering refreshes local file observations and the successful page-template version; the next index synchronization picks up changed records.

## Rebuild from the command line

Run `boosty-downloader reindex -o /path/to/library` to rebuild all authors and posts. Add `--cache-dir /path/to/local/cache` to keep `index.db` off a network share. CLI paths override the YAML download settings; the global `--config` option chooses the settings file. The command reads only path settings, requires no credentials and makes no network requests.

Compatibility is checked before opening diagnostic logs or creating index files. An unmarked folder containing older post folders is rejected without adopting its contents. The command reports its index path and counts on success; source or index failures return a nonzero exit status. A readable index is replaced transactionally, so an invalid source leaves its previous projection available. Canonical records, viewing marks, pages and media are preserved.

## Integration status

Actual downloads prepare the index once and update it after successful canonical saves. The adapter indexes post records, author information and access observations, preserving saved body and viewing marks across access changes. An index or projection failure warns once and disables further index attempts for the run. Canonical saves continue; their own errors still fail normally. Dry-run and `check` do not open the index.
