$ErrorActionPreference = 'Stop'
$local = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'AIStudioHub'
$data = Join-Path $local 'openmausbot-data'
if ($env:OMB_DATA_DIR) { $data = $env:OMB_DATA_DIR }
if (!(Test-Path -LiteralPath (Join-Path $data 'messages.db'))) {
    throw "The Hub's live chat database was not found at $data. Check which folder this PC uses."
}

$node = Join-Path $local 'app\bin\node.exe'
if (!(Test-Path -LiteralPath $node)) {
    $bundled = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
    if (Test-Path -LiteralPath $bundled) { $node = $bundled }
    else { $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source }
}
if (!$node) { throw 'Node.js 24 is required to take a SQLite snapshot.' }

$publisher = Join-Path $PSScriptRoot 'hub-snapshot.mjs'
$destination = Join-Path (Split-Path -Parent $PSScriptRoot) 'migration-snapshots'
& $node --input-type=module -e @'
import { pathToFileURL } from 'node:url';
const [publisher, data, destination] = process.argv.slice(1);
const { publishHubSnapshot } = await import(pathToFileURL(publisher));
console.log(await publishHubSnapshot(data, destination));
'@ $publisher $data $destination
if ($LASTEXITCODE) { throw 'Snapshot failed. The running Hub was left intact.' }
