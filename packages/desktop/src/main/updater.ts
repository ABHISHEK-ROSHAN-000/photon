import { app } from "electron"
import { autoUpdater } from "electron-updater"

/**
 * Desktop auto-update from GitHub Releases (the generic feed electron-builder
 * writes into app-update.yml from the publish config). Packaged prod builds only;
 * PHOTON_UPDATES=0 opts out entirely. Failures are silent — updates must never break launch.
 */
export function initUpdater() {
  if (!app.isPackaged) return

  if (process.env.PHOTON_UPDATES === "0") return

  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on("error", (error) => {
    console.warn("[updater]", error instanceof Error ? error.message : String(error))
  })

  setTimeout(() => {
    void autoUpdater.checkForUpdatesAndNotify().catch((error) => {
      console.warn("[updater]", error instanceof Error ? error.message : String(error))
    })
  }, 5_000).unref?.()
}
