## Unreleased

### Added

- Switch authors from the header and press `?` for keyboard help. Combine several media types or tags and see how many results each option would match. Open a saved photo from a post to access its local file actions.
- Select individual posts or a range in the timeline, mark them seen or unseen and undo the change for ten seconds. Locked posts keep their marks.
- Browse a saved v5 library with `view`, including author artwork, post counts, recorded media sizes and optional access from trusted local-network devices. Browsing needs no Boosty credentials or Internet connection.
- Read complete saved posts with searchable text, local post links, a timeline with months grouped by year in the jump menu, URL-preserved filters and fullscreen photos. Search keeps the previous results visible until the next response arrives. Retained content stays readable after remote access closes.
- Browse Media as All, Photos, Videos, Audio and Files, with Favorites and per-piece Unseen filters, missing-file counts, retained author-removed copies and fullscreen photo/video navigation. Posts and Media keep their own filters and positions.
- Mark posts seen or favorite explicitly, acknowledge new content with Updated badges, and apply seen/unseen to filtered results with confirmation and progress. Opening or playing a post never marks it seen.
- Resume audio and video from saved positions. A persistent audio queue follows navigation and provides seeking, speed, previous/next and automatic advance; marks and positions survive downloads, index rebuilds and library moves.
- Open saved files in default applications, reveal them in Finder/Explorer, copy paths and open post folders, with visible program/script labels and compact touch/context menus. Remote devices retain supported browser viewing and downloads.
- Resize or collapse the desktop sidebar with remembered width and use physical-key navigation, search and mark shortcuts across keyboard layouts. On phones, open the sidebar over the post while preserving playback, search drafts and timeline position; selecting a post closes it.

- Downloads save small thumbnails for post images and locked teasers. Later runs fill missing thumbnails without downloading originals again; thumbnail failures warn once and preserve primary download results. Viewer thumbnail URLs fall back to local originals when needed.

- Authored links between saved posts open local copies. Downloads resolve links to posts saved later in the same run; `render` and later downloads refresh processed pages when more targets become available. Viewer body links use local post routes.

- `render [AUTHOR]` rebuilds saved post pages offline from complete records and current local media. It works without credentials or a search index and preserves media files and viewing marks.

- `reindex` rebuilds the library search index from saved records without network access or credentials. It preserves posts, media and viewing marks, and supports `--cache-dir`.

- Downloads update a disposable library search index after saving records. Index failures warn once per run and do not interrupt downloads; `--cache-dir` places the index on a separate local disk.

- Downloads save Boosty video previews and locked-post teasers independently of content-type filters. Existing images are reused; missing ones are fetched again. Library cover selection follows the current post order and excludes removed media.

- `download --restore-missing` restores locally deleted media still present in the creator's posts, respecting content filters. It works with single-post downloads and dry-run; the run summary reports remaining deleted media.

- Downloads refresh the creator's details and reuse fresh avatars and covers. When an image expires, the downloader checks for updates without transferring unchanged bytes if the server supports it. Failed optional updates preserve saved data and do not stop post downloads.
- Downloads record inaccessible posts separately for the library, including posts excluded by tags. Regaining access clears the observation; losing access preserves saved pages, media and viewing marks.

- `download --exclude-tag TAG` skips posts matching any excluded tag name (case-insensitive); repeat the option for multiple tags. Works with `--post-url` and `--dry-run`

### Changed

- Dry-run includes page updates caused by local post links. Unchanged page bytes keep their modification time during downloads and offline rendering.

- Saved video players show the stored preview when available and request metadata preload. The viewer body uses the same video markup.

- Saved post pages use consistent spacing between paragraphs, including text inside lists. Line breaks within a paragraph remain distinct from paragraph boundaries.

- Large libraries open and rebuild faster. Media lists and bulk seen changes also do less work per post.
- The viewer reads existing v1 marks and writes v2 `viewer.json` records to protect newer edits during undo. Upgrade all experimental viewers that share a library before editing marks.

