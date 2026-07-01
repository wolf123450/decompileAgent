Scaffold a working mod skeleton for a game.

Load the agent persona from `agents/mod-scaffolder.md`.

Arguments: $ARGUMENTS
Format: `[slug] "[description]" --format=[format]`
Example: `bdo "increase carry weight cap" --format=dll-injection`
Example: `mygame "replace player model" --format=all`

Valid formats: bepinex, melonloader, ue4ss, dll-injection, binary-patch,
               pck-patch, bms-patch, asset-replacement, all

## Step 1: Parse arguments

Extract: slug, description, format (default: auto-detect)

## Step 2: Gather context

Read from knowledge base:
1. `knowledge/games/[slug]/overview.md` — engine, version, anti-tamper
2. `knowledge/games/[slug]/classes.md` — available hook points
3. `knowledge/games/[slug]/symbols.json` — function addresses
4. `knowledge/games/[slug]/mods/` — any existing mods (avoid duplication)

If no knowledge base entry exists for this slug: stop and instruct to run
`/analyze-binary [slug]` first.

## Step 3: Auto-detect format (if --format not specified)

| Engine | Backend | Recommended format |
|---|---|---|
| Unity | Mono | bepinex |
| Unity | IL2CPP | melonloader |
| Unreal Engine 4/5 | C++ | ue4ss |
| Godot | Any | pck-patch |
| Custom/Unknown | Any | dll-injection or binary-patch |

If --format=all: generate all formats applicable to the detected engine.

## Step 4: Select hook point

Based on the mod description, identify the best hook point from classes.md / symbols.json:
- "carry weight" → search for Weight, Carry, Inventory, Item classes
- "player model" → search for Player, Character, Mesh, Renderer classes
- "damage" → search for Damage, Health, Combat methods

Report the selected hook point: class name, method, address, confidence level.
If no suitable hook point exists in the knowledge base, note this and scaffold
with a TODO marker at the hook selection point.

## Step 5: Generate mod skeleton

Create directory: `workspaces/[slug]/mod-output/[mod-slug]/`
Where `mod-slug` is a kebab-case version of the description.

Generate format-appropriate structure (see `agents/mod-scaffolder.md` for templates).

**All formats must include**:
- Entry point that logs "[$ModName] Loaded successfully" on startup
- A single working hook (prefix or postfix) at the identified hook point
- The hook just logs "[$ModName] $HookName called" — no functional change yet
- Clear `// TODO: implement mod logic here` marker
- `README.md` with build instructions
- `install.md` with step-by-step installation for end users

**BepInEx**: C# project with correct .csproj, Plugin.cs, one Patch class
**MelonLoader**: C# project targeting IL2CPP interop, MelonMod base class
**UE4SS**: Lua scripts with RegisterHook calls
**DLL Injection**: C++ project with MinHook, proxy DLL template, offsets.h auto-generated
**Binary Patch**: JSON patch descriptor + apply_patch.py (LIEF-based)
**PCK Patch**: Modified GDScript + repack script
**Asset Replacement**: Asset files directory + per-engine install instructions

## Step 6: Generate offsets header (DLL injection only)

Auto-generate `offsets.h` from `symbols.json`:
```cpp
// Auto-generated from symbols.json — game version: [version]
// DO NOT EDIT MANUALLY
namespace Offsets {
    constexpr uintptr_t PlayerController_TakeDamage = 0x140012345;
    constexpr uintptr_t GameManager_Update          = 0x140023456;
}
```

## Step 7: Write approach documentation

Create `workspaces/[slug]/mod-output/[mod-slug]/approach.md`:
- Mod goal and strategy
- Selected hook point and why
- Engine/framework version requirements
- Known limitations
- Test checklist (what to verify in-game)
- Version: which game build these offsets apply to

## Step 8: Save to knowledge base

Create `knowledge/games/[slug]/mods/[mod-slug]/approach.md` with the same content.
This persists the mod strategy for future sessions.

## Step 9: Report

- Mod directory created at path
- Format(s) generated
- Hook point used (or TODO if not found)
- Build/install instructions summary
- Test checklist
