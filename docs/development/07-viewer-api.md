# Viewer API

Start `boosty-downloader view -o LIBRARY --no-open`. The server exposes the following read routes without Boosty credentials. The packaged UI consumes authors, filtered post lists, tags and complete post details, with body search, fullscreen images, favorites and inline playback. The Media screen lists saved media and provides local file actions when the server reports support.

| GET route | Result |
| --- | --- |
| `/api/authors` | Authors with indexed counts and recorded media sizes |
| `/api/authors/{author}` | One author with the same totals |
| `/api/authors/{author}/posts` | Filtered rows, month counts and total |
| `/api/authors/{author}/post-facets` | Post counts by type, status and tag for the current search and filters |
| `/api/authors/{author}/tags` | Exact tags and distinct post counts |
| `/api/authors/{author}/media` | Filtered downloaded media, shared post metadata, view counts and missing pieces |
| `/api/authors/{author}/media-facets` | Downloaded media counts by type, status and tag for the current filters |
| `/api/opener` | Available local file actions and system; no local root for an ineligible request |
| `/api/authors/{author}/posts/{id}` | Current metadata/access, retained body, fresh marks and downloaded images, videos, audio and files |
| `/media/{author}/{path}` | Local media with Range, HEAD and conditional request support; confirmed generated pages use an adapted HTTP representation |
| `/thumbs/{author}/{post_id}` | A current post cover thumbnail, a redirect to its local original, or 404 |

## Post filters

The posts route accepts `q`, `kind`, `unseen`, `fav`, `tag`, `locked`, `incomplete` and `order`. A `kind` is `images`, `videos`, `files` or `audio`. The order is `newest` (default) or `oldest`. Boolean flags accept only `0` and `1`, defaulting to false. A tag is exact, case-sensitive and nonempty. An empty search is valid.

Repeat `kind` or `tag` for alternatives within that group. For example, `?kind=images&kind=videos&tag=lesson&tag=Mix&fav=1` selects favorite posts that have an image or video and carry at least one of the two tags. Each matching post appears once. In JSON, the same choices take a single value or a nonempty array of unique values. Unknown parameters, invalid values, duplicate choices and repeated scalar parameters return 400.

Search matches are plain text runs with a `matched` flag. Render their text as text, including any literal HTML-looking source content. The post body is HTML from the same renderer as saved pages; it does not add search highlights itself. Unsafe link schemes are discarded in both representations while visible text is retained.

Authored Boosty links to indexed posts with saved bodies use `/a/{author}/p/{full-id}`, retaining their query and fragment. They work independently of whether the target has a generated `post.html`. Missing targets remain remote, and placeholder buttons labelled Open on Boosty keep their remote destination. Standalone saved pages instead use relative `post.html` paths, resolved from canonical records without the index. Local post routes show the author timeline and complete retained body. Ordinary internal link activation uses the application router; modified clicks keep browser behavior.

Body search decorates text nodes without rebuilding native players. Generated labels and player controls are excluded. Authored attachment titles inside the retained-media section remain searchable. The post detail always includes two lists of downloaded items. `images` holds photos and `media` holds video, audio and files. Both use the same opaque IDs and relative paths as the Media screen and put retained copies last. The pager follows filtered rows and inserts an excluded current post using the same timestamp and ID order as the backend, including microseconds and Unicode IDs.

## Media filters

The media route accepts `view=all|images|videos|audio|files`, `tag`, `order=newest|oldest`, `unseen=0|1` and `fav=0|1`. Defaults are All, newest first and no tag or mark filters. Repeat `view` for a union of types and `tag` for a union of exact post tags. The two groups combine with each other and the mark filters. For example, `?view=files&view=audio&tag=lesson` lists files and audio from posts tagged lesson. All combines images, both video sources and audio. Files require explicit selection. Combining `all` with another view returns 400. Other validation rules match those of the posts route.

Only recorded downloaded pieces are listed. Copies retained after the author removed a piece or locked its post remain available. Current pieces precede removed copies in either date order. Equal dates use the full post ID, then inventory position and media ID for stable ordering. `posts` contains each listed post's metadata once, keyed by its full ID.