- BREAKING: v5 stores download state in each post's `post.json` and marks the library format. It refuses unmarked destinations containing older post folders before any download request or startup write. There is no automatic migration or adoption of v4 downloads or their cache; choose a separate destination and keep the old folder for posts no longer available on Boosty
- BREAKING: Remove `clean-cache`. Use `reindex` to rebuild the disposable search index; saved post records, viewing marks and media are preserved
- BREAKING: `--cache-dir PATH` now places one library-wide search index at `PATH/index.db`, without an author subdirectory. It no longer controls download state
- Every saved `post.html` is built from the complete post record, including media saved on earlier runs and placeholders for media not downloaded yet. Content filters select media transfers, and changing filters on a later run adds to the same page
- Post folders with non-breaking spaces or joined emoji support downloads, offline rendering and local links between saved posts.
- Downloads on local Windows drives can save and reuse videos whose full paths exceed 260 characters without changing system settings.
- Downloads reuse one SQLite connection to reduce disk work while keeping each saved file visible to the viewer.
- Downloads report a full disk or unwritable destination without repeating the same transfer. A later sync can retry these files.
- The downloader reports the host when TLS certificate verification fails and defers the affected file until the next sync.
- `download --dry-run` shares preparation with real downloads: it reports new records, existing posts to update, unchanged posts, tag exclusions and the exact selected media work. Known bytes use current API sizes; videos with unknown sizes remain explicit
- Dry-run creates or changes no local files, including config samples, caches, failure logs and debug logs. A missing config is an error; `--debug` prints preview diagnostics on the console and keeps any existing log file unchanged

### Fixed

- **Mark all** and its retries only affect posts included in the confirmation. Posts added during a sync keep their marks.
- A post unlocked during a sync can be added to favorites from the refreshed Posts or Media view without reopening the post.
- `Esc` closes the photo in Posts and Media, even after repeated clicks or when hovering over the image with PhotoShow enabled in Zen. Focus returns to the post or gallery. An open file menu closes first.
- Index preparation refuses an unknown `index.db` and suggests a separate `--cache-dir`. Invalid library records report the affected file and how to recover.
- Concurrent viewers preserve independent changes to seen status, favorites and playback. A second download or render stops before it can overwrite the first command's work.
- New media transfers reject empty output. Direct attachments with a positive expected size must match it before publication.
- The local viewer keeps working when the browser reports no Internet connection. An interrupted Undo can be retried within the original time limit, and finished media leave the Unseen list.
- A failed offline render leaves changed pages eligible for repair on the next download.
- Pressing `/` immediately after closing a filter menu keeps focus in post search.
- The viewer skips thumbnail requests for open text, audio and attachment posts without artwork.
- When Boosty rejects a post link with HTTP 400, `download --post-url` asks for the full post URL.
- Widening the viewer sidebar keeps the same number of post rows in view. Attachment actions stay centered when filenames wrap, and fullscreen arrows align with the photo or video.
- Rapid Media filter changes preserve pending selections, including repeated toggles before loading finishes.
- Downloaded filenames, author folders and thumbnail records follow the same Windows device name rules on all platforms.
- Interrupted downloads show partial results and pending page checks. Repeated post IDs in a blog listing are processed once in downloads and dry-run.
- Bulk downloads exit with code `1` if any post failed, including runs with `--skip-all-failures`. Successful retries and intentional skips keep exit code `0`.

- Saved post pages served by the viewer can load their own images, audio and video while keeping their sandbox isolation. Ordinary media URLs retain protection against embedding from unrelated sites.

- The saved-page theme switcher works when browser storage is unavailable, including inside the viewer's sandbox. In that case the choice applies only to the current page.

- Saved post pages and viewer body fragments discard unsafe link schemes while preserving their text. HTML and SVG attachments download through the viewer; confirmed generated post pages run in an opaque sandbox.

