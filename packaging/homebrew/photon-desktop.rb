# Homebrew cask template for the Photon tap (ABHISHEK-ROSHAN-000/homebrew-tap).
# Update `version`, each `url`, and each `sha256` on every release (from SHA256SUMS).
cask "photon-desktop" do
  version "0.1.0"

  on_arm do
    sha256 "REPLACE_WITH_SHA256SUMS_ENTRY"
    url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v#{version}/photon-desktop-mac-arm64.dmg"
  end
  on_intel do
    sha256 "REPLACE_WITH_SHA256SUMS_ENTRY"
    url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v#{version}/photon-desktop-mac-x64.dmg"
  end

  name "Photon"
  desc "Local-first AI staff for your computer"
  homepage "https://github.com/ABHISHEK-ROSHAN-000/photon"

  app "Photon.app"

  zap trash: "~/.photon"
end