Favorites filter the owning post. Unseen filters individual pieces: playback is unfinished, and the post has no seen mark or the piece was added after that mark. A new piece does not put older pieces from the same seen post back in Unseen. The shared post's `seen` flag reports its mark even when a new piece appears in Unseen.

Counts apply the same mark and tag filters across every view, independently of the selected types. `counts.all` excludes files. `missing` counts current pending, failed, unavailable and locally deleted pieces in the selected views. Removed pieces without a downloaded copy do not count. List and count queries share one index snapshot. An unfiltered kind view's recorded sizes sum to the author's storage total for that kind, without reading media files.

## Filter counts

The two facet routes accept exactly the parameters of their corresponding list. Each returns a `FilterFacets` object from one index snapshot. Post counts measure distinct posts. Media counts measure individual downloads, including retained copies. Search applies to every post count.

| Field | Filter group omitted | Meaning |
| --- | --- | --- |
| `kinds` | `kind` or `view` | Counts for `images`, `videos`, `audio`, `files` and `all`. For posts, `all` includes text-only posts. For media, `all` excludes files. |
| `statuses` | All status flags | `all` counts the selection without status flags. `unseen`, `fav`, `locked` and `incomplete` each count a single status. The last two are zero for media. |
| `tags` | `tag` | A sorted list of every exact tag of the author with its matching count, including zeroes. |
| `total_tags` | `tag` | The selection size with no tag filter. Untagged entries count too, and an entry with several tags counts only once. |

## Snapshots and paths

Images expose their saved thumbnail through `thumb_path`, falling back to the original path when no thumbnail is recorded. Videos keep their saved previews. These indexed paths do not prove that the file still exists; a photo tile should retry its original `path` if loading `thumb_path` fails. `cover_path` retains its original-image meaning.

`/thumbs/{author}/{post_id}` checks current canonical candidates and local files: images in body order, the first Boosty video's preview, then a locked teaser. For each image it serves a nonempty local thumbnail, or redirects to that image's usable original under `/media/`. A retained thumbnail remains usable after its original is deleted. Removed pieces cannot become covers. Missing, empty or unsafe candidates are skipped; no usable candidate returns 404. Direct responses support HEAD, Range and conditional requests with the same image headers as local media. The route never redirects to Boosty.

Lists, tags and author totals use the prepared index. A post detail reads its current canonical body, access overlay, marks and cover together through one reader operation. Canonical files are independent records, not a cross-file transaction. Lists may remain stale until the next preparation or writer update while a detail already reflects a changed or missing record. A read request never synchronizes the index or reconciles local media status.

Post and media paths in JSON are relative to the author. Author artwork URLs and HTML media URLs already point under `/media/`. Encode each stored path component once when building an address; literal percent signs, Cyrillic names, spaces, `#` and `?` must remain filenames. Media IDs are opaque values combining the full post ID and its media key, not disposable SQLite IDs.

Post detail returns downloaded photos in `images` and the other downloaded items in `media`. The reader uses the exact saved image path to look up its opaque ID for file actions. Retained downloaded copies removed by the author remain in the detail response. Missing files do not become downloads or record updates during reads; a later media request may return 404. `has_folder` reports whether the stored folder currently resolves within the author boundary. It grants no permission to open an application or folder on this computer.

## File responses and failures

Only listed authors can supply files. Resolved paths stay within their author directory, including contained symlinks. Raster images, audio, video, PDF and plain UTF-8 text may display inline. HTML, SVG, XML, MHTML and unknown types download with an inert sandbox. A confirmed generated `post.html`, requested by its exact canonical path, receives a scripted sandbox with an opaque origin. File bytes never come from a compressed sibling with a different name.

For a confirmed generated page, the HTTP response rewrites local image, audio, video and poster URLs with signatures for individual resources. Stored HTML and links to other pages stay unchanged. Each server instance uses a new signing key; a signature is bound to one author-relative path and remains valid for that instance so later seeking still works. The media route verifies the signature, containment and resolved file type before permitting cross-origin embedding of raster images, audio or video. Ordinary media URLs, errors, HTML/SVG and document downloads retain `Cross-Origin-Resource-Policy: same-origin`; no CORS access is granted. Adapted pages and signed media responses use `Cache-Control: no-store`.

