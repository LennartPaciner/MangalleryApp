<div align="center">

<img src="src-tauri/icons/128x128@2x.png" width="112" alt="GalleryApp icon" />

# GalleryApp

**A local desktop library for your image galleries and manga.**

Import folders, tag and rank them, and read them in a tabbed viewer.<br />
Everything is stored in a single SQLite file that you control.

![Tauri 2](https://img.shields.io/badge/Tauri-2-24C8DB?logo=tauri&logoColor=white)
![Angular 19](https://img.shields.io/badge/Angular-19-DD0031?logo=angular&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-backend-B7410E?logo=rust&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-bundled-003B57?logo=sqlite&logoColor=white)

[Features](#features) · [How it works](#how-it-works) · [Getting started](#getting-started) · [Shortcuts](#shortcuts) · [Project structure](#project-structure)

<img src="docs/screenshots/home.webp" width="900" alt="Home page with a grid of random galleries" />

</div>

> [!NOTE]
> The user interface is in German. The screenshots show generated demo content.

## Features

### Galleries

<img src="docs/screenshots/gallery.webp" width="800" alt="A gallery with its cover, weighted tags, artist and image grid" />

- **Import** a folder of JPG, PNG or WebP images. You see a preview first, and nothing is stored until you save it.
- **Organize** by artist, title and tags. Each tag has a weight from 1 to 10 for each gallery.
- **Update** a gallery from a newer folder while keeping its artist, title and tags.
- **Rediscover** your collection with random galleries on the home page.

### Tags and ranking

<img src="docs/screenshots/search.webp" width="800" alt="Tag search results ranked by weight" />

- **Search by several tags.** Results contain all of them, ranked by the sum of their weights.
- **Sort by drag and drop** in tag, artist and manga views.
- **Keep your favorites** in *Top Galerien*, a built-in list for up to 1,000 galleries.
- **Rename or merge tags.** Renaming a tag to an existing name combines the two.

### Manga

<img src="docs/screenshots/manga-library.webp" width="800" alt="Manga library with reading progress" />

- **Import a whole series at once.** Each subfolder becomes a chapter, and chapter numbers are read from the folder names.
- **Pick up where you left off.** Progress is saved for every chapter.
- **Find a series** by title, artist or tag.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/manga-work.webp" alt="Series page with a continue button and chapter list" /></td>
    <td width="50%"><img src="docs/screenshots/manga-reader.webp" alt="Manga reader showing a single page" /></td>
  </tr>
  <tr>
    <td align="center"><b>Series page</b><br />Chapters, progress and a continue button</td>
    <td align="center"><b>Reader</b><br />Left to right, right to left, or continuous scroll</td>
  </tr>
</table>

### Everywhere in the app

- **Browser-style tabs** with previews. Middle-click opens an item in the background.
- **Dark and light mode.** The app remembers your choice.
- **Portable data.** Export the library to one file, import it on another device, or move the database to another drive.

<img src="docs/screenshots/light-mode.webp" width="800" alt="Manga library in light mode" />

## How it works

```mermaid
flowchart LR
    Folder[Image folder] --> Hash{Already<br/>stored?}
    subgraph Backend[Rust backend]
        Hash -- no --> Process[Resize, compress,<br/>create thumbnail]
        Process --> DB[(SQLite<br/>app.db)]
    end
    Hash -- yes --> Skip[Skip duplicate]
    DB -- "img:// protocol" --> UI[Angular interface]
```

1. **Detect duplicates.** The backend computes a SHA-256 hash of each original file. An image that is already in the library is not stored again.
2. **Process.** Gallery images are limited to 2000 px on the longer side. Manga pages are limited to 2000 px in width, so long webtoon pages stay readable. Images are compressed as WebP, unless the original already fits and is no larger.
3. **Store.** The image, its thumbnail and its metadata go into SQLite. Your original files are not changed, and the app no longer needs them.
4. **Display.** The interface loads images through a custom `img://` protocol: thumbnails for grids, full size for reading.

### Where your data lives

On first launch, you choose where to keep the database, `app.db`. You can later move it or switch to another one on the *Info* page. The default location is the app data folder, which is `%APPDATA%\com.angular-webapp` on Windows.

Your library stays on your device. The interface does load its font and icons from Google Fonts, so icons may be missing if you start the app offline.

## Getting started

### Requirements

| Tool | Notes |
| --- | --- |
| [Node.js](https://nodejs.org/) | Version 22 |
| [Rust](https://rustup.rs/) | Stable toolchain |
| [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) | Windows: select *Desktop development with C++* |
| WebView2 | Windows: usually already installed |

The app is developed on Windows. For other systems, see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/).

### Run the app

```bash
git clone https://github.com/LennartPaciner/MangalleryApp.git
cd MangalleryApp
npm ci
npm run tauri dev
```

The first start takes a few minutes because all Rust dependencies are compiled. `npm start` alone only serves the interface, which cannot work without the Rust backend.

### Build an installer

```bash
npm run tauri build
```

The installers are written to `src-tauri/target/release/bundle/`.

### Run the backend tests

```bash
cd src-tauri
cargo test
```

### Prepare a manga for import

Use one folder per series with one subfolder per chapter. The parent folder's name is suggested as the artist:

```text
Artist Name/
└── Series Title/        ← select this folder
    ├── Chapter 1/
    │   ├── 001.jpg
    │   └── 002.jpg
    └── Chapter 2/
        └── 001.jpg
```

A folder that contains only images is imported as a single chapter.

## Shortcuts

| Input | Action |
| --- | --- |
| <kbd>←</kbd> <kbd>→</kbd> | Turn the page, following the reading direction |
| <kbd>Space</kbd> / <kbd>Page Down</kbd> | Next page in the manga reader (page modes) |
| <kbd>Page Up</kbd> | Previous page in the manga reader (page modes) |
| <kbd>Esc</kbd> | Close the manga reader |
| <kbd>Ctrl</kbd> + mouse wheel | Zoom |
| <kbd>Ctrl</kbd> + <kbd>F</kbd> | Search chapters on a series page |
| Middle-click | Open in a background tab, or close a tab |
| Right-click | Show more actions, such as editing tags or setting a weight |

## Project structure

```text
src/app/
├── core/         Services and utilities
├── features/     Pages: home, gallery, import, manga, tags, artists, search, info
└── shared/       Reusable components: tabs, tiles, dialogs, progress
src-tauri/src/
├── commands.rs   Commands the interface can call
├── imaging.rs    Resizing, WebP compression and thumbnails
├── location.rs   Choosing, moving and switching the database
├── disk.rs       Drive and free-space checks
└── db/           Schema, migrations and queries
```
