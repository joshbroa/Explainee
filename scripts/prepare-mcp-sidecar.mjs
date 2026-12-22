import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const repoRoot = resolve(__dirname, '..');
const srcTauriDir = join(repoRoot, 'src-tauri');
const manifestPath = join(srcTauriDir, 'Cargo.toml');

const isDebug = process.argv.includes('--debug');
const profile = isDebug ? 'debug' : 'release';
const isWindows = process.platform === 'win32';
const ext = isWindows ? '.exe' : '';

function detectTargetTriple() {
  const output = execFileSync('rustc', ['-vV'], { encoding: 'utf8' });
  const match = output.match(/^host:\s+(.+)$/m);
  if (!match) {
    throw new Error('Could not determine Rust host target triple from `rustc -vV`.');
  }
  return match[1].trim();
}

const targetTriple = detectTargetTriple();
const cargoArgs = ['build', '--manifest-path', manifestPath, '--bin', 'explainee-mcp'];
if (!isDebug) {
  cargoArgs.push('--release');
}

console.log(`[prepare-mcp-sidecar] Building explainee-mcp (${profile}) for ${targetTriple}...`);
execFileSync('cargo', cargoArgs, { stdio: 'inherit', cwd: repoRoot });

const builtBinary = join(srcTauriDir, 'target', profile, `explainee-mcp${ext}`);
if (!existsSync(builtBinary)) {
  throw new Error(`Expected built binary at ${builtBinary} but it was not found.`);
}

const binariesDir = join(srcTauriDir, 'binaries');
mkdirSync(binariesDir, { recursive: true });

const sidecarPath = join(binariesDir, `explainee-mcp-${targetTriple}${ext}`);
copyFileSync(builtBinary, sidecarPath);
console.log(`[prepare-mcp-sidecar] Staged sidecar -> ${sidecarPath}`);
