# Homebrew cask template for the Photon tap (ABHISHEK-ROSHAN-000/homebrew-tap).
# Update `version`, each `url`, and each `sha256` on every release (from SHA256SUMS).
cask "photon-desktop" do
  version "0.1.0"

  # v0.1.0 ships Apple Silicon desktop builds only; Intel arrives with a later release.
  on_arm do
    sha256 "96fec71977f5718b3b5e981b2f06b9a4b5ca5ce8c146555beab47aa7932cb853"
    url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v#{version}/photon-desktop-mac-arm64.dmg"
  end

  name "Photon"
  desc "Local-first AI staff for your computer"
  homepage "https://github.com/ABHISHEK-ROSHAN-000/photon"

  app "Photon.app"

  zap trash: "~/.photon"
end
