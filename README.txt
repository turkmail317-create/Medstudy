MEDSTUDY HUB v2 — offline HTML study library for iPad

WHAT IT DOES
- Imports .html/.htm files from the Files app and keeps them on this iPad (works offline).
- Saves progress for each file separately: ticked checkboxes, open/closed sections,
  where you stopped reading, and anything the file saves for itself.
- Shows "x/y ticked" progress on each file card.
- Folders: create, rename and delete them; move files with the ⋯ button on a card.
  Imports go into whichever folder you have open.
- Re-importing a file with the same name updates it and keeps its progress.
- Search, bookmarks, recently opened, dark mode, backup and restore.

SET UP (all on the iPad, about 10 minutes, once)
1. In Files, tap the medstudy-hub zip to unzip it.
2. In Safari, go to github.com and sign up for a free account. Verify your email.
3. Tap + (top right) > New repository. Name it: medstudy. Leave it Public. Tap Create repository.
4. Tap "uploading an existing file". Tap "choose your files", open the unzipped folder,
   select ALL files inside it (not the folder itself), and add them. Tap Commit changes.
5. Open the repo's Settings > Pages. Under "Build and deployment" set Source to
   "Deploy from a branch", Branch to "main" and folder "/ (root)". Tap Save.
6. Wait 1–2 minutes. Your app is at: https://YOUR-USERNAME.github.io/medstudy/
7. Open that link in Safari > Share > Add to Home Screen. Keep "Open as Web App" on. Tap Add.
8. Open MedStudy from the Home Screen once while online. From then on it works offline.

IMPORTANT
- Always use the Home Screen icon. The Home Screen app has its own storage, separate from Safari tabs.
- Deleting the Home Screen icon deletes the library inside it. Export a backup first.
- Keep the same username and repo name forever: the library is tied to that web address.
- Use Backup library now and then, and save the file to iCloud Drive in Files.
- The repo is public, but it only contains this app's code. Your study files never leave the iPad.

UPDATING THE APP LATER
Upload the new files to the same repo (same names replace the old ones) and commit.
Open the app online; the update applies the next time you open it.

LIMITS
- Single self-contained .html files only (no separate image/CSS/JS files).
- Checkboxes are matched by their position in the file. If you heavily change a file and
  re-import it, some ticks may land on the wrong item; use ⋯ > Reset progress if that happens.