- On Windows, saving a library record tolerates brief reader locks while preserving complete old or new contents
- A failed media piece no longer causes completed pieces of the same type to download again. Each completion is saved separately, and an unavailable external video does not prevent retries for a different transient failure
- Interrupted media transfers no longer leave incomplete files under their final names. Completed files can be recovered after interruption before the record update; filename collisions preserve existing files
- External HLS recordings use strict segment downloads. Missing or empty segments fail the transfer. Recordings that require an unverifiable FFmpeg fallback are reported as unavailable. On Windows, failed transfers release temporary files so you can retry immediately.
- Renaming a post on Boosty keeps its saved folder. Locally deleted media stays deleted, and author-removed media retains its saved history and local copies
- Post folder names respect the 240-byte limit for long titles beginning with a Windows device name such as `CON.`
- Attachment filenames use the same cleaning rules on Windows, Linux and macOS, including names with colons or backslashes. Unusually long extensions share the filename length budget
- On Windows, a `.zip` attachment in `post.html` gets the archive icon like on Linux and macOS. Before, it got the generic file icon because Windows names the zip type differently
- Saved lists keep link labels, formatting and destinations, including in nested items. Sync affected posts again to restore missing links while the posts are accessible.
- Links with no caption keep their full destination. Saved pages and the viewer show a readable address when no labelled link points to it. Sync affected posts again to recover previously missing addresses.
- The library index uses a pinned SQLite runtime with the WAL-reset fix for concurrent downloads and viewing. It works independently of the SQLite version supplied by Python.
- Opening a post waits for SQLite to finish preparing shared memory when another process opens the same library.
- On Windows, the viewer and downloader share one index when they use ordinary and extended paths to the same local library.
- Viewing a library during a download respects committed changes in the SQLite journal, including while SQLite copies pages into the main file.
- Search finds words at the start of lists and headings even when the previous paragraph has no explicit break. Existing libraries rebuild the index once from saved posts.
- If SQLite cannot open or initialize a new index file, downloads continue to a writable library and the unfinished file stays out of the cache.
- Repeat downloads reuse unchanged access records and skip rebuilding search and media rows for posts already up to date.
- If access expires during the first download, the saved body and available files still get an offline page. Existing pages are preserved.
- The failure log distinguishes external videos that share a URL path without printing private query parameters.
- Retries reuse the access observation from the last Boosty response.
- The viewer rejects unsupported response encodings before saving marks, playback or undo. Selection and bulk updates accept the same 4 MiB request limit.
- When two players show the same track, a seek in the paused player no longer prevents the playing copy from saving later progress.
- The `S` and `F` shortcuts use the latest available marks for the selected post during fast navigation. Search results that match only the title say so in the reader.
- Local builds check the new wheel and source archive and preserve older packages in `dist/` when installing a test build.

## 4.3.0

### Added

- `--config PATH` before the command name, and the `BOOSTY_DOWNLOADER_CONFIG` variable, point the app at a config file anywhere: `boosty-downloader --config ~/boosty/config.yaml download <creator>`. Before, the config could only be `config.yaml` in the folder the app runs from, and that is still the default

### Changed

- `clean-cache` asks before removing the cache, since the next run downloads everything again; `--yes` skips the question in scripts. The command no longer needs credentials: it reads only the folders from the config, and runs without any config when the cache folder is given with `--cache-dir`
- Attachments in `post.html` are file cards now: an icon by file type (video, audio, image, document, archive), the name, the type and the size, and files that stand next to each other share one block. Before, an attachment was a bare link that looked like any other link on the page

### Fixed

- A post whose picture, video or audio track failed to download no longer ends up without `post.html`: the page is written with a note at the place of the missing piece and the reason, and an external video also links to the original. The post is retried as before and the page is rewritten once the piece arrives
- A page rewritten after a retry keeps the videos, audio and files that landed on the first attempt. Before, they were dropped from the page because their content types were already cached
- An external video that is gone for good (deleted, private, blocked, an unsupported link) no longer costs 5 attempts: the post is skipped after the first one with the site's reason, for example "This video is unavailable", the rest of the post is saved and the page marks the video's place. Such posts do not count toward the 5-failures-in-a-row stop

