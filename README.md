# dotfiles in the browser

Run the gbraad-dotfiles Debian and Fedora dev containers in a browser tab.
The page boots a Linux kernel compiled to WebAssembly with
[unkernel](https://github.com/pithings/unkernel).

The site is static. The build copies the images into the site. A run needs
no registry, no CORS proxy and no server.

## How it works

1. `scripts/mirror-images.mjs` pulls each image for linux/arm64. It uses
   podman or docker. It exports the container root file system and does not
   start the container. It writes `public/oci/<key>/rootfs.tar.gz` and
   `meta.json`.
2. The page reads the tar from the site. The first download is kept in the
   browser's Cache Storage, so a reload uses it. The bytes go into a
   `MemoryFs`, which unkernel mounts at `/mnt/oci` in the guest.
3. The guest unpacks the tar into a tmpfs. It mounts `/proc`, `/sys` and
   `/dev`. It starts a shell in the unpacked root as user `gbraad`
   (uid 1000) with zsh. The image has the dotfiles for `gbraad` and for
   root.

The page has two modes. The default starts the user shell. The systemd
option starts the image's own init (`/sbin/init`) as PID 1 in a PID,
mount, UTS and IPC namespace. It binds cgroup2 from the base into the
image. It waits for the systemd socket, then attaches a shell with
`nsenter`. This is the same shape as `docker run` plus `docker exec`.

systemd starts with the pids cgroup controller only. Some units fail.
The images lock the root account and start no getty, so the attached
shell is the login path. The systemd log is
`/var/log/kw-systemd.log` in the guest.

## Build locally

Needs Node 20 or later, and podman or docker.

```sh
npm ci
node scripts/mirror-images.mjs
npm run dev
```

Open http://localhost:5173/?image=debian.

The mirror step downloads about 750 MB. Use `--only debian` to mirror one
image. Set `KW_ENGINE=podman` or `KW_ENGINE=docker` to select the engine.

The mirror needs about 1.5 GB of container storage. The output goes to
`public/oci/`. Git ignores this directory.


## Limits

- Use Chrome or Edge with WebAssembly JSPI.
- The first run downloads the mirrored tar. A reload keeps it for the tab
  session; closing the tab drops it. A new image downloads once.
- The guest unpacks the image in the tab. Debian and Fedora need about
  1.5 to 2.5 GB of memory. `meta.json` sets the VM memory.
- Both packages are public on ghcr.io. A private image needs a token on a
  server, or a mirror built with credentials. A browser cannot keep a
  token, and GitHub Pages has no proxy.
- The two tars must stay below the GitHub Pages limit of 1 GB. Together
  they are about 750 MB.
