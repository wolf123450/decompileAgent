# new-game-workspace.ps1 — Scaffold a new game analysis workspace
# Usage: powershell -File new-game-workspace.ps1 -Slug bdo -Name "Black Desert Online"

param(
    [Parameter(Mandatory=$true)]
    [string]$Slug,
    [string]$Name = $Slug,
    [string]$Engine = "unknown"
)

$WorkspaceRoot = "D:\Projects\decompileAgent"
$GameDir = "$WorkspaceRoot\workspaces\$Slug"
$KnowledgeDir = "$WorkspaceRoot\knowledge\games\$Slug"

Write-Host "Creating workspace for: $Name ($Slug)" -ForegroundColor Cyan

# Create workspace directories
$dirs = @(
    "$GameDir\input\binaries",
    "$GameDir\input\assets",
    "$GameDir\input\scripts",
    "$GameDir\ghidra-project",
    "$GameDir\decompiled\managed",
    "$GameDir\decompiled\native",
    "$GameDir\extracted-assets",
    "$GameDir\mod-output",
    "$KnowledgeDir\mods",
    "$KnowledgeDir\bms_scripts"
)

foreach ($dir in $dirs) {
    New-Item -ItemType Directory -Path $dir -Force | Out-Null
}

# Create overview.md
$overviewPath = "$KnowledgeDir\overview.md"
if (-not (Test-Path $overviewPath)) {
    @"
# $Name

**Engine**: $Engine
**Engine Version**: unknown
**Scripting Backend**: unknown
**Platform**: unknown
**Anti-Tamper**: unknown
**Game Version Analyzed**: unknown

## Sessions
<!-- Sessions will be added here by knowledge-curator -->

## Key Findings
<!-- Major discoveries go here -->

## Open Questions
<!-- Unresolved questions for next session -->

## Tool Notes
- Ghidra project: ``workspaces/$Slug/ghidra-project/``
- Managed decompile: ``workspaces/$Slug/decompiled/managed/``
- Native decompile: ``workspaces/$Slug/decompiled/native/``
- Extracted assets: ``workspaces/$Slug/extracted-assets/``
"@ | Out-File -FilePath $overviewPath -Encoding UTF8
    Write-Host "  Created overview.md" -ForegroundColor Green
}

# Create empty symbols.json
$symbolsPath = "$KnowledgeDir\symbols.json"
if (-not (Test-Path $symbolsPath)) {
    @"
{
  "version": "1.0",
  "game": "$Slug",
  "last_updated": "$(Get-Date -Format 'yyyy-MM-dd')",
  "symbols": []
}
"@ | Out-File -FilePath $symbolsPath -Encoding UTF8
    Write-Host "  Created symbols.json" -ForegroundColor Green
}

# Create empty vtables.json
$vtablesPath = "$KnowledgeDir\vtables.json"
if (-not (Test-Path $vtablesPath)) {
    @"
{
  "game": "$Slug",
  "vtables": []
}
"@ | Out-File -FilePath $vtablesPath -Encoding UTF8
    Write-Host "  Created vtables.json" -ForegroundColor Green
}

# Create file-formats.md
$formatsPath = "$KnowledgeDir\file-formats.md"
if (-not (Test-Path $formatsPath)) {
    @"
# $Name — File Formats

<!-- Document each archive/asset format encountered.
     See knowledge/_schema.md for the format template. -->
"@ | Out-File -FilePath $formatsPath -Encoding UTF8
    Write-Host "  Created file-formats.md" -ForegroundColor Green
}

# Create classes.md
$classesPath = "$KnowledgeDir\classes.md"
if (-not (Test-Path $classesPath)) {
    @"
# $Name — Class Reference

<!-- Document key classes, their fields, methods, and hook points.
     See knowledge/_schema.md for the format template. -->
"@ | Out-File -FilePath $classesPath -Encoding UTF8
    Write-Host "  Created classes.md" -ForegroundColor Green
}

# Create session-log.md
$logPath = "$KnowledgeDir\session-log.md"
if (-not (Test-Path $logPath)) {
    @"
# $Name — Session Log

<!-- Append-only. Never edit prior entries. -->
"@ | Out-File -FilePath $logPath -Encoding UTF8
    Write-Host "  Created session-log.md" -ForegroundColor Green
}

Write-Host "`nWorkspace ready." -ForegroundColor Cyan
Write-Host "  Drop game files into: $GameDir\input\" -ForegroundColor White
Write-Host "  Then run: /analyze-binary workspaces/$Slug/input/binaries/[exe]" -ForegroundColor White
Write-Host ""