## 4.2.0

### Changed

- The title of a Boosty video is shown above its player in `post.html`, the way audio titles already were

### Fixed

- Attachments are now linked in `post.html`: every file that downloaded gets a link on its own line at its place in the post, in the author's order, and the link opens the file. Before, files landed in `files/` but the page never mentioned them
- Line breaks inside a paragraph (Shift+Enter in the Boosty editor) now show on the page. Before, they collapsed into a space
- A heading with a styled word (bold, italic, underlined or a link) is now one heading with the style inside. Before, it split into a heading per fragment and lost the style
- A post with an attachment the author has not finished uploading no longer fails after 5 attempts of 404: the unfinished file is skipped with a warning and picked up on a later run, the rest of the post downloads at once. `--dry-run` stops promising such files

## 4.1.0

### Changed

- HTTP 429 (rate limited) answers are now retried like connection errors, and the pauses between transport retries grew from a fraction of a second to 2, 4, 8 and 16 seconds

### Fixed

- `download --post-url` now gets the same protection as the full run: 5 attempts with growing pauses, a refresh of the post when its signed links expire mid-way, and a skip with a clear message on an unexpected error. It also ends with the run statistics block
- `download --post-url` with a link to another creator's post is rejected up front with a hint to run the command with that creator's name. Before, the post was saved and cached under the wrong creator
- A broken `--post-url` link (not a post page, another site) is a usage error with the expected shape, not a silent misparse
- A post with one dead link no longer re-downloads its other media on every retry and on the next run: the content types that finished are remembered right away, and only the failed type is fetched again. Before, a post with a 2 GB video and one broken attachment downloaded that video on each of the 5 attempts and was then dropped whole
- A cache file that is not a database (truncated, overwritten, hand-edited) no longer crashes the run: the cache resets itself with a warning, as it already did for an outdated schema

## 4.0.0

### Changed

- BREAKING: `download`, `check` and `clean-cache` take the creator name as their first argument: `boosty-downloader download <username>`. The `-u` / `--username` flag is gone

## 3.8.0

### Added

- `check` now shows the blog as a ladder of subscription tiers: what each tier adds, how many posts you get with it and what share of the blog that is, plus posts sold one by one, media counts and the posting date range
- `check` marks where you stand on that ladder and tells what everything else costs; `check --posts` lists every post under its tier, newest first, with a lock on the ones you cannot open
- `download --dry-run` previews a run without downloading anything: new, updated and already complete posts, media to fetch by type and the known size - so an overnight run holds no surprises
- Every download run ends with statistics: posts downloaded, cached and failed, media by type, total size and time

## 3.7.0

### Added

- Media of a post now downloads up to 4 files at once instead of strictly one by one. The CDN caps the speed of every single connection, so image-heavy posts get up to ~10x faster and video posts 2-3x on a wide channel; the page layout, retries and Ctrl+C behave exactly as before
- External videos (yt-dlp) no longer freeze the progress display and other downloads while they run

## 3.6.0

### Security

- The account token and cookies no longer travel with media downloads: they went to every CDN and third-party video host with each downloaded file, though only the Boosty API needs them. Downloads now use a separate credential-free connection - access to protected media comes from the signed link itself
- Images and audio now carry the same signed access query as files, so protected media downloads do not depend on session cookies

### Fixed

- `--post-url` now exits with code 1 when the post is not found, not accessible or fails to download, and with 130 on Ctrl+C - previously every failure looked like a success to scripts and cron
- A removed or restricted external video no longer crashes the run with a raw traceback - it is reported and written to failed_downloads.log like any other failed download
- A network timeout in the middle of a download is now reported as "Download timed out: the server stopped sending data" instead of the misleading "Failed during I/O operation" that pointed at the disk

## 3.5.0

### Fixed

