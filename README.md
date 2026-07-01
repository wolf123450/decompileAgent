# decompileAgent

AI agent workspace for game decompilation, reverse engineering, and mod creation.
Supports Unity, Unreal Engine, Godot, and closed-source/in-house engines (e.g. Pearl Abyss BlackSpace).

---

## What This Does

This workspace enables Claude Code agents to:

- **Decompile** game binaries to full C pseudocode (Ghidra) and C# source (ILSpy/Il2CppDumper)
- **Extract** game assets from any archive format — known engine containers or fully custom formats
- **Reverse engineer** custom/closed-source engines through binary analysis, RTTI recovery, and vtable reconstruction
- **Scaffold mods** in all major formats: BepInEx, MelonLoader, UE4SS, DLL injection, binary patching, PCK patching, and asset replacement
- **Accumulate knowledge** persistently across sessions — symbols, class hierarchies, file formats, and mod patterns are saved to a SQLite database and never re-derived

---

## First Time Setup

### Prerequisites

- Windows 10/11 x64
- PowerShell 5.1+ (built into Windows)
- Internet connection (tools are downloaded from GitHub releases)

### 1. Run the setup script

Open PowerShell **as Administrator** and run:

```powershell
cd D:\Projects\decompileAgent
powershell -ExecutionPolicy Bypass -File scripts/setup.ps1
```

This installs (via winget, GitHub releases, dotnet tool, pip, and npm):

| Tool | Purpose |
|---|---|
| Ghidra | Primary native binary decompiler and analysis suite |
| ILSpy CLI (`ilspycmd`) | .NET/C# decompilation for Unity Mono and Godot C# |
| Il2CppDumper | Unity IL2CPP metadata extraction |
| Il2CppInspector | Alternative IL2CPP analysis with better struct output |
| repak | Unreal Engine .pak extraction (headless) |
| gdre (Godot RE Tools) | Godot .pck extraction + GDScript recovery |
| UABEA CLI | Unity AssetBundle extraction |
| AssetRipper | Full Unity project reconstruction |
| Radare2 | Fast binary analysis and quick disassembly |
| RetDec | Alternative C decompiler for smaller binaries |
| Python packages | pefile, lief, capstone, r2pipe, unitypy, construct, yara-python |
| Node.js / npm | Required for MCP servers |
| OpenJDK 21 | Required for Ghidra |

