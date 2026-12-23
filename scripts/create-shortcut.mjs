/**
 * Creates a Windows Desktop shortcut "LumiFetch 拾光.lnk" pointing to the built standalone EXE
 * with the custom LumiFetch icon.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const candidates = [
  path.join(rootDir, 'release', 'win-unpacked', 'LumiFetch.exe'),
  path.join(rootDir, 'release', 'LumiFetch-1.0.0-Portable.exe'),
];

const targetExe = candidates.find((p) => fs.existsSync(p));
if (!targetExe) {
  console.error('[create-shortcut] Built LumiFetch.exe not found in release/. Run pack first.');
  process.exit(1);
}

const iconPath = path.join(rootDir, 'build', 'icon.ico');
const workDir = path.dirname(targetExe);

const psScript = `
$desktop = [Environment]::GetFolderPath('Desktop')
$lnkPath = Join-Path $desktop 'LumiFetch 拾光.lnk'
$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnkPath)
$shortcut.TargetPath = '${targetExe.replace(/'/g, "''")}'
$shortcut.WorkingDirectory = '${workDir.replace(/'/g, "''")}'
$shortcut.IconLocation = '${iconPath.replace(/'/g, "''")},0'
$shortcut.Description = 'LumiFetch 拾光 — 多平台视频素材下载与管理'
$shortcut.Save()
Write-Output $lnkPath
`;

const created = execFileSync('powershell', ['-NoProfile', '-Command', psScript], {
  encoding: 'utf8',
}).trim();

console.log('[create-shortcut] Created desktop shortcut:', created);