- Rendered posts look right in the browser and in the editor: the tab shows the post title instead of "HTML Report", numbered lists keep their numbering instead of turning into bullets, and post.html itself is ~2.5x smaller with properly indented markup instead of walls of blank lines
- A file whose name contains HTML markup (like `report <final>.zip`) no longer breaks the post page - names are escaped now
- External videos saved as webm/mkv get a matching MIME type in the player instead of a hardcoded mp4 one
- Already downloaded posts keep their old HTML: the new rendering applies to new and updated posts (a full re-render command is planned separately)

- Long runs no longer die on expired download links: when the CDN rejects a link that lived past its ~24-hour signature, the post is re-fetched from the API once and the download retries with fresh links - no manual rerun needed
- New Boosty video url types `ondemand_dash` / `ondemand_hls` no longer trigger the "please report this at GitHub" warning - the client knows them now
- A video that offers only streaming manifests (hls/dash/live) is skipped with an honest "streams are not supported yet" warning and retried on the next run; a manifest can no longer end up on disk pretending to be a video file

### Changed

- The app now exits with code 1 on every handled error (author not found, bad credentials, network failure, stopped run) and 130 on Ctrl+C - scripts and cron jobs can finally tell a failed run from a successful one
- `--post-url` finds the post with one direct API request instead of walking the whole blog page by page - instant start and download links that are always fresh; a paywalled post without access now says so instead of saving an empty preview

## 3.4.0

### Added

- Debug log now tells what happened to every request, not only that it started: outcome lines with status and timing (`-> 200 in 0.31s`) or the error chain (`-> FAIL ClientConnectorError <- ConnectionResetError in 12.1s`), dns/connect phase timings, retry attempt numbers (`attempt 2/5`), and a live `connecting...` line - a hang or a killed handshake is readable straight from the log

### Fixed

