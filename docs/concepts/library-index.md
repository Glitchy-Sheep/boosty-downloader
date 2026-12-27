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

The cache directory reserves `index.db` and its SQLite journals for one library. New databases carry the SQLite application ID `BstY`. The reader checks the ID in the main file header before opening any journal. It verifies ownership again on the SQLite connection and checks integrity with committed WAL pages included. Older unmarked indexes must have the recognized Boosty tables, source fingerprints and metadata. A damaged database can be replaced only if it still has an identifiable Boosty header.

Index schema 7 separates the first word of each list and heading from the preceding text. Inline formatting and links can still split a single word across several text runs. On first open, the application rebuilds older recognized indexes from saved JSON without downloading files or changing viewing marks.
