Decompile managed (.NET / IL) game assemblies to full C# source.

Load the agent persona from `agents/managed-decompiler.md`.

The argument is a game slug: $ARGUMENTS

## Step 1: Locate assemblies

Check `workspaces/[slug]/input/` for:
- `Assembly-CSharp.dll` → Unity Mono
- `GameAssembly.dll` + `global-metadata.dat` → Unity IL2CPP
- `*.dll` inside a `.pck` file → Godot C# (extract with gdre first)
- Standalone `.dll` files → Generic .NET

If both `Assembly-CSharp.dll` AND `GameAssembly.dll` exist: IL2CPP path
(the Assembly-CSharp.dll is a stub, not the real implementation).

## Step 2: Check knowledge base

Read `knowledge/games/[slug]/classes.md` if it exists.
Report what types are already documented. Skip re-decompiling known types.

## Step 3A: Mono path

1. Run `ilspy_decompile`:
   - Input: all `Assembly-CSharp*.dll` files
   - Output: `workspaces/[slug]/decompiled/managed/`
   - This produces a full C# project with namespaces intact

2. Parse the output to build class inventory:
   - Count total types
   - Identify MonoBehaviour subclasses
   - Identify NetworkBehaviour subclasses
   - Identify ScriptableObjects
   - Flag any suspicious names (1-3 char identifiers = likely obfuscated)

3. Identify primary hook points:
   - `Awake()`, `Start()`, `Update()`, `FixedUpdate()` — Unity lifecycle
   - Any method with "Damage", "Health", "Kill", "Die" in name
   - Any method with "Network", "RPC", "Send", "Receive" in name
   - Any method with "Save", "Load", "Serialize" in name

4. Build `knowledge/games/[slug]/classes.md` with:
   - Type hierarchy (base class tree)
   - Key class summaries
   - Hook point table

## Step 3B: IL2CPP path

### Phase 1 — Metadata extraction
1. Confirm `global-metadata.dat` is in `workspaces/[slug]/input/binaries/`
2. Run `il2cpp_dump`:
   - il2cpp_path: `workspaces/[slug]/input/binaries/GameAssembly.dll`
   - metadata_path: `workspaces/[slug]/input/binaries/global-metadata.dat`
   - output_dir: `workspaces/[slug]/decompiled/managed/il2cpp-dump/`
3. Parse `dump.cs` — count types, methods, fields
4. Extract method-to-offset mapping (from `// RVA: 0x...` comments in dump.cs)

### Phase 2 — Ghidra symbol import
5. Import symbols into Ghidra using `ghidra_analyze` with `ImportIl2CppSymbols` script
   - This renames native functions using the IL2CPP metadata
6. Verify: run `ghidra_export_symbols` and count named functions before vs after

### Phase 3 — Method body recovery
7. For each significant method (prioritize by importance):
   a. Extract the RVA from dump.cs
   b. Run `ghidra_decompile_function` at that address
   c. Write output to `workspaces/[slug]/decompiled/native/[ClassName]/[method].c`

Priority order:
1. Entry points (Main, Initialize, GameStart)
2. Player controller (movement, combat, health)
3. Network layer (packet serialization, RPC handlers)
4. Game loop (Update, FixedUpdate in key manager classes)
5. Save/load system
6. All remaining methods

8. Produce hybrid C# files in `workspaces/[slug]/decompiled/managed/`:
   - File has C# class structure + proper signatures from dump.cs
   - Method bodies are Ghidra C pseudocode in comments where IL body is unavailable

## Step 3C: Godot C# path

1. If `.pck` not yet extracted: run `gdre_extract` first
2. Locate `.dll` files in extracted output
3. Proceed with Mono path on those assemblies

## Step 4: Report

Produce summary:
- Decompilation path taken (Mono/IL2CPP/Godot)
- Total types decompiled
- Key classes identified
- Hook points table (class, method, type, notes)
- Any obfuscation detected
- Files written to `workspaces/[slug]/decompiled/managed/`

Update `knowledge/games/[slug]/classes.md`.
