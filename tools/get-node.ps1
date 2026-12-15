# Downloads the latest Node.js 22 LTS (portable zip) into .\runtime\node. Project-local; nothing is installed system-wide.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$rt = Join-Path $root 'runtime'
New-Item -ItemType Directory -Force -Path $rt | Out-Null
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$index = Invoke-RestMethod 'https://nodejs.org/dist/index.json'
$v = ($index | Where-Object { $_.version -like 'v22.*' -and $_.lts })[0].version
$zip = Join-Path $rt "node-$v-win-x64.zip"
Write-Output "Downloading Node $v"
Invoke-WebRequest "https://nodejs.org/dist/$v/node-$v-win-x64.zip" -OutFile $zip
Expand-Archive $zip -DestinationPath $rt -Force
if (Test-Path (Join-Path $rt 'node')) { Remove-Item (Join-Path $rt 'node') -Recurse -Force }
Rename-Item (Join-Path $rt "node-$v-win-x64") 'node'
Remove-Item $zip
Write-Output "Node ready: $(Join-Path $rt 'node\node.exe')"