The saved-page theme switcher tolerates unavailable browser storage. In a sandbox it changes only the current page; it does not read or write the viewer's theme preference.

Expected failures share `{ "error": { "code": "...", "message": "..." } }`: invalid filters return 400, absent resources return 404, and unreadable or corrupt library data return 409 with `library_unavailable`. HTTP errors disclose no absolute library paths. Host/write guards retain their 421/403 responses. Reader I/O, file resolution and body rendering run in worker threads with independent SQLite connections.

The Python models generate `viewer-ui/src/library/model/api.gen.ts`; run `task ui:types` after changing a contract. Focused HTTP checks run with `uv run pytest test/unit/viewer/ test/e2e/viewer_startup_test.py`.

## User marks

Writes require `application/json`. When present, `Origin` and `Sec-Fetch-Site` must identify a same-origin request. Writes change viewing marks, preserving downloaded content and media. The post page exposes seen marks, favorites and inline playback positions. The timeline can mark a selection of posts and undo that change.

| Route | Body and result |
| --- | --- |
| `PUT /api/authors/{author}/posts/{id}/marks` | Exactly one of `{ "seen": true }` or `{ "favorite": true }`; returns the fresh post row and author totals. Use false to clear a mark. |
| `POST /api/authors/{author}/marks` | `{ "seen": true, "filters": {}, "post_ids": ["id1", "id2"] }` applies the post list filters within the confirmed IDs and returns `{ "count": N }` for actual changes. |
| `POST /api/authors/{author}/marks/selection` | `{ "post_ids": ["id1", "id2"], "seen": true }` returns `{ "count": N, "undo": "..." }`. The token is null when nothing changed. |
| `POST /api/authors/{author}/marks/undo` | `{ "undo": "..." }` returns `{ "count": N }` for the marks actually restored. |
| `GET /api/authors/{author}/marks/progress` | Active bulk state with `active`, nullable `total`, `completed` and `changed`; accepts no query parameters or body. |
| `PUT /api/authors/{author}/media/{id}/position` | `{ "seconds": 120, "duration": 1800 }`; returns the media item with its saved position and finished state. |

Mark values are strict booleans. Playback values are finite, nonnegative numbers; booleans, strings, NaN and Infinity are invalid. Invalid bodies and malformed media identities return 400. An unknown resource returns 404. Locked posts reject seen/favorite changes with 409 and are excluded from bulk marking. Previously saved marks remain intact. Playback still works for downloaded video/audio retained after a post became locked or the author removed the piece.

Opening a post never marks it seen. New pieces make a previously seen post Updated; a text-only edit or a returning piece with its original addition time does not. Marking it seen again acknowledges the newest observed content. If imported addition times are ahead of the local clock, this watermark is no earlier than those times. Favorite and playback changes preserve the seen mark.

A position in the last 10 seconds, or last 5 percent when shorter, is finished. A 24-second clip therefore finishes at 22.8 seconds. Finished playback stores a zero position for the next play; saving an earlier position clears the finished state. Zero duration means unknown duration and does not mark completion. Finishing media does not mark the entire post seen.

The UI resumes after metadata is available, ignoring saved positions below one second. Start over saves zero immediately. Position writes are ordered per media identity across player remounts and use keepalive, including requests already in flight when the page closes. Browser termination can still prevent a queued request from starting. Cache responses update position fields without replacing the rendered player or unrelated marks; failed saves remain visible beside the player.

Favorite changes optimistically update the post, matching list rows and author counts. A failure rolls back those fields while preserving later playback or unrelated updates. The response row is merged into the complete detail, retaining body and media; query-specific search fragments stay on their rows. Relevant lists and counts refresh after pending favorite writes settle.

## Selected posts and undo

The selection route accepts a nonempty list of distinct full post IDs for one author. It ignores unknown IDs, missing bodies and locked posts. Even if none match, it never falls back to the full list. Only actual changes count. Updated posts are already unread, so marking a selection unseen preserves their existing timestamps. Marking them seen acknowledges the new pieces.

