# JESTA

A browser, launcher and workspace for Windows, all in one app.

- **Browser:** real Chromium tabs, bookmarks, history, downloads, reader view and private windows.
- **Command palette (Ctrl+K):** search your apps, files, games, music, tabs, bookmarks and settings from anywhere.
- **Library:** your apps, chosen folders, Steam games and local music in one place.
- **Workspaces:** separate sets of tabs and pinned items for different activities.

Everything stays on your computer. JESTA only indexes folders you choose and sends none of your data anywhere.

## Download

Get **JESTA-Setup** from the [latest release](../../releases/latest) and run it. It installs for your Windows account and adds desktop and Start menu shortcuts. After that, JESTA keeps itself up to date.

Windows may warn that the installer is from an unknown publisher, because it isn't code-signed. Choose **More info → Run anyway**.

## Development

```
npm install
npm run dev        # run from source
npm test           # unit tests
npm run package    # build release/win-unpacked/JESTA.exe
```

To publish a new version, double-click `Release-JESTA.cmd`, or use **Actions → Release JESTA → Run workflow** on GitHub. See [DEVLOG.md](DEVLOG.md) for the architecture and status.
