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
      sha256 "9620cdd8e1118a64a061df1c1f567a85813048c3b3f534d7fc3de4c7554b529f"
    end
    on_intel do
      url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v0.1.0/photon-darwin-x64.zip"
      sha256 "fd17b23350580f5586dad4c8eb68a42948c4fa9d48661a6b030624ab52fd1b78"
    end
  end

  on_linux do
    on_arm do
      url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v0.1.0/photon-linux-arm64.tar.gz"
      sha256 "85f919ecad5d061d2cddf5479df87ccab1ca9090523efabe9fb5042cd43c2878"
    end
    on_intel do
      url "https://github.com/ABHISHEK-ROSHAN-000/photon/releases/download/v0.1.0/photon-linux-x64.tar.gz"
      sha256 "ecb1e34eb26c784935eb3d25fec43af06ffba352033123091c3b83fcdbd8bcf0"
    end
  end

  def install
    bin.install "photon"
  end

  test do
    assert_match "photon", shell_output("#{bin}/photon --version")
  end
end
