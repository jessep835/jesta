# JESTA — development log

A concise record of what exists, how it fits together, what was tested and what is left.
Newest session first.

---

## Session 1 — 2026-12-29

### State at end of session

Everything listed below is implemented, wired end to end and persisted. Nothing in the UI is a placeholder.

**Verification status**

| Check | Result |
| --- | --- |
| `npm run typecheck` (src + tests) | Clean |
| `npm run lint` (src + tests) | Clean |
| `npx vitest run` | 13 files, 100 tests passing |
| `npm run build` | Passes (main 231 kB, worker 1.0 MB, preload 17 kB, renderer via Vite) |
| `npm run package` (`electron-builder --win --dir`) | Produces `release/win-unpacked/JESTA.exe` (unsigned, 396 MB unpacked) |
| Packaged smoke test | `JESTA.exe` launched on a fresh profile; indexing (unpacked worker), music metadata, Steam discovery and search all worked; window closed cleanly |

### Acceptance journeys (spec section 18)

All of these were run against the real app (`npx electron .`, with a separate profile via `JESTA_USER_DATA`). I drove them over DevTools and the main-process inspector, sending input through `webContents.sendInputEvent`, which takes the same `before-input-event` path as a physical keyboard.

1. **Restore previous session.** Pass. Three tabs and the active tab came back, both after an unclean exit and after a normal quit.
2. **Multiple independent tabs.** Pass. Each tab is its own `WebContentsView` and Chromium page. Background tabs report `visibilityState: hidden`. No page has `process`, `require` or `window.jesta`.
3. **Navigate using the address bar.** Pass. `example.com` became https, a full path loaded as-is, and a phrase went to the default search engine.
4. **Command palette from anywhere.** Pass. Ctrl+K pressed inside a DuckDuckGo page opened the palette with the input focused. The system-wide shortcut is confirmed registered with the OS, but I didn't press it from another app.
5. **Find and launch an installed app.** Pass. The palette found "Notepad" (Microsoft Store app), and Enter started a new Notepad process.
6. **Steam discovery and launch.** Discovery passed against a real Steam install: every installed game was found, with real playtime, last played and artwork. For launch, Play sent `steam://rungameid/<appid>` to the shell and recorded the launch. I intercepted that call so a game wasn't actually started.
7. **Find a file in an indexed folder.** Pass. The palette found `Zephyr launch plan.txt` inside an indexed fixture folder.
8. **Open that file.** Pass. Enter opened it in Notepad, with its name in the title bar.
9. **Play a local music track.** Pass. A WAV fixture with RIFF tags played, and its title, artist and album were read. Progress went 13% → 26% → 44% over about 3 seconds, and Media Session metadata was set.
10. **Workspace persists across restart.** Pass. Created the workspace in the UI, opened a tab and pinned a file. After quitting and relaunching, the workspace, its tab and its pin all came back, and the other workspace kept its 3 tabs.
11. **Download and access via the manager.** Pass. Downloaded 3 MB from a local server by clicking a link in the page. It completed in the configured folder and appeared in the Downloads view. "Show in folder" revealed exactly that file.
12. **Bookmark, then find it via search.** Pass. Bookmarked with Ctrl+D in the page and closed the tab. The palette then returned the page in the `bookmark` category.
13. **Persistent setting survives restart.** Pass. Chose Light in Settings → Appearance, and the theme was still applied after quit and relaunch.

**Bugs found and fixed during verification**
- Fuzzy matching crashed with `toUpperCase of undefined` on titles whose length changes when normalised (ligatures, "İ", decomposed accents). It now uses a length-preserving normaliser. There's a regression test.
- The Escape key didn't close the palette once focus had left it. A window-level handler now closes it.
- Media Session `playbackState` was never updated, so Windows' media overlay showed the wrong state. It's now synced on play and pause.
- Long subtitles (such as the downloads path) pushed header actions off-screen. The title area now shrinks and actions don't.
- The walker only checked for cancellation per directory. It now also checks per entry.
- Earlier in the session: tabs were only 115 px wide. Windows paths typed into the omnibox were treated as searches. Importing a Netscape file with no bookmarks left an empty folder behind.