- Long post titles no longer crash the download with "File name too long" (#93, #88): folder and file names are cut to fit the filesystem limit, and the post date, the dedup id and the file extension always survive the cut
- If the full path is still too long for the OS (a deep destination folder on Windows), the error now says what to do: move the destination folder closer to the drive root
- Titles with dots keep them: a post named "v2.0" no longer turns into "v20"

### Changed

- Single-post downloads (`--post-url`) now name the folder the same way as the full run: `date - title (id)` - the id tail keeps same-titled posts apart
- Debug log now keeps query keys in logged URLs (`?sig=...&expire=...` instead of cutting the query off) - easier to match a failing request to an endpoint, values stay hidden
- Already downloaded posts are untouched: folders are never renamed, a new-style name appears only when an updated post is re-downloaded

## 3.3.0

### Added

- `--debug` flag writes `boosty-downloader-debug.log`: app version, platform, every request and full error tracebacks - attach it to bug reports; download links are logged without their signed keys, so the file is safe for public issues

### Fixed

- Network errors now say what actually broke instead of a generic connection message: a DNS failure names the host and suggests trying another DNS or a VPN that covers all apps (#109)

## 3.2.0

### Added

- `--version` / `-V` flag shows the installed version
- `--skip-all-failures` flag: skip failed posts without limit instead of stopping after 5 failures in a row

### Fixed

- Files and audio keep exactly the name the author uploaded - no more archive.zip turning into archive.bin (#75); images finally get an extension (.png/.jpg) instead of a bare uuid
- The app can no longer hang forever: a silent server connection now times out and goes through the usual retries, and an unreachable PyPI delays startup by 5 seconds at most
- A broken config.yaml is reported with exact fields and line numbers instead of being silently replaced - the saved token survives
- Multiple videos in one post no longer overwrite each other: filenames carry the video id, like `My stream (a2dd6942)` (#104)
- One broken post no longer kills the whole download: it is skipped into failed_downloads.log and the run summary, and 5 failures in a row stop the run early with a resume hint (#88)

## 3.1.0

### Added

- Survive unknown Boosty content: new types and values are kept, skipped where needed, and listed in a final summary with exact paths instead of crashing the whole download

### Fixed

- Crash on failed downloads: a readable error message instead of an AttributeError traceback (#105, #89)
- Running download/check without --username: clear "Missing option" error and exit code 2 instead of a crash
- Confusing "Unknown error" for a wrong username: clear "author not found" message and a hint about the blog name (#94)
- Broken posts no longer fail the whole page: they are skipped with a readable warning, and validation errors are shown as short lines instead of raw dumps
- clean-cache says when there was no cache to clean instead of reporting a false success

### Security

- Update yt-dlp to 2026.7.4: fixes external video downloading and closes a security advisory

## 3.0.0

- MAJOR: New way of calling commands (use subcommands for different scenario)
- Add `show-auth-script` subcommand for extracting auth credentials via browser console

## 2.2.0

- Add `--cache-dir` flag to store cache database separately from downloads (for network storage setups)

## 2.1.2

- Fix the empty title bug (the downloading process stopped because of validation error)

## 2.1.1

- Fix crash when processing unfinished uploads; they are now skipped gracefully

## 2.1.0

- Added support for audio downloading and html rendering 
- Added database migration support for painless application migrations/updates

## 2.0.1 

- 🐛 Fixed image data so posts download even when width/height is missing
- 🐛 Fixed download process to stop automatically after the chosen post

## 2.0.0

### ⛔ BREAKING CHANGES ⛔

- Because of the new caching system, the cache database changed.
  If you have an existing cache, you may need to clean it first to avoid issues.

  The utility will automatically detect cache inconsistencies and prompt you to clean it though.

  I tried to figgure some sort of db migration but it is too complex for the current state of the project, so I decided to just make it a breaking change yet.

  If you know how I can keep migrating the cache given the fact that dbs are 
  scattered across multiple author directories, and even possibly have different versions 
  please let me know with an issue!

- Some options were renamed but their functionality remains the same

### 🔔 New Features

- 🔔 **Automatic Update Checker**  
  You'll now be notified when a new version is available on PyPI.

- 📦 **Improved Caching Layer**
  - Only the requested parts are cached to avoid unnecessary re-downloads/skips (before this change the post was cached entirely not just the requested parts), so now partial updates are possible.
  - Cache is properly **invalidated** if a post is updated by its author (will be re-downloaded).
  - More **robust and accurate** caching system: better handling of missing post parts.

- **HTML Generation Enhancements**
  - New **HTML generator engine** with support for **Dark/Light modes**. 🦉
  - Added support for **headings and lists** in HTML output.
  - Added better support for styling (italic/bold/etc)
  - `post_content` now includes both **images AND videos** (offline only).

- **Improved CLI UX**
  - New destination option to allow override config values.
  - Better help descriptions with logical **option grouping**.
  - More informative **post counter**: displays both accessible and inaccessible posts, with names listed for all inaccessible posts.
  - Enhanced **logging and error handling** for a more readable and helpful output.

- **Retry Logic**
  - If post download fails, it will be retried up to 5 times with exponential backoff.
  - After 5 failed attempts, the post will be skipped and not cached.

### 🐛 Fixes

- Fixed duplication problem [#12](https://github.com/Glitchy-Sheep/boosty-downloader/issues/12) (now posts are cached by UUID and have it as part of the filename, so duplication is no longer an issue)
- Fixed external video downloading for unsupported formats (now format >=720p is preferred, less otherwise).
- Fixed HTML generation for posts with **no content**, now it won't be created.
- Resolved issues with **newline handling** in some HTML outputs.
- Fixed **Ctrl+C interruption** handling with proper cleanup and messaging.
- Prevented creation of **empty directories** for posts with no downloadable content.
  now the utility do the job only if there is one.
    
### 🧹 Miscellaneous

- Internal **project structure refactored** for better maintainability and scalability.

## 1.0.1
- Fix: 🐛 Support new boosty API response schema (as a placeholder)

## 1.0.0

- First stable release
- Main downloader functions such as video/post/external_video/files
- Added CLI interface with typer (with customizable options)
