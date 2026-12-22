// Runs the Foundry binary for this platform. The official npm wrapper does not install on Windows.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const arch = process.arch === "arm64" ? "arm64" : "amd64";
const pkg = `@foundry-rs/forge-${process.platform}-${arch}`;
const root = dirname(createRequire(import.meta.url).resolve(`${pkg}/package.json`));
const exe = join(root, "bin", process.platform === "win32" ? "forge.exe" : "forge");
process.exit(spawnSync(exe, process.argv.slice(2), { stdio: "inherit" }).status ?? 1);