An undo token belongs to one author in one viewer instance. The UI offers Undo for ten seconds after a successful response. The token expires after 60 seconds, on successful use or when a later selection changes that author's marks. An invalid, expired or consumed token returns 409 with `mark_conflict`. The viewer keeps prior and written timestamps and the written seen revision in memory. All are server generated. The first durable change in a new selection invalidates the previous token even if the subsequent index write fails. A no-op keeps the prior token. Undo restores the previous value, including Updated, only if the post is still open and its seen mark remains unchanged. It preserves current favorites and playback positions. After a temporary 409 with `library_unavailable`, retry with the same token while it is valid. The UI keeps the original ten-second deadline. A later change of the seen revision prevents undo even if the timestamp is the same.

## Bulk progress and failure recovery

The viewer captures the full IDs of posts that would change when it opens the **Mark all** dialog. Both confirmation and retry send those same IDs and filters. The server only processes IDs still matching the filters at the start of the operation. An empty, null or duplicate list is invalid. The request body limit for this route is 4 MiB. For compatibility, clients that omit `post_ids` apply the filters to all matching posts at request time.

Progress reports handled identities and actual changes separately, including no-ops in `completed`. During selection `total` is null. Poll progress while the POST is pending. Its final response determines success. An idle progress response has `active=false`, null total and zero counts.

Filtered bulk marking, selection and undo share one active operation per author in a viewer instance. Another returns 409 with `marks_busy`. Disconnecting the browser does not cancel writes or release the active operation early. Shutdown waits for its worker. Progress state exists only during that operation.

Each mark is saved to canonical storage before its index projection. If an index update fails, the request returns 409 and already saved marks remain. Repeating the same request repairs the projection even when the canonical value is already correct. Bulk failure keeps the successfully saved prefix; refresh list/author data after an error. All cooperating viewer processes serialize mark edits per author through the library filesystem. Independent authors share the SQLite writer for one post at a time. Each projection rereads current content and marks in its write transaction. When different caches are in use, synchronize each cache to see changes made through the others.

## Local file actions

`GET /api/opener` reports `open`, `reveal`, `folders`, `system`, `root` and the system path separator `sep`. It is not cached. Ineligible requests receive disabled capabilities and no root path. The UI shows file actions according to these capabilities.

| POST route | Required JSON body |
| --- | --- |
| `/api/authors/{author}/media/{id}/open` | `{ "reveal": false }` to open; `{ "reveal": true }` to reveal in the file manager |
| `/api/authors/{author}/posts/{id}/open` | `{}` to open the saved post folder |

The media ID is the opaque ID from a media response. Both routes return 204 on success. The server obtains the recorded path from the index and checks it within the author's directory; clients supply no paths. Retained downloaded files remain eligible after removal or loss of post access. A missing file returns 404. A symlink whose target has a different file type can be revealed but cannot be opened. Post-folder symlinks cannot be opened.

Opening uses the system's default application, as a double-click does, including programs and scripts. Reveal selects the file where the file manager supports it. macOS uses Finder, Windows uses Explorer, Linux uses the desktop file manager with a folder fallback, and Termux supports opening files without reveal or folder actions. A reported OS failure returns 409 with its reason; a successful handoff does not prove the target application has finished loading.

These actions require a matching `Origin`, JSON and a browser on the viewer's own computer: loopback or the local address of the accepted connection. The Host must be localhost or an IP literal. Machine-name URLs, forwarded/proxy headers and other devices receive no local actions. When supplied on the capabilities GET, Origin and fetch metadata must also be valid; that GET does not require Origin. SSH disables real openers. Linux additionally requires a graphical session and `xdg-open`. Ordinary browsing remains available in these environments.

For local development, set `BOOSTY_VIEWER_OPEN_LOG` to a temporary JSONL path before starting `view`. The CLI announces recording mode; actions append their name and absolute resolved path without opening anything. This explicit hook works without a desktop and over SSH, while HTTP request guards still apply. Use it to check file actions on synthetic libraries. The ordinary application factory defaults to no opener; the CLI injects the detected system opener.