> **Note:** Two tools require manual download (automated download is blocked by their sites):
> - **umodel**: [gildor.org/en/projects/umodel](https://www.gildor.org/en/projects/umodel) → extract to `C:\Tools\umodel\`
> - **QuickBMS**: [aluigi.altervista.org/quickbms.htm](https://aluigi.altervista.org/quickbms.htm) → extract `quickbms.exe` to `C:\Tools\quickbms\`

### 2. Build the MCP servers

```powershell
cd D:\Projects\decompileAgent\mcp-servers\game-tools-mcp
npm install
npm run build

cd D:\Projects\decompileAgent\mcp-servers\knowledge-mcp
npm install
npm run build
```

### 3. Copy Ghidra scripts

The setup script attempts this automatically, but if needed:

```powershell
$ghidraScripts = "C:\Tools\ghidra\Ghidra\Features\Base\ghidra_scripts"
Copy-Item "D:\Projects\decompileAgent\tools\ghidra\scripts\*.java" $ghidraScripts -Force
```

### 4. Restart Claude Code

Restart Claude Code after setup so it picks up the MCP server configuration in `.claude/settings.json`.

---

## Analyzing a Game

### Step 1 — Create a game workspace

```powershell
powershell -File scripts/new-game-workspace.ps1 -Slug bdo -Name "Black Desert Online"
```

This creates `workspaces/bdo/` with the full directory structure and empty knowledge files.

### Step 2 — Drop game files in

```
workspaces/bdo/input/binaries/   ← game executables, DLLs
workspaces/bdo/input/assets/     ← .pak, .bundle, .pck, .pac files
```

### Step 3 — Run analysis via slash commands

```
/analyze-binary workspaces/bdo/input/binaries/BlackDesert64.exe
```

This performs PE triage, engine detection, and full Ghidra analysis. For large binaries (50MB+), the first Ghidra run takes 20–40 minutes. Subsequent runs are fast (reopen existing project).

```
/decompile-managed bdo
```

Detects Unity Mono vs IL2CPP automatically and produces full C# output.

```
/extract-assets bdo
```

Routes by detected engine, handles custom formats via QuickBMS.

```
/scaffold-mod bdo "increase carry weight cap" --format=bepinex
```

Reads the knowledge base for hook points and generates a working mod skeleton.

---

## Supported Engines

| Engine | Analysis Path | Asset Extraction | Mod Formats |
|---|---|---|---|
| Unity (Mono) | ILSpy → full C# | UnityPy / AssetRipper | BepInEx, binary-patch, asset-replacement |
| Unity (IL2CPP) | Il2CppDumper + Ghidra | UnityPy / AssetRipper | MelonLoader, binary-patch, asset-replacement |
| Unreal Engine 4/5 | Ghidra + RTTI | repak + umodel | UE4SS, dll-injection, binary-patch |
| Godot | gdre → GDScript | gdre | pck-patch, asset-replacement |
| Custom / Closed-source | Ghidra (full) | QuickBMS / custom parsers | dll-injection, binary-patch |

---

## MCP Servers

Six MCP servers are pre-configured in `.claude/settings.json`:

| Server | What it does |
|---|---|
| `filesystem` | File R/W scoped to `workspaces/` and `knowledge/` |
| `memory` | Cross-session entity/relation graph for game knowledge |
| `sqlite` | SQL queries over `knowledge/knowledge.db` |
| `git` | Version history of analysis output |
| `game-tools` | Invokes all external tools (Ghidra, ILSpy, repak, gdre, etc.) |
| `knowledge` | Semantic symbol/class DB with conflict resolution |

Agents should **always** use the `game-tools` MCP for tool invocations rather than raw Bash commands. This enforces path validation, structured output, and audit logging.

---

## Slash Commands

| Command | Description |
|---|---|
| `/analyze-binary [path or slug]` | Full binary triage → engine detection → Ghidra analysis → symbol enrichment |
| `/decompile-managed [slug]` | .NET decompilation (auto-detects Mono vs IL2CPP) |
| `/extract-assets [slug]` | Asset extraction with engine routing and format documentation |
| `/scaffold-mod [slug] "[description]" --format=[format]` | Generate mod skeleton in one or all formats |

---

## Agent Personas

Load from `agents/` to focus the agent on a specific role:

| Persona | Best for |
|---|---|
| `binary-analyst` | Unknown binary, native C++, custom/closed-source engines |
| `managed-decompiler` | Unity Mono/IL2CPP, Godot C#, any .NET assembly |
| `asset-extractor` | Archive formats, custom file format reverse engineering |
| `mod-scaffolder` | Creating mod projects, hook infrastructure |
| `knowledge-curator` | Post-session knowledge synthesis and cleanup |

---

## Directory Structure

```
decompileAgent/
├── CLAUDE.md                     ← Agent orientation (loaded every session)
├── README.md                     ← This file
├── .claude/
│   ├── settings.json             ← MCP servers + permissions
│   └── commands/                 ← Slash command definitions
│       ├── analyze-binary.md
│       ├── decompile-managed.md
│       ├── extract-assets.md
│       └── scaffold-mod.md
├── agents/                       ← Agent persona prompts
│   ├── binary-analyst.md
│   ├── managed-decompiler.md
│   ├── asset-extractor.md
│   ├── mod-scaffolder.md
│   └── knowledge-curator.md
├── tools/
│   ├── ghidra/scripts/           ← Ghidra headless Java scripts
│   │   ├── ExportFunctions.java
│   │   ├── ExportStrings.java
│   │   ├── FindVTables.java
│   │   ├── ExportDecompiledC.java
│   │   ├── ImportIl2CppSymbols.java
│   │   └── AnalyzeUnrealClasses.java
│   └── python/
│       ├── pefile_analyzer.py    ← PE header triage
│       └── unity_bundle_parser.py← Unity asset extraction
├── mcp-servers/
│   ├── game-tools-mcp/           ← Wraps all external analysis tools
│   └── knowledge-mcp/            ← Persistent symbol/class knowledge base
├── knowledge/
│   ├── _schema.md                ← Knowledge file format specification
│   ├── unity-common/             ← Patterns shared across all Unity games
│   ├── unreal-common/            ← Patterns shared across all UE games
│   ├── godot-common/             ← Patterns shared across all Godot games
│   └── games/[slug]/             ← Per-game knowledge (created per game)
│       ├── overview.md
│       ├── classes.md
│       ├── file-formats.md
│       ├── symbols.json
│       ├── vtables.json
│       └── session-log.md
├── workspaces/[slug]/            ← Per-game analysis workspace (created per game)
│   ├── input/                    ← Drop game files here
│   ├── ghidra-project/           ← Ghidra project files
│   ├── decompiled/managed/       ← C# output (ILSpy / IL2CPP hybrid)
│   ├── decompiled/native/        ← C pseudocode (Ghidra)
│   ├── extracted-assets/         ← Extracted game assets
│   └── mod-output/               ← Finished mod projects
└── scripts/
    ├── setup.ps1                 ← First-time tool installation
    └── new-game-workspace.ps1    ← Scaffold a new game workspace
```

---

## Knowledge Base

All analysis findings are persisted to `knowledge/knowledge.db` (SQLite) and markdown files. Key properties:

- **Cross-session** — symbols named in one session are available in all future sessions
- **Conflict resolution** — if the same address gets two different names, higher-confidence source wins, conflict is documented
- **Confidence levels** — every symbol is tagged `high` / `medium` / `low` with a source (`il2cpp_stub`, `string_xref`, `rtti`, `call_pattern`, etc.)
- **Cross-game patterns** — when a pattern appears in 2+ games on the same engine, it gets promoted to `knowledge/[engine]-common/`

See `knowledge/_schema.md` for the full schema specification.

---

## Troubleshooting

**Ghidra fails to start**
- Confirm Java 21+ is installed: `java -version`
- Confirm `C:\Tools\ghidra\support\analyzeHeadless.bat` exists
- Check `workspaces/[slug]/ghidra-project/ghidra_script.log` for errors

**ILSpy not found**
- Run: `dotnet tool install ilspycmd -g`
- Confirm it's on PATH: `ilspycmd --version`

**MCP server not connecting**
- Rebuild: `cd mcp-servers/game-tools-mcp && npm run build`
- Restart Claude Code to reload `.claude/settings.json`
- Check that Node.js is installed: `node --version`

**Il2CppDumper fails**
- Unity IL2CPP games require both `GameAssembly.dll` AND `global-metadata.dat`
- `global-metadata.dat` is typically in `[GameName]_Data/il2cpp_data/Metadata/`
- Some games encrypt metadata — Il2CppDumper will report this; check community resources for the decryption key

**repak fails with encryption error**
- UE4/5 games may use AES-encrypted .pak files
- Check `knowledge/games/[slug]/overview.md` for a known key
- Search community resources (Nexus Mods, game-specific discord) for the AES key
- The key is often embedded in the game executable — search for 64-char hex strings near AES S-box patterns

**Custom engine formats not extracting**
- Check `knowledge/games/[slug]/file-formats.md` for prior analysis
- Check `knowledge/games/[slug]/bms_scripts/` for existing QuickBMS scripts
- Check XeNTaX wiki archives on the Internet Archive for community scripts
- Open an issue and manually analyze the header structure

---

## Adding a New Game

```powershell
# 1. Create workspace
powershell -File scripts/new-game-workspace.ps1 -Slug mygame -Name "My Game"

# 2. Copy game files
# Place executable in:  workspaces/mygame/input/binaries/
# Place archives in:    workspaces/mygame/input/assets/

# 3. Start analysis in Claude Code
# /analyze-binary workspaces/mygame/input/binaries/MyGame.exe
```

---

## Legal Notice

This workspace is intended for:
- Personal modding and game preservation
- Offline/single-player content only
- Research and educational reverse engineering

Do not use these tools to bypass online anti-cheat systems, access online game servers in unauthorized ways, or distribute copyrighted game content. Always comply with the game's Terms of Service and your local laws regarding reverse engineering.