### Architecture

```
src/
  shared/     types, settings defaults, IPC contract + validators, omnibox, fuzzy ranking, shortcuts
  main/       Electron main process
    index.ts        app lifecycle, protocol, tray, global shortcut, orderly shutdown
    window.ts       JestaWindow: chrome renderer + TabManager, bounds, close confirmation
    browser/        tabs (WebContentsView), tablist, downloads, permissions, favicons, page menus, reader
    services/       SQLite stores: library, media, bookmarks, history, workspaces, pins, settings,
                    search (universal ranking), indexer (worker host), steam, apps (Start menu + UWP)
    workers/        indexer-worker (file walk + music-metadata off the main thread), walker
    db/             node:sqlite wrapper (WAL, FKs, savepoint transactions), PRAGMA user_version migrations
    ipc/            IpcRouter (sender + frame validation, schema validation) and handlers
    launcher.ts     opening items with no shell string building; steam:// for games
    media-protocol  jesta-media:// serves icons, thumbs, game art and audio (with ranges) by id only
  preload/    contextBridge: typed invoke/on, nothing else
  renderer/   React 19 + Zustand. shell/ (sidebar, tab strip, toolbar, palette), views/, components/ui
tests/        vitest: fuzzy, omnibox, shortcuts, ipc, db, settings, workspaces, tablist,
              bookmarks/history, steam, apps, indexing/metadata/launcher, search
```

**Key decisions**
- **Real tabs.** Tabs are `WebContentsView`s owned by the main process. HTML can't draw over a native view, so overlays (palette, dialogs, popovers) call `useLayer`. The main process then snapshots the page and hides the view while the overlay is open. Tab, page and browser menus are native menus.
- **Security.** The chrome renderer runs with `contextIsolation` and `sandbox`, and has no Node. Web tabs get a separate session partition and no preload. Every IPC call is checked: the sender must be a JESTA window's own top-level frame, and the input must match its schema. Launching never builds shell strings: games go through `steam://rungameid/<digits>`, UWP apps through a validated AUMID, and arguments are split without any shell expansion.
- **Indexing is opt-in.** Only folders the user adds are indexed (first run suggests a few, all optional). The scan runs in a worker thread with exclusions, pause/resume, throttling and progress events, and a file watcher handles incremental updates. Removing an item from the library never deletes the file.
- **Search.** SQLite FTS5 provides candidates. These are ranked by fuzzy tiers (exact > prefix > word-prefix > substring > acronym/subsequence > typo), frecency, learned picks per query prefix, and source weights. Everything runs locally.
- **Steam.** Steam data is read-only: `libraryfolders.vdf`, `appmanifest_*.acf`, `localconfig.vdf` (playtime and last played) and the local artwork cache. Nothing is invented. Missing artwork falls back to a lettered tile.

### Running

```
npm install
npm run dev          # Vite + Electron
npm run build        # production bundles into dist/
npm start            # run the built app
npm test             # vitest
npm run package      # release/win-unpacked/JESTA.exe
npm run dist         # NSIS installer
npm run icon         # regenerate build/icon.png + icon.ico from the brand mark
```

To use a throwaway profile, set `JESTA_USER_DATA=<folder>`. The single-instance lock is per profile.

### Known limitations / outstanding work

