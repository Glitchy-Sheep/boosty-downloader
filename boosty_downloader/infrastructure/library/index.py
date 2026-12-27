"""Rebuildable SQLite search projection of canonical library records."""

from __future__ import annotations

from contextlib import contextmanager, nullcontext
from dataclasses import dataclass
from enum import Enum
from functools import lru_cache
from itertools import islice
from os.path import samestat
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TYPE_CHECKING, Final

from sqlalchemy import MetaData, insert, inspect, select, text
from sqlalchemy.exc import DatabaseError

from boosty_downloader.domain.library_paths import library_path_names
from boosty_downloader.infrastructure.library._index_engine import (
    INDEX_SIDECAR_SUFFIXES,
    check_index_support,
    make_index_engine,
    require_unchanged_owner,
    validate_index_path,
)
from boosty_downloader.infrastructure.library._index_marks import write_marks_if_current
from boosty_downloader.infrastructure.library._index_models import IndexBase, IndexMeta
from boosty_downloader.infrastructure.library._index_observations import (
    write_access_update,
    write_author_metadata,
)
from boosty_downloader.infrastructure.library._index_ownership import (
    MARK_INDEX_SQL,
    create_empty_index,
    is_corrupt_database,
    require_owned_header,
)
from boosty_downloader.infrastructure.library._index_sync import (
    IndexSyncCounts,
    synchronize,
)
from boosty_downloader.infrastructure.library._index_writes import (
    delete_post,
    insert_posts,
    refresh_author_counts,
    write_author,
    write_posts,
)
from boosty_downloader.infrastructure.library.index_projection import (
    project_author,
    project_post,
)
from boosty_downloader.infrastructure.library.index_sources import (
    scan_authors,
    scan_posts,
)
from boosty_downloader.infrastructure.library.library_format import (
    check_library_compatibility,
)

if TYPE_CHECKING:
    from collections.abc import Callable, Generator, Iterator
    from os import stat_result

    from sqlalchemy import Connection, Engine

    from boosty_downloader.infrastructure.library.index_projection import (
        AuthorProjection,
        PostProjection,
    )
    from boosty_downloader.infrastructure.library.index_sources import (
        PostSource,
        SourceFingerprint,
    )

INDEX_FILENAME: Final = 'index.db'
INDEX_SCHEMA_VERSION: Final = 7
_POST_BATCH_SIZE: Final = 100
_META_ROW_ID: Final = 1
_FTS_CREATE_SQL: Final = (
    'CREATE VIRTUAL TABLE posts_fts USING fts5(title, body, original_title UNINDEXED, '
    "original_body UNINDEXED, tokenize='unicode61 remove_diacritics 2')"
)


class IndexStatus(str, Enum):
    """Whether the disposable database can answer queries for this library."""

    current = 'current'
    missing = 'missing'
    incompatible = 'incompatible'
    corrupt = 'corrupt'


class IndexNotPreparedError(RuntimeError):
    """
    The connection belongs to another index version or canonical library root.

    Call ensure() explicitly to prepare this index before querying it.
    """


@dataclass(frozen=True, slots=True)
class IndexBuildCounts:
    """Canonical authors and posts projected by a completed rebuild."""

    authors: int
    posts: int


@dataclass(frozen=True, slots=True)
class _IndexLocation:
    root: Path
    database: Path


@dataclass(frozen=True, slots=True)
class IndexWriteBatch:
    """One writer connection with a separate transaction for each saved change."""

    location: _IndexLocation
    identity: stat_result
    connection: Connection

    @contextmanager
    def transaction(self) -> Generator[Connection]:
        """Stop writing if the shared cache was moved or repurposed."""
        current = self.location.database.lstat()
        if not samestat(current, self.identity):
            message = 'Index replaced during write. Prepare the library again.'
            raise IndexNotPreparedError(message)
        with self.connection.begin():
            require_unchanged_owner(self.connection)
            _require_current_metadata(self.connection, self.location.root)
            yield self.connection


