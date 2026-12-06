import { resolveChannel } from "./utils"

const arg = process.argv[2]

const channel = arg === "dev" || arg === "beta" || arg === "prod" ? arg : resolveChannel()

const appId = channel === "prod" ? "ai.photon.desktop" : `ai.photon.desktop.${channel}`

const productName = channel === "prod" ? "Photon" : `Photon ${channel.charAt(0).toUpperCase() + channel.slice(1)}`

const summary = `Local-first AI staff${channel !== "prod" ? ` (${channel})` : ""}`

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<component type="desktop-application">
  <id>${appId}</id>

  <metadata_license>CC0-1.0</metadata_license>
  <project_license>MIT</project_license>

  <name>${productName}</name>
  <summary>${summary}</summary>

  <developer id="ai.photon">
    <name>Photon</name>
  </developer>

  <description>
    <p>
      Photon is a local-first assistant that runs on your machine and keeps your data under your control.
    </p>
  </description>

  <launchable type="desktop-id">${appId}.desktop</launchable>

  <content_rating type="oars-1.1" />

  <url type="bugtracker">https://github.com/ABHISHEK-ROSHAN-000/photon/issues</url>
  <url type="homepage">https://github.com/ABHISHEK-ROSHAN-000/photon</url>
  <url type="vcs-browser">https://github.com/ABHISHEK-ROSHAN-000/photon</url>
</component>
`

await Bun.write(`resources/${appId}.metainfo.xml`, xml)

console.log(`Generated metainfo for ${channel} at resources/${appId}.metainfo.xml`)
