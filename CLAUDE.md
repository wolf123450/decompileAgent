# decompileAgent — AI Game Modding & Decompilation Workspace

## Purpose

This workspace enables AI agents to perform full binary decompilation, asset extraction,
source reconstruction, and mod creation for games across multiple engines. Knowledge
accumulates persistently across sessions — always check before re-deriving.

## Critical Rules

1. **Never write outside `workspaces/` or `knowledge/`** unless explicitly instructed.
   `tools/` and `.claude/` are read-only for agents.
2. **Always check the knowledge base first.** Query `knowledge/games/[slug]/` before
   starting any analysis. Do not re-derive what is already known.
3. **Record everything, even failures.** A failed extraction with notes is more
   valuable than silence.
4. **Tag every symbol with confidence and source.** No symbol enters `symbols.json`
   without `confidence` (high/medium/low) and `source` fields.
5. **Workspace isolation.** All inputs go in `workspaces/[slug]/input/`, all outputs
   in their respective subdirectories. Never mix games.
6. **Full decompilation is the goal.** Do not stop at stubs or partial output.
   Pursue C pseudocode, C# source, or GDScript recovery as completely as possible.

---

## Engine Detection Cheatsheet

| Evidence | Engine | Backend |
|---|---|---|
| `Assembly-CSharp.dll` | Unity | Mono |
| `GameAssembly.dll` + `global-metadata.dat` | Unity | IL2CPP |
| `UnrealEngine` strings, `.uasset`, UE4 imports | Unreal Engine | C++ |
| `.pck` archive, `godot` PE strings | Godot | GDScript/C# |
| None of the above | Custom/unknown | Binary analysis |
| Black Desert Online, `BlackSpace` strings, `.pac` archives | Pearl Abyss BlackSpace | Binary analysis |

---

## Directory Structure

```
workspaces/[slug]/
  input/binaries/       ← game executables, DLLs, SOs
  input/assets/         ← game asset files (.pak, .bundle, .pck, .pac)
  input/scripts/        ← any plaintext scripts found
  ghidra-project/       ← Ghidra project files (do not edit manually)
  decompiled/managed/   ← ILSpy/Il2CppDumper C# output
  decompiled/native/    ← Ghidra C pseudocode output
  extracted-assets/     ← extracted textures, meshes, audio, scripts
  mod-output/           ← finished mod artifacts (all formats)

knowledge/games/[slug]/
  overview.md           ← engine, version, summary, anti-tamper notes
  classes.md            ← type hierarchy and key classes
  file-formats.md       ← custom file format documentation
  symbols.json          ← recovered function/data symbols (see schema)
  vtables.json          ← C++ vtable layouts
  mods/[mod-name]/      ← mod-specific knowledge and patches

knowledge/[engine]-common/
  ← patterns and types shared across all games on this engine
```

---

## Standard Analysis Workflow

### Step 1: Engine Triage
```
/analyze-binary workspaces/[slug]/input/binaries/[executable]
```
Identifies engine, architecture, anti-tamper, populates initial knowledge entry.
**Always run this first.** Uses pefile + YARA + string analysis. Fast (seconds).

### Step 2: Managed Decompilation (Unity Mono / Unity IL2CPP / Godot C#)
```
/decompile-managed [slug]
```
- Mono path: runs `ilspycmd` → full C# project output
- IL2CPP path: Il2CppInspector → stubs + Ghidra symbol import → full C pseudocode
- Godot C#: runs `ilspycmd` on the Mono assembly inside the .pck

### Step 3: Native Binary Analysis (all engines, always for custom engines)
```
/analyze-binary [slug] --deep
```
Runs full Ghidra headless suite: function analysis, string XRefs, vtable detection,
RTTI recovery, decompiler output for all identified functions.
Large binaries (50MB+) take 20–40 minutes on first run. Subsequent runs are fast.

### Step 4: Asset Extraction
```
/extract-assets [slug]
```
Routes by engine: Unity→UnityPy/AssetRipper, UE4/5→repak+umodel, Godot→gdre,
Custom→QuickBMS with format detection.