class LibraryIndex:
    """
    A disposable index; construction opens no files or connections.

    Call ensure() at startup to check integrity. Incremental writes guard the
    version and source root without scanning all pages. New database corruption
    propagates to the caller until the next explicit ensure() repairs it.
    """

    def __init__(self, library_root: Path, *, index_path: Path | None = None) -> None:
        if index_path is not None and index_path.name != INDEX_FILENAME:
            message = f'The disposable index filename must be {INDEX_FILENAME}'
            raise ValueError(message)
        self._root = library_root
        self._index_path = index_path

    @property
    def configured_path(self) -> Path:
        """Display the configured database name without filesystem inspection."""
        path = self._index_path or self._root / '.boosty-downloader' / INDEX_FILENAME
        return Path(library_path_names(path).standard)

    @property
    def path(self) -> Path:
        """Filesystem path for the database and sidecars without following the file."""
        if self._index_path is not None:
            directory = self._index_path.parent.resolve()
        else:
            directory = self._root.resolve() / '.boosty-downloader'
        return Path(library_path_names(directory).extended) / INDEX_FILENAME

    def status(self) -> IndexStatus:
        """Check schema, source root and integrity without repairing the database."""
        location = self._location()
        return _read_status(location)

    def ensure(self) -> IndexStatus:
        """Check integrity, rebuild if needed and return the initial index state."""
        location = self._location()
        status = _read_status(location)
        if status is not IndexStatus.current:
            self._rebuild(location, status)
        return status

    def synchronize(self) -> IndexSyncCounts:
        """Prepare the index and atomically refresh changed canonical sources."""
        location = self._location()
        status = _read_status(location)
        if status is not IndexStatus.current:
            self._rebuild(location, status)
            return IndexSyncCounts(rebuilt=True)
        with _connection(location.database, writable=True) as connection:
            _require_current_metadata(connection, location.root)
            return synchronize(connection, location.root)

    def rebuild(self) -> IndexBuildCounts:
        """Project every canonical record in one atomic database transaction."""
        location = self._location()
        return self._rebuild(location, _read_status(location))

    @contextmanager
    def connect(self) -> Generator[Connection]:
        """
        Open a read transaction guarded by the index version and source root.

        A missing database stays absent. An incompatible database raises
        IndexNotPreparedError; ensure() prepares it explicitly.
        """
        location = self._location()
        with _connection(location.database, writable=False) as connection:
            _require_current_metadata(connection, location.root)
            yield connection

    def upsert_author(self, author: AuthorProjection) -> None:
        """Write author metadata after all of its access rows are synchronized."""
        with self._write_connection() as connection:
            write_author(connection, author)

    def upsert_author_metadata(
        self, author: AuthorProjection, *, batch: IndexWriteBatch | None = None
    ) -> None:
        """Refresh author details without claiming access rows were synchronized."""
        with self._write_connection(batch) as connection:
            write_author_metadata(connection, author)

    def update_access(
        self,
        post_id: str,
        read_access: Callable[[], tuple[AuthorProjection, PostProjection | None]],
        *,
        previous_locked_fingerprint: SourceFingerprint | None,
        batch: IndexWriteBatch | None = None,
    ) -> None:
        """Commit one access observation and its source version atomically."""
        with self._write_connection(batch) as connection:
            author, post = read_access()
            write_access_update(
                connection,
                author,
                post_id,
                post,
                previous_locked_fingerprint=previous_locked_fingerprint,
            )

    def upsert_post(
        self,
        read_post: Callable[[], PostProjection],
        *,
        batch: IndexWriteBatch | None = None,
    ) -> None:
        """Read under the write lock so a late download retains committed marks."""
        with self._write_connection(batch) as connection:
            post = read_post()
            write_posts(connection, [post])
            refresh_author_counts(connection, author=post.metadata.author)

    @contextmanager
    def write_batch(self) -> Generator[IndexWriteBatch]:
        """Keep the prepared index open without holding a lock between writes."""
        location = self._location()
        identity = location.database.lstat()
        with _engine(location.database, writable=True).connect() as connection:
            yield IndexWriteBatch(location, identity, connection)

    def update_marks(
        self,
        read_source: Callable[[], PostSource],
        *,
        transaction: Connection | None = None,
    ) -> PostSource:
        """Include access and content changes committed before this mark update."""
        scope = (
            nullcontext(transaction)
            if transaction is not None
            else self._write_connection()
        )
        with scope as connection:
            source = read_source()
            if not write_marks_if_current(connection, source):
                post = project_post(source)
                write_posts(connection, [post])
                refresh_author_counts(connection, author=post.metadata.author)
            return source

    def remove_post(self, author: str, post_id: str) -> None:
        """Remove a vanished post from the disposable projection only."""
        with self._write_connection() as connection:
            delete_post(connection, author, post_id)
            refresh_author_counts(connection, author=author)

    @contextmanager
    def _write_connection(
        self, batch: IndexWriteBatch | None = None
    ) -> Generator[Connection]:
        location = self._location()
        if batch is not None:
            if location != batch.location:
                message = 'The active writer belongs to a different index.'
                raise IndexNotPreparedError(message)
            with batch.transaction() as connection:
                yield connection
            return
        if not location.database.exists():
            self._rebuild(location, IndexStatus.missing)
        with _connection(location.database, writable=True) as connection:
            if _metadata_status(connection, location.root) is IndexStatus.current:
                yield connection
                return
        self.ensure()
        with _connection(location.database, writable=True) as connection:
            _require_current_metadata(connection, location.root)
            yield connection

    def _location(self) -> _IndexLocation:
        check_index_support()
        root = self._root.resolve()
        check_library_compatibility(root)
        location = _IndexLocation(root, self.path)
        validate_index_path(location.database)
        return location

    def _rebuild(
        self, location: _IndexLocation, status: IndexStatus
    ) -> IndexBuildCounts:
        location.database.parent.mkdir(parents=True, exist_ok=True)
        validate_index_path(location.database)
        if status is IndexStatus.corrupt:
            return _replace_corrupt_index(location)
        return _build_index(location)


