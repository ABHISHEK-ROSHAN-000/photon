# Homebrew formula template for the Photon tap (ABHISHEK-ROSHAN-000/homebrew-tap).
# Update `version`, each `url`, and each `sha256` on every release (from SHA256SUMS).
class Photon < Formula
  desc "Local-first AI staff: daemon, desktop app, CLI, and TUI"
  homepage "https://github.com/ABHISHEK-ROSHAN-000/photon"
  version "0.1.0"
  license "MIT"

  on_macos do
    on_arm do
      url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v0.1.0/photon-darwin-arm64.zip"
      sha256 "REPLACE_WITH_SHA256SUMS_ENTRY"
    end
    on_intel do
      url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v0.1.0/photon-darwin-x64.zip"
      sha256 "REPLACE_WITH_SHA256SUMS_ENTRY"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v0.1.0/photon-linux-arm64.tar.gz"
      sha256 "REPLACE_WITH_SHA256SUMS_ENTRY"
    end
    on_intel do
      url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v0.1.0/photon-linux-x64.tar.gz"
      sha256 "REPLACE_WITH_SHA256SUMS_ENTRY"
    end
  end

  def install
    bin.install "photon"
  end

  test do
    assert_match "photon", shell_output("#{bin}/photon --version")
  end
end
