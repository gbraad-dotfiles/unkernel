// The images the page can run.
//
// scripts/mirror-images.mjs pulls each one (linux/arm64) with podman or
// docker, exports its root filesystem as one gzipped tar, and writes
// public/oci/<key>/{meta.json,rootfs.tar.gz}. The page reads the meta and
// fetches the tar from its own origin, so no registry, CORS or proxy is
// involved at runtime.
export const IMAGES = [
  {
    key: "debian",
    name: "Debian",
    note: "bookworm, zsh, dotfiles for gbraad and root",
    ref: "ghcr.io/gbraad-dotfiles/debian:latest",
  },
  {
    key: "fedora",
    name: "Fedora",
    note: "41, zsh, dotfiles for gbraad and root",
    ref: "ghcr.io/gbraad-dotfiles/fedora:latest",
  },
];