- **Extensions.** Only what Electron supports: unpacked Chrome extensions loaded from a folder (Settings → Advanced), reloaded at startup. There's no Web Store install and no toolbar popups. Electron supports only part of the `chrome.*` APIs, so many extensions won't work, and none was tested this session.
- **Steam launch.** The `steam://` hand-off is verified, but this session never ran a game end to end, to avoid starting a game on the test machine.
- **Global shortcut.** Confirmed registered with the OS, but not pressed from another app.
- **Code signing.** Not configured, so SmartScreen will warn on the installer.
- **No crossfade.** It was removed from settings rather than left unimplemented.
- **Ideas for next sessions:**
  - Library thumbnails for video files (only images get thumbnails today).
  - Per-site zoom memory UI in Settings (zoom persists per site, but there's no list to manage it).
  - Sync between devices is out of scope by design: everything is local.

## Music streaming and direct game launching (v0.2.0)

**Music without downloads.** Media now opens on a Discover screen when no music folders are set up.
- Discover: full tracks from Audius's public API (trending, genres, search).
- Radio: live stations from Radio Browser (most listened, by local country, by genre, search).
- Saved: songs and stations you heart, kept in a new `saved_streams` table.
- Services: opens YouTube Music, SoundCloud, Bandcamp, Mixcloud, Audiomack and Audius as JESTA tabs.
- Spotify, Apple Music and Tidal are not listed. They need Widevine DRM, which stock Electron lacks, and the screen says so.
- Streamed items use negative ids, so they never mix with local library rows.
- The player skips seeking and saving progress for live radio.

**Games.**
- Steam games start through `steam.exe -silent -applaunch <id>`. The game opens straight away and Steam stays in the background.
- Epic Games installs are read from the launcher's manifests (games only, skipping DLC and incomplete installs). Covers come from its catalog cache. They launch through the launcher's silent launch link.
- GOG Galaxy installs are read from the registry and their program files start directly.
- Games show "Starting…" and then "Playing" (Steam's RunningAppID value, or the process list for others). The monitor polls only while a launched game is tracked.

Verified in a scratch profile:
- Discover listed 100 tracks, and one played (position advanced).
- A radio station played live and appeared in Saved after hearting it.
- SoundCloud opened as a JESTA tab.
- Genshin Impact was discovered from Epic with its cover.
- Notepad, added as a test game, went Starting… → Playing → back to Play when it was closed.
- Real Steam/Epic games were not launched during testing.

## JESTA Search and browser settings (v0.3.0)

**JESTA Search** is the new default engine (keyword `j`).

*Where results come from*
- Web results are DuckDuckGo's real results page. JESTA does not copy results out of other sites' pages.
- An automated fetch of DuckDuckGo's results was met with its bot check. JESTA does not try to get around it.

*How it looks like JESTA*
- JESTA sets colours, font, region, SafeSearch and behaviour through the URL settings DuckDuckGo documents.
- It never sets the branding or ad parameters (`ko`, `kr`, `k1`, `k4`), because DuckDuckGo asks apps not to.
- A JESTA page style adds rounded result cards, JESTA spacing, focus rings and scrollbars. It restyles only and hides nothing; a test enforces this.

*JESTA's additions*
- A JESTA Search bar above results: matches from this PC (found locally), SafeSearch, and a settings button.
- The address bar shows "JESTA Search · query" instead of the long address.
- Search suggestions use DuckDuckGo's suggestion endpoint, the same one browsers use for it. Sent without cookies, never in private windows, and can be turned off.

**New settings**
- *JESTA Search:* SafeSearch, region, match JESTA's look, show matches from this PC, instant answers, infinite scroll, site icons, full addresses, auto-load images, open results in a new tab.
- *Browsing:*
  - Search suggestions.
  - HTTPS-only mode: upgrades page loads except local addresses. On failure it explains the risk and offers "Continue to HTTP site" for the session.
  - Default zoom, autoplay, spell check.
- *Downloads:* show a notice when a download starts, open the downloads folder.

**Fix:** switching Settings sections crashed the whole window. An effect returned `scrollTo()`, which newer Chromium makes return a Promise, so React treated it as a cleanup function.

**Verified in a scratch profile**
- A search loaded 10 results, with no bot check, in JESTA's colours and font and with 12px rounded cards.
- The bar showed Warframe from this PC.
- Switching SafeSearch to Strict reloaded the page with `kp=1`, and DuckDuckGo showed "Safe search: strict".
- Suggestions appeared while typing.
- HTTPS-only: example.com was upgraded. neverssl.com showed the warning, and Continue loaded it.
- All 12 Settings sections opened without errors.

## Xbox app and Microsoft Store games (v0.3.1)

**Discovery**
- Games now include titles installed through the Xbox app or the Microsoft Store.
- JESTA reads each game's `MicrosoftGame.config` in any drive's `XboxGames` folder.
- It matches that to Windows' list of installed apps for the launch id, and skips folders left by uninstalled games.
- Minecraft (Launcher and for Windows), Minecraft Education and Roblox are also found when installed from the Store without an XboxGames folder.

**Launching and status**
- Games launch through Windows like any Store app.
- "Playing" status uses each game's executable names.

**Logo cards**
- These packages ship square logos, not posters.
- Cards show the logo centred on a blurred glow of its own colours.

**Settings**
- Settings → Games has "Find Xbox app and Microsoft Store games".

Verified in a scratch profile: Minecraft for Windows, Minecraft Launcher and Roblox were found with the correct launch ids, and their logo cards render cleanly. None was launched during testing.

## Daily-browser basics, actions, smart search and play time (v0.4.0)

**Ads and trackers**
- Built-in blocking uses Ghostery's open-source filter engine with the EasyList and EasyPrivacy family of lists, cached on disk and refreshed every 4 days.
- The site button shows how many requests were blocked, and blocking can be switched off per site.
- Settings → Privacy has the master switch, an "Update now" button and the allowed-sites list.
- One combined request listener per session (HTTPS-only upgrade first, then blocking).

**Import**
- Bookmarks and history can be imported from Chrome, Edge, Brave, Vivaldi, Opera and Firefox profiles on this PC.
- It's offered in first run (a new step) and Settings → Browser.
- Files are copied before reading, so the other browser can stay open. Running it again only adds what's new.

**Passwords**
- After a sign-in, JESTA offers to save the password. Clicking a sign-in field offers saved accounts, and sign-up forms get a strong generated password.
- Passwords are encrypted with Windows DPAPI (safeStorage) and only handed to a frame on the exact origin they were saved for.
- The in-page helper runs in an isolated world, its chooser is in a closed shadow root, and it fills only on a real (trusted) click.
- Chrome's and Edge's CSV export can be imported. Those browsers lock their stored passwords, so they can't be read directly.

**Protected content**
- JESTA now ships castlabs' Electron for Content Security (v45.5.0+wvcus), which includes Widevine.
- "Play protected content" in Settings → Browser controls the `mediaKeySystem` permission. Previously that permission was always denied.
- Netflix also needs the app VMP-signed. `scripts/vmp-sign.cjs` does that in the release workflow once `EVS_ACCOUNT_NAME` and `EVS_PASSWD` secrets exist, and logs a skip otherwise.

**Workspaces**
- Workspace pins (apps, games, files, folders, and one playlist or saved station) can be set to open by themselves the first time the workspace is shown each session.

**Search that does things**
- Sums are worked out inline (with a safe parser, not `eval`).
- Understood requests: "resume" (last played game), "play something chill", "lofi", "jazz music", "pause", "next song" and "play <name>". "Play <name>" tries your games first, then your music, then Audius.

**Pages you've read**
- The text of visited pages is kept locally for search. Never for private windows, pages with a password box, or when history is off; it is cleared with history.
- Optional smart search downloads all-MiniLM-L6-v2 (23 MB) once from Hugging Face, pinned to a commit and checked with SHA-256.
- The model runs on ONNX Runtime's WebAssembly build in a worker thread. Results blend BM25 word matches with meaning matches.
- Time phrases are understood ("last week", "yesterday", "in March").

**Play time**
- JESTA records play sessions for any game in the library it sees running, including ones started outside JESTA. A background check runs every 30 s.
- Games shows "Now playing · N min", time played this week, and per-game totals. For Steam games the larger of JESTA's and Steam's own totals is shown, never the sum.

**Not done**
- An in-game overlay was not built: drawing inside games needs injecting code into their processes, which anti-cheat flags. The system-wide shortcut brings JESTA over borderless games instead.
- No sync. It would need a server holding people's data, which JESTA's design rules out.

**Robustness**
- `npm run smoke` opens every screen, first-run step and Settings section, failing on any error or blank window. It runs in CI and before every release.

**Verified in real JESTA windows (scratch profiles)**
- Ad blocking: 11 blocked on theverge.com, and 0 allowed versus 103 blocked when toggling the site.
- Import: about 11,400 history entries from 6 Chrome profiles with correct dates, and no duplicates when run again. Bookmark import is covered by tests; the test PC's profiles have no bookmarks.
- Passwords on a local test site:
  - Save prompt, then saved encrypted; the plaintext is not on disk.
  - Autofill on a real click. A script-faked click fills nothing, and a different origin is offered nothing.
  - An 18-character generated password filled into both fields.
- Widevine 4.10 installed. A Widevine-encrypted Shaka test stream decrypted and played (6 s, 154 frames). The same works in the packaged `JESTA.exe`.
- Workspace switch opened Notepad and started the saved radio station.
- Palette: "play something chill" plus Enter played a chillout station, and "12*7" showed "= 84".
- Smart search ranked the black-hole page for "article about a collapsed star I read today", the cookie page for "the baking dessert thing", and the tax page for "paperwork for the government". "From last week" correctly found none of these pages read today.
- Play time: a game started outside JESTA was detected, shown as Now playing, and recorded after closing.

**Not verified**
- Netflix and Spotify playback: there was no account to test with, and builds aren't VMP-signed yet.

## Movies (v0.5.0)

**What it is**
- A new Movies section in the sidebar (Ctrl+Shift+F) streams 1,062 free films inside JESTA's own player. No account, no ads.
- Today's pick, genre rows, search, My list, Continue watching, details with Wikipedia summaries and posters, subtitles where the Archive has them, and full screen.
- Keyboard: Space/K, ←/→, ↑/↓, F, M, C, Esc.
- "Watch <film>" in Ctrl+K plays a film directly.

**Only legal sources**
- Pirate sites were deliberately not used.
- A film is listed only if Wikidata records it as public domain in the United States, or it was released at least 96 years ago, and an Internet Archive copy of it really plays.
- Copyright statements that apply only to other countries are ignored. That's why Metropolis is in, while Psycho and Rebecca are out.
- `scripts/build-movie-catalog.mjs` builds `data/movies.json` at release time and checks every film's Archive copy with the same code the player uses (`src/main/movies/archive.ts`).

**Newer films**
- Recent, well-known films are never public domain, so the Movies page links to Tubi and Pluto TV, which are free with ads and need no account.
- Searching in Movies offers "Search Tubi for …". Tubi loaded in JESTA with its catalog on the test PC; availability depends on the country.

**Other changes**
- Sidebar sections added in an update now appear once for people with a customised sidebar; removing them afterwards sticks.

**Verified in a real JESTA window**
- His Girl Friday streamed at full length; seeking worked.
- Automatic subtitles loaded 1,286 lines and sit above the controls.
- Closing saved the position, Continue watching appeared, and after a restart it resumed at 46:41.
- Quitting with a film open kept the position.
- "watch the general" and "play night of the living dead" offered the film.

**Known limits**
- The Archive's automatic subtitles are often inaccurate.
- Many classics with no Archive link on Wikidata (for example Chaplin's The Kid) are not in this catalog. The generator can now match them by title and year, but that run takes over 10 minutes, so it is left for a later release.
- Once, a half-watched film was marked as finished. It could not be reproduced; progress saving now waits until the video has loaded and has a stricter "finished" rule.
