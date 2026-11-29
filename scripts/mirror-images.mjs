#!/usr/bin/env node
// Mirrors the dotfiles images into public/oci/<key>/ for the page.
//
//   node scripts/mirror-images.mjs [--only debian] [--only fedora]
//
// For each image it pulls linux/arm64 with podman or docker, creates a
// container (it is never started), exports the container's root filesystem,
// and writes it as public/oci/<key>/rootfs.tar.gz plus meta.json. Nothing
// is committed: public/oci is a build artifact, produced here or in CI.
//
// The export is a flattened root filesystem (whiteouts applied by the
// engine), so the page unpacks one tar and chroots into it: no OCI layer
// order, no overlay, no registry, no CORS.
import { execFileSync, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import zlib from "node:zlib";

import { IMAGES } from "../src/images.js";

const OUT = path.resolve("public/oci");
const only = [];
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--only") only.push(process.argv[++i]);
  else throw new Error(`unknown argument ${process.argv[i]}`);
}

function have(cmd) {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function engine() {
  if (process.env.KW_ENGINE) return process.env.KW_ENGINE;
  // A working daemon first (CI runners have docker); podman needs no
  // service and is the local path when docker is absent.
  if (have("docker")) {
    try {
      execFileSync("docker", ["info"], { stdio: "ignore" });
      return "docker";
    } catch {}
  }
  if (have("podman")) return "podman";
  throw new Error("need podman or docker (or set KW_ENGINE)");
}

const ENG = engine();
const run = (args, opts = {}) => execFileSync(ENG, args, { stdio: ["ignore", "pipe", "inherit"], ...opts });

function digestOf(ref) {
  if (ENG === "podman") {
    return run(["image", "inspect", "--format", "{{.Digest}}", ref]).toString().trim();
  }
  const repoDigest = run(["image", "inspect", "--format", "{{index .RepoDigests 0}}", ref])
    .toString()
    .trim();
  const at = repoDigest.indexOf("@");
  return at >= 0 ? repoDigest.slice(at + 1) : "";
}

const MiB = (n) => `${(n / 1048576).toFixed(1)} MiB`;

async function exportImage(image) {
  const dir = path.join(OUT, image.key);
  await mkdir(dir, { recursive: true });
  const file = path.join(dir, "rootfs.tar.gz");
  const name = `kw-mirror-${image.key}`;

  console.log(`[oci] ${image.key}: pulling ${image.ref} (linux/arm64) with ${ENG}`);
  run(["pull", "--quiet", "--platform", "linux/arm64", image.ref]);
  const digest = digestOf(image.ref);

  const quiet = { stdio: ["ignore", "ignore", "ignore"] };
  try {
    run(["rm", "-f", name], quiet);
  } catch {}
  // --platform again: the store may hold another architecture under the tag.
  run(["create", "--name", name, "--platform", "linux/arm64", image.ref]);
  console.log(`[oci] ${image.key}: exporting the root file system`);

  let rootfsBytes = 0;
  let gzBytes = 0;
  const gzHash = createHash("sha256");
  const count = new Transform({
    transform(chunk, _enc, done) {
      rootfsBytes += chunk.length;
      done(null, chunk);
    },
  });
  const hashOut = new Transform({
    transform(chunk, _enc, done) {
      gzBytes += chunk.length;
      gzHash.update(chunk);
      done(null, chunk);
    },
  });

  try {
    const child = spawn(ENG, ["export", name], { stdio: ["ignore", "pipe", "inherit"] });
    // Listen before the pipeline: a command that fails at once could
    // otherwise close before the listener is added, and the await would
    // never settle.
    const exited = new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", resolve);
    });
    await pipeline(
      child.stdout,
      count,
      zlib.createGzip({ level: 6 }),
      hashOut,
      createWriteStream(file),
    );
    const code = await exited;
    if (code !== 0) throw new Error(`${ENG} export exited ${code}`);
    if (!rootfsBytes) throw new Error(`${ENG} export wrote nothing`);
  } finally {
    try {
      run(["rm", "-f", name], quiet);
    } catch {}
  }

  // The guest unpacks the tar into a tmpfs, so the VM memory has to hold the
  // whole root filesystem plus the kernel, the base image and the shell.
  // 1664 MiB is the largest Debian request that allocated in the browsers
  // tested; more makes the allocation fail.
  const rootMB = Math.ceil(rootfsBytes / 1048576);
  const memoryMiB = Math.min(3840, Math.max(1536, Math.ceil((rootMB + 448) / 128) * 128));
  const tmpfsMB = memoryMiB - 256;
  if (rootMB + 64 > tmpfsMB) {
    throw new Error(`${image.key}: ${rootMB} MiB does not fit a ${tmpfsMB} MiB tmpfs`);
  }

  const meta = {
    key: image.key,
    name: image.name,
    note: image.note,
    image: image.ref,
    digest,
    file: path.basename(file),
    rootfsBytes,
    gzBytes,
    sha256: gzHash.digest("hex"),
    memoryMiB,
    tmpfsMB,
    built: new Date().toISOString(),
  };
  await writeFile(path.join(dir, "meta.json"), `${JSON.stringify(meta, null, 2)}\n`);
  console.log(
    `[oci] ${image.key}: rootfs ${MiB(rootfsBytes)}, gz ${MiB(gzBytes)}, ` +
      `memory ${memoryMiB} MiB, tmpfs ${tmpfsMB} MiB`,
  );
}

const selected = IMAGES.filter((i) => !only.length || only.includes(i.key));
if (!selected.length) throw new Error(`no such image: ${only.join(", ")}`);
for (const image of selected) await exportImage(image);