@lru_cache(maxsize=8)
def _engine(path: Path, *, writable: bool) -> Engine:
    """Reuse compiled statements for recent indexes. NullPool retains no files."""
    return make_index_engine(path, writable=writable)


@contextmanager
def _connection(path: Path, *, writable: bool) -> Generator[Connection]:
    validate_index_path(path)
    with _engine(path, writable=writable).begin() as connection:
        yield connection


def _read_status(location: _IndexLocation) -> IndexStatus:
    if not location.database.exists():
        return IndexStatus.missing
    try:
        with _connection(location.database, writable=False) as connection:
            if connection.scalar(text('PRAGMA quick_check')) != 'ok':
                return IndexStatus.corrupt
            return _schema_status(connection, location.root)
    except DatabaseError as error:
        if is_corrupt_database(error.orig):
            return IndexStatus.corrupt
        raise


def _schema_status(connection: Connection, root: Path) -> IndexStatus:
    inspector = inspect(connection)
    names = set(inspector.get_table_names())
    if not set(IndexBase.metadata.tables).union({'posts_fts'}).issubset(names):
        return IndexStatus.incompatible
    fts_sql = connection.scalar(
        text("SELECT sql FROM sqlite_master WHERE name='posts_fts'")
    )
    if fts_sql != _FTS_CREATE_SQL:
        return IndexStatus.incompatible
    for table in IndexBase.metadata.sorted_tables:
        columns = {column['name'] for column in inspector.get_columns(table.name)}
        if set(table.columns.keys()) != columns:
            return IndexStatus.incompatible
    return _identity_status(connection, root)


def _metadata_status(connection: Connection, root: Path) -> IndexStatus:
    columns = connection.exec_driver_sql('PRAGMA table_info(meta)')
    if {column[1] for column in columns} != set(IndexMeta.__table__.columns.keys()):
        return IndexStatus.incompatible
    return _identity_status(connection, root)


def _require_current_metadata(connection: Connection, root: Path) -> None:
    if _metadata_status(connection, root) is not IndexStatus.current:
        message = 'Index version or library root changed; call ensure() before querying'
        raise IndexNotPreparedError(message)


def _identity_status(connection: Connection, root: Path) -> IndexStatus:
    row = connection.execute(
        select(IndexMeta.schema_version, IndexMeta.library_root).where(
            IndexMeta.id == _META_ROW_ID
        )
    ).one_or_none()
    if (
        row is None
        or row.schema_version != INDEX_SCHEMA_VERSION
        or row.library_root not in library_path_names(root)
    ):
        return IndexStatus.incompatible
    return IndexStatus.current


def _build_index(location: _IndexLocation) -> IndexBuildCounts:
    if not location.database.exists():
        create_empty_index(location.database)
    with _connection(location.database, writable=True) as connection:
        _reset_schema(connection)
        authors, posts = 0, 0
        for author in scan_authors(location.root):
            write_author(connection, project_author(author))
            authors += 1
            projections = (
                project_post(post) for post in scan_posts(location.root, author)
            )
            for batch in _post_batches(projections):
                insert_posts(connection, batch, first_id=posts + 1)
                posts += len(batch)
        refresh_author_counts(connection)
        connection.execute(
            insert(IndexMeta),
            {
                'id': _META_ROW_ID,
                'schema_version': INDEX_SCHEMA_VERSION,
                'library_root': library_path_names(location.root).standard,
            },
        )
    return IndexBuildCounts(authors, posts)


def _reset_schema(connection: Connection) -> None:
    connection.exec_driver_sql(MARK_INDEX_SQL)
    connection.execute(text('DROP TABLE IF EXISTS posts_fts'))
    previous = MetaData()
    previous.reflect(bind=connection)
    connection.execute(text('PRAGMA defer_foreign_keys=ON'))
    previous.drop_all(connection)
    IndexBase.metadata.create_all(connection)
    connection.execute(text(_FTS_CREATE_SQL))


def _post_batches(posts: Iterator[PostProjection]) -> Iterator[list[PostProjection]]:
    while batch := list(islice(posts, _POST_BATCH_SIZE)):
        yield batch


def _replace_corrupt_index(location: _IndexLocation) -> IndexBuildCounts:
    original = location.database.stat()
    require_owned_header(location.database)
    with TemporaryDirectory(
        prefix='.index-rebuild-', dir=location.database.parent
    ) as directory:
        temporary = Path(directory) / INDEX_FILENAME
        counts = _build_index(_IndexLocation(location.root, temporary))
        validate_index_path(location.database)
        current = location.database.stat()
        if (
            original.st_ino != current.st_ino
            or original.st_dev != current.st_dev
            or original.st_mtime_ns != current.st_mtime_ns
            or original.st_size != current.st_size
        ):
            message = 'The index changed during corruption recovery; retry preparation'
            raise RuntimeError(message)
        for suffix in INDEX_SIDECAR_SUFFIXES:
            location.database.with_name(location.database.name + suffix).unlink(
                missing_ok=True
            )
        temporary.replace(location.database)
        return counts