### Step 5: Mod Scaffolding
```
/scaffold-mod [slug] "[description of what the mod does]" --format=[format]
```
Supported `--format` values: `bepinex`, `melonloader`, `ue4ss`, `dll-injection`,
`binary-patch`, `pck-patch`, `bms-patch`, `asset-replacement`, `all`

---

## Tool Locations (configured by setup.ps1)

| Tool | Path |
|---|---|
| Ghidra | `C:\Tools\ghidra\` |
| ILSpy CLI (`ilspycmd`) | Global dotnet tool (on PATH) |
| Il2CppDumper | `C:\Tools\Il2CppDumper\` |
| Il2CppInspector | `C:\Tools\Il2CppInspector\` |
| repak | `C:\Tools\repak\` or PATH |
| umodel | `C:\Tools\umodel\` |
| gdre (Godot RE Tools) | `C:\Tools\gdre\` |
| UABEAvaloniaCli | `C:\Tools\UABEA\` |
| QuickBMS | `C:\Tools\quickbms\` |
| Radare2 | PATH (via winget) |
| AssetRipper | `C:\Tools\AssetRipper\` |
| RetDec | `C:\Tools\retdec\` |

Run `scripts/setup.ps1` to install all tools automatically.

---

## MCP Servers

All configured in `.claude/settings.json`:

| Server | Purpose |
|---|---|
| `filesystem` | File R/W in workspace and knowledge dirs |
| `sqlite` | SQL queries over knowledge.db |
| `memory` | Cross-session entity/relation graph |
| `git` | Version history of analysis output |
| `game-tools` | All external tool invocations (Ghidra, ILSpy, repak, etc.) |
| `knowledge` | Semantic knowledge base operations |

**Always use `game-tools` MCP for tool invocations — never raw Bash.**
Raw Bash bypasses path validation and produces unstructured output.

---

## Knowledge Base Schema

See `knowledge/_schema.md` for full specification.

### symbols.json entry
```json
{
  "address": "0x140012345",
  "name": "PlayerController::ApplyDamage",
  "type": "function",
  "confidence": "high",
  "source": "il2cpp_stub + string_xref",
  "signature": "void ApplyDamage(float damage, Actor* instigator)",
  "notes": "Called from combat system on hit detection",
  "game_version": "1.4.2",
  "session": "2026-03-25"
}
```

---

## Agent Personas

Load from `agents/` based on task:

| Persona | Use when |
|---|---|
| `binary-analyst` | Unknown binary, native C++ analysis, custom engines |
| `managed-decompiler` | Unity (.NET/IL2CPP), Godot C#, any .NET assembly |
| `asset-extractor` | Asset archives, custom file formats |
| `mod-scaffolder` | Creating mod skeletons, patch infrastructure |
| `knowledge-curator` | Post-session knowledge synthesis |

Multiple personas can be active simultaneously — state which is in use when making trade-off decisions.

---

## Known Gaps

- **dnSpy**: No stable headless CLI. Use ILSpy CLI instead (equivalent output).
- **FModel**: GUI-only. Use `repak` + `umodel` for headless UE4/5 extraction.
- **Ghidra headless**: Long first-run (20-40min for large binaries). Always reopen existing projects.
- **Encrypted assets**: Document and skip if entropy analysis shows random data. Do not brute-force keys.
- **BlackSpace engine (.pac files)**: No public BMS scripts for most formats.
  Start with PE analysis → string extraction → file magic identification.
  Check XeNTaX wiki archives (Internet Archive) and community discord resources.
- **Anti-tamper**: Do not attempt to bypass online anti-cheat (BattlEye, EAC).
  Target offline binaries only.  Be sure to put clear and searchable comments around code identified as such, to help with this.

---

## Session Hygiene

End of every session:
1. `git add workspaces/[slug]/ knowledge/games/[slug]/` and commit with analysis summary
2. Run knowledge-curator workflow to merge findings
3. Note tool failures or anomalies in `knowledge/games/[slug]/overview.md`
