# setup.ps1 — decompileAgent Tool Installation Script
# Run as Administrator for best results
# Usage: powershell -ExecutionPolicy Bypass -File setup.ps1

param(
    [switch]$SkipGhidra,
    [switch]$SkipPython,
    [switch]$SkipDotnet,
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$ToolsDir = "C:\Tools"
$WorkspaceRoot = "D:\Projects\decompileAgent"

function Write-Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Write-OK($msg)   { Write-Host "    [OK] $msg" -ForegroundColor Green }
function Write-Skip($msg) { Write-Host "    [--] $msg" -ForegroundColor Yellow }
function Write-Fail($msg) { Write-Host "    [!!] $msg" -ForegroundColor Red }

function Invoke-Download($url, $dest) {
    if ($DryRun) { Write-Skip "DRY RUN: Would download $url -> $dest"; return }
    Write-Host "    Downloading $url" -ForegroundColor Gray
    Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing
}

function Expand-Archive-To($zip, $dest) {
    if ($DryRun) { return }
    Expand-Archive -Path $zip -DestinationPath $dest -Force
    Remove-Item $zip
}

# Ensure tools directory exists
if (-not (Test-Path $ToolsDir)) { New-Item -ItemType Directory -Path $ToolsDir | Out-Null }

# ── 1. Winget tools ──────────────────────────────────────────────────────────
Write-Step "Installing via winget"

$wingetPackages = @(
    @{ Id = "Radare2.Radare2";        Name = "Radare2" },
    @{ Id = "Git.Git";                Name = "Git" },
    @{ Id = "Microsoft.DotNet.SDK.8"; Name = ".NET 8 SDK" },
    @{ Id = "OpenJDK.OpenJDK.21";     Name = "OpenJDK 21 (for Ghidra)" },
    @{ Id = "Python.Python.3.11";     Name = "Python 3.11" },
    @{ Id = "Rustlang.Rustup";        Name = "Rust (for repak)" },
    @{ Id = "OpenJS.NodeJS.LTS";      Name = "Node.js LTS" }
)

foreach ($pkg in $wingetPackages) {
    try {
        if (-not $DryRun) {
            winget install --id $pkg.Id --silent --accept-source-agreements --accept-package-agreements 2>$null
        }
        Write-OK $pkg.Name
    } catch {
        Write-Fail "$($pkg.Name) — $($_.Exception.Message)"
    }
}

# ── 2. Ghidra ─────────────────────────────────────────────────────────────────
if (-not $SkipGhidra) {
    Write-Step "Installing Ghidra"
    $ghidraDir = "$ToolsDir\ghidra"
    if (Test-Path $ghidraDir) {
        Write-Skip "Ghidra already installed at $ghidraDir"
    } else {
        # Get latest release from GitHub API
        $release = Invoke-RestMethod "https://api.github.com/repos/NationalSecurityAgency/ghidra/releases/latest"
        $asset = $release.assets | Where-Object { $_.name -match "ghidra.*PUBLIC.zip" } | Select-Object -First 1
        if ($asset) {
            $zip = "$env:TEMP\ghidra.zip"
            Invoke-Download $asset.browser_download_url $zip
            if (-not $DryRun) {
                Expand-Archive -Path $zip -DestinationPath $ToolsDir -Force
                # Rename versioned folder to just "ghidra"
                $extracted = Get-ChildItem $ToolsDir -Directory | Where-Object { $_.Name -match "ghidra_" } | Select-Object -First 1
                if ($extracted) { Rename-Item $extracted.FullName $ghidraDir }
                Remove-Item $zip -ErrorAction SilentlyContinue
            }
            Write-OK "Ghidra installed at $ghidraDir"
        } else {
            Write-Fail "Could not find Ghidra release asset"
        }
    }

    # Copy Ghidra scripts
    $ghidraScriptDest = "$ghidraDir\Ghidra\Features\Base\ghidra_scripts"
    if (Test-Path $ghidraScriptDest) {
        Write-Step "Copying Ghidra analysis scripts"
        $scriptsSource = "$WorkspaceRoot\tools\ghidra\scripts"
        if (-not $DryRun) {
            Copy-Item "$scriptsSource\*.java" $ghidraScriptDest -Force
        }
        Write-OK "Scripts copied to Ghidra scripts directory"
    }
}

# ── 3. ILSpy CLI ──────────────────────────────────────────────────────────────
if (-not $SkipDotnet) {
    Write-Step "Installing ILSpy CLI (ilspycmd)"
    try {
        if (-not $DryRun) { dotnet tool install ilspycmd -g 2>$null }
        Write-OK "ilspycmd installed"
    } catch {
        Write-Skip "ilspycmd may already be installed"
    }
}

# ── 4. Il2CppDumper ───────────────────────────────────────────────────────────
Write-Step "Installing Il2CppDumper"
$il2cppDir = "$ToolsDir\Il2CppDumper"
if (Test-Path $il2cppDir) {
    Write-Skip "Il2CppDumper already at $il2cppDir"
} else {
    $release = Invoke-RestMethod "https://api.github.com/repos/Perfare/Il2CppDumper/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "Il2CppDumper-net6.*zip" } | Select-Object -First 1
    if ($asset) {
        $zip = "$env:TEMP\il2cppdumper.zip"
        Invoke-Download $asset.browser_download_url $zip
        Expand-Archive-To $zip $il2cppDir
        Write-OK "Il2CppDumper at $il2cppDir"
    } else {
        Write-Fail "Could not find Il2CppDumper release"
    }
}

# ── 5. Il2CppInspector ────────────────────────────────────────────────────────
Write-Step "Installing Il2CppInspector"
$il2cppInspDir = "$ToolsDir\Il2CppInspector"
if (Test-Path $il2cppInspDir) {
    Write-Skip "Il2CppInspector already at $il2cppInspDir"
} else {
    $release = Invoke-RestMethod "https://api.github.com/repos/djkaty/Il2CppInspector/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "windows.*zip" -or $_.name -match "win.*x64.*zip" } | Select-Object -First 1
    if ($asset) {
        $zip = "$env:TEMP\il2cppinspector.zip"
        Invoke-Download $asset.browser_download_url $zip
        Expand-Archive-To $zip $il2cppInspDir
        Write-OK "Il2CppInspector at $il2cppInspDir"
    } else {
        Write-Fail "Could not find Il2CppInspector release"
    }
}

# ── 6. repak (UE4/5 .pak extraction) ─────────────────────────────────────────
Write-Step "Installing repak"
$repakDir = "$ToolsDir\repak"
if (Test-Path "$repakDir\repak.exe") {
    Write-Skip "repak already installed"
} else {
    $release = Invoke-RestMethod "https://api.github.com/repos/trumank/repak/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "x86_64-pc-windows.*zip" } | Select-Object -First 1
    if ($asset) {
        $zip = "$env:TEMP\repak.zip"
        Invoke-Download $asset.browser_download_url $zip
        if (-not $DryRun) {
            New-Item -ItemType Directory -Path $repakDir -Force | Out-Null
        }
        Expand-Archive-To $zip $repakDir
        Write-OK "repak at $repakDir"
    } else {
        Write-Fail "Could not find repak release — install manually or via: cargo install repak-cli"
    }
}

# ── 7. umodel (UE4 asset export) ─────────────────────────────────────────────
Write-Step "Installing umodel (UE Viewer)"
$umodelDir = "$ToolsDir\umodel"
if (Test-Path "$umodelDir\umodel.exe") {
    Write-Skip "umodel already installed"
} else {
    if (-not $DryRun) {
        New-Item -ItemType Directory -Path $umodelDir -Force | Out-Null
    }
    # umodel is distributed directly from its website
    Write-Fail "umodel requires manual download from https://www.gildor.org/en/projects/umodel"
    Write-Host "    Download the latest Windows build and extract to $umodelDir" -ForegroundColor Yellow
}

# ── 8. Godot RE Tools (gdre) ──────────────────────────────────────────────────
Write-Step "Installing Godot RE Tools (gdre)"
$gdreDir = "$ToolsDir\gdre"
if (Test-Path $gdreDir) {
    Write-Skip "gdre already installed"
} else {
    $release = Invoke-RestMethod "https://api.github.com/repos/GDRETools/gdsdecomp/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "windows.*zip" -or $_.name -match "win.*zip" } | Select-Object -First 1
    if ($asset) {
        $zip = "$env:TEMP\gdre.zip"
        Invoke-Download $asset.browser_download_url $zip
        Expand-Archive-To $zip $gdreDir
        Write-OK "gdre at $gdreDir"
    } else {
        Write-Fail "Could not find gdre release"
    }
}

# ── 9. UABEA CLI ──────────────────────────────────────────────────────────────
Write-Step "Installing UABEA (Unity Asset Bundle Extractor Avalonia)"
$uabeaDir = "$ToolsDir\UABEA"
if (Test-Path $uabeaDir) {
    Write-Skip "UABEA already installed"
} else {
    $release = Invoke-RestMethod "https://api.github.com/repos/nesrak1/UABEA/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "win-x64.*zip" } | Select-Object -First 1
    if ($asset) {
        $zip = "$env:TEMP\uabea.zip"
        Invoke-Download $asset.browser_download_url $zip
        Expand-Archive-To $zip $uabeaDir
        Write-OK "UABEA at $uabeaDir"
    } else {
        Write-Fail "Could not find UABEA release"
    }
}

# ── 10. AssetRipper ───────────────────────────────────────────────────────────
Write-Step "Installing AssetRipper"
$arDir = "$ToolsDir\AssetRipper"
if (Test-Path $arDir) {
    Write-Skip "AssetRipper already installed"
} else {
    $release = Invoke-RestMethod "https://api.github.com/repos/AssetRipper/AssetRipper/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "win.*x64.*zip" } | Select-Object -First 1
    if ($asset) {
        $zip = "$env:TEMP\assetripper.zip"
        Invoke-Download $asset.browser_download_url $zip
        Expand-Archive-To $zip $arDir
        Write-OK "AssetRipper at $arDir"
    } else {
        Write-Fail "Could not find AssetRipper release"
    }
}

# ── 11. QuickBMS ──────────────────────────────────────────────────────────────
Write-Step "Installing QuickBMS"
$qbmsDir = "$ToolsDir\quickbms"
if (Test-Path "$qbmsDir\quickbms.exe") {
    Write-Skip "QuickBMS already installed"
} else {
    if (-not $DryRun) { New-Item -ItemType Directory -Path $qbmsDir -Force | Out-Null }
    # QuickBMS is not on GitHub, must be downloaded from its website
    Write-Fail "QuickBMS requires manual download from https://aluigi.altervista.org/quickbms.htm"
    Write-Host "    Download quickbms_4gb_files.zip and extract quickbms.exe to $qbmsDir" -ForegroundColor Yellow
}

# ── 12. RetDec ────────────────────────────────────────────────────────────────
Write-Step "Installing RetDec"
$retdecDir = "$ToolsDir\retdec"
if (Test-Path $retdecDir) {
    Write-Skip "RetDec already installed"
} else {
    $release = Invoke-RestMethod "https://api.github.com/repos/avast/retdec/releases/latest"
    $asset = $release.assets | Where-Object { $_.name -match "windows.*zip" } | Select-Object -First 1
    if ($asset) {
        $zip = "$env:TEMP\retdec.zip"
        Invoke-Download $asset.browser_download_url $zip
        Expand-Archive-To $zip $retdecDir
        Write-OK "RetDec at $retdecDir"
    } else {
        Write-Fail "RetDec Windows build may not be available — check releases manually"
    }
}

# ── 13. Python packages ───────────────────────────────────────────────────────
if (-not $SkipPython) {
    Write-Step "Installing Python packages"
    $pipPackages = @(
        "pefile",        # PE header analysis
        "lief",          # Binary instrumentation / patching
        "capstone",      # Disassembly
        "r2pipe",        # Radare2 Python bindings
        "unitypy",       # Unity asset bundle parsing
        "construct",     # Declarative binary format parser
        "yara-python",   # YARA rule scanning
        "requests",      # HTTP for wiki scraping
        "rich"           # Pretty CLI output
    )
    if (-not $DryRun) {
        & python -m pip install --upgrade pip
        & python -m pip install @pipPackages
    }
    Write-OK "Python packages installed"
}

# ── 14. Node.js dependencies for MCP servers ─────────────────────────────────
Write-Step "Installing MCP server dependencies"
$mcpServers = @(
    "$WorkspaceRoot\mcp-servers\game-tools-mcp",
    "$WorkspaceRoot\mcp-servers\knowledge-mcp"
)
foreach ($serverDir in $mcpServers) {
    if (Test-Path "$serverDir\package.json") {
        if (-not $DryRun) {
            Push-Location $serverDir
            npm install
            npm run build
            Pop-Location
        }
        Write-OK "Built $(Split-Path $serverDir -Leaf)"
    }
}

# Install standard MCP servers
if (-not $DryRun) {
    npm install -g @modelcontextprotocol/server-filesystem
    npm install -g @modelcontextprotocol/server-memory
    npm install -g @modelcontextprotocol/server-sqlite
    npm install -g mcp-server-git
}
Write-OK "Standard MCP servers installed globally"

# ── 15. Initialize git repo ───────────────────────────────────────────────────
Write-Step "Initializing git repository"
Push-Location $WorkspaceRoot
if (-not (Test-Path ".git")) {
    if (-not $DryRun) {
        git init
        git add CLAUDE.md
        git commit -m "Initial workspace scaffold"
    }
    Write-OK "Git repository initialized"
} else {
    Write-Skip "Git already initialized"
}
Pop-Location

# ── Summary ───────────────────────────────────────────────────────────────────
Write-Host "`n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━" -ForegroundColor Cyan
Write-Host "Setup complete. Manual downloads required:" -ForegroundColor White
Write-Host "  - umodel:   https://www.gildor.org/en/projects/umodel" -ForegroundColor Yellow
Write-Host "  - QuickBMS: https://aluigi.altervista.org/quickbms.htm" -ForegroundColor Yellow
Write-Host "`nNext steps:" -ForegroundColor White
Write-Host "  1. Restart terminal to pick up PATH changes" -ForegroundColor Gray
Write-Host "  2. Verify Ghidra: $ToolsDir\ghidra\ghidraRun.bat" -ForegroundColor Gray
Write-Host "  3. Create a game workspace: scripts\new-game-workspace.ps1 -Slug [game-name]" -ForegroundColor Gray
Write-Host "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`n" -ForegroundColor Cyan
