# Knowledge Base Schema

This document defines the structure of all knowledge files in this repository.
**The SQLite database (`knowledge.db`) is the authoritative store.** Markdown files
are human-readable summaries derived from it or maintained separately for notes.

---

## Game Overview (`knowledge/games/[slug]/overview.md`)

```markdown
# [Game Name]

**Engine**: Unity IL2CPP / Unreal Engine 5 / Godot 4 / Custom (BlackSpace) / etc.
**Engine Version**: 2021.3.14f1
**Scripting Backend**: Mono / IL2CPP / GDScript / C++ / Custom
**Platform**: Windows x64 / Windows x86 / Android / etc.
**Anti-Tamper**: None / XignCode3 / GameGuard / BattlEye (offline) / custom integrity check
**Game Version Analyzed**: 1.4.2 (build 20240115)

## Sessions
- 2026-03-25: Initial binary triage + managed decompilation (Unity Mono)
- [date]: Asset extraction

## Key Findings
- [Most important discoveries go here]

## Open Questions
- [Unresolved mysteries for next session]

## Tool Notes
- Ghidra project: `workspaces/[slug]/ghidra-project/`
- ILSpy output: `workspaces/[slug]/decompiled/managed/`
```

---

## Symbols File (`knowledge/games/[slug]/symbols.json`)

```json
{
  "version": "1.0",
  "game": "slug",
  "last_updated": "2026-03-25",
  "symbols": [
    {
      "address": "0x140012345",
      "name": "PlayerController::ApplyDamage",
      "type": "function",
      "confidence": "high",
      "source": "il2cpp_stub + string_xref",
      "signature": "void ApplyDamage(float damage, Actor* instigator)",
      "notes": "Called from combat system on hit. First param is raw damage before mitigation.",
      "game_version": "1.4.2",
      "session": "2026-03-25"
    }
  ]
}
```

**confidence values**: `high` | `medium` | `low`

**source values** (use most specific applicable):
- `il2cpp_stub` — exact name from Il2CppDumper metadata
- `ilspy_decompile` — from .NET IL decompilation
- `string_xref` — function name derived from referenced string literal
- `rtti` — from C++ RTTI typeinfo data
- `export_table` — from PE export directory
- `call_pattern` — inferred from calling context
- `vtable_slot` — inferred from vtable position + base class
- `community_wiki` — sourced from public modding wiki or community resource
- `manual` — named by human analyst

---

## Classes File (`knowledge/games/[slug]/classes.md`)

```markdown
## [ClassName] : [BaseClass]

**Assembly**: Assembly-CSharp.dll (Mono) / GameAssembly.dll offset 0x12345 (IL2CPP)
**Namespace**: Game.Combat
**Type**: MonoBehaviour / ScriptableObject / NetworkBehaviour / POCO / etc.

### Fields
| Name | Type | Offset | Notes |
|---|---|---|---|
| `_health` | `float` | 0x28 | Current health value |
| `_maxHealth` | `float` | 0x2C | Max health cap |

### Methods
| Method | Address | Hook Type | Notes |
|---|---|---|---|
| `Awake()` | 0x140012345 | LIFECYCLE | Unity init — good BepInEx Postfix |
| `TakeDamage(float, Actor)` | 0x140023456 | HOOK_POINT | Main damage entry point |
| `Die()` | 0x140034567 | — | Triggers death sequence |

### Hook Point Notes
- `TakeDamage` is the cleanest hook for a damage modifier mod
- `Awake` is safe for initialization hooks
```

---

## Vtables File (`knowledge/games/[slug]/vtables.json`)

```json
{
  "game": "slug",
  "vtables": [
    {
      "address": "0x14ABC1234",
      "class_name": "PlayerController",
      "rtti_resolved": true,
      "slot_count": 47,
      "slots": [
        { "index": 0, "address": "0x140012300", "function": "PlayerController::__dtor" },
        { "index": 1, "address": "0x140012345", "function": "PlayerController::Update" },
        { "index": 2, "address": "0x140012400", "function": "PlayerController::TakeDamage" }
      ]
    }
  ]
}
```

---

## File Formats (`knowledge/games/[slug]/file-formats.md`)

```markdown
## [FormatName].[ext]

**Status**: complete | partial | failed | unknown
**Magic bytes**: `50 41 43 00` ("PAC\0")
**Endianness**: little-endian
**Tool**: repak / quickbms / custom / umodel
**BMS Script**: `bms_scripts/format.bms`

### Header Structure
| Offset | Size | Type | Value / Notes |
|---|---|---|---|
| 0x00 | 4 | char[4] | Magic: "PAC\0" |
| 0x04 | 4 | uint32 | File count |
| 0x08 | 4 | uint32 | Version (1 or 2) |
| 0x0C | varies | FileEntry[] | File descriptor table |

### Notes
- Version 1: uncompressed entries
- Version 2: LZ4 compressed blocks (suspected)
- AES key required for DLC archives (not yet found)
```

---

## Engine Common Knowledge (`knowledge/[engine]-common/`)

Files here document patterns common across **all** games on that engine.
Add a file when a pattern appears in 2+ different games.

Example: `knowledge/unity-common/mono-patterns.md`
```markdown
# Unity Mono Common Patterns

## MonoBehaviour Hook Points
All Unity Mono games share these lifecycle methods as safe hook points:
- `Awake()` — object initialization, safe for Harmony Postfix
- `Start()` — scene start, safe for both Prefix and Postfix
- `Update()` — frame update, Postfix preferred (avoid Prefix for perf)
- `OnDestroy()` — cleanup, safe for Prefix
```

---

## Session Log (`knowledge/games/[slug]/session-log.md`)

Append-only. Use the knowledge-curator persona to write entries after each session.
Never edit prior entries.

```markdown
## 2026-03-25

**Persona**: binary-analyst + managed-decompiler
**Focus**: Initial full analysis

### Discovered
- Engine confirmed: Unity 2021.3.14 Mono
- 847 C# types decompiled via ILSpy
- 23 hook points identified

### Symbols Added
- 847 (ILSpy — high confidence, source: ilspy_decompile)

### Open Questions
- EncryptedConfig class uses custom string obfuscation
- Multiplayer code calls into a native plugin (GameNetworkPlugin.dll) — needs separate analysis

### Next Session
- Analyze GameNetworkPlugin.dll
- Investigate EncryptedConfig string decryption
```
