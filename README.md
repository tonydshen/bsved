# bsved: Blue Sky Video Editor (desktop)

Installable desktop editor. All editing is local (bundled FFmpeg); uploading is an optional "Publish".

- `npm install`, `npm run dev` to run; `npm run typecheck`; `npm run test:engine` renders sample projects.
- `npm run dist` builds an installer for the OS it runs on. Windows (NSIS, per-machine, choose app folder, choose Projects folder) and macOS (dmg + zip) installers are built by `.github/workflows/build.yml` (Actions > Build installers > Run workflow); each OS must build its own so the right FFmpeg is bundled.
- `backend/` is the server half (`bsved_api.php`: register / sign in, app code 1003 in `bluesky.customers`). Deploy with `./deploy.sh` on the server (`./update.sh` commits and pushes from the dev machine).
- Projects folder: chosen in the Windows installer or in the app ("Change folder…"); stored in `<appData>/Blue Sky Video Editor/projects-folder.txt`.
