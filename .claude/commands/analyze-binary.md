Analyze a game binary using the binary-analyst persona.

Load the agent persona from `agents/binary-analyst.md`.

The argument to this command is: $ARGUMENTS

Parse $ARGUMENTS as either:
- A file path to a binary (e.g. `workspaces/bdo/input/binaries/BlackDesert64.exe`)
- A game slug with optional `--deep` flag (e.g. `bdo --deep`)

## Step 1: Resolve inputs

If a file path was given:
- Infer the game slug from the parent directory structure (workspaces/[slug]/...)
- Confirm the file exists before proceeding

If a slug was given:
- Locate all binaries in `workspaces/[slug]/input/binaries/`
- Prioritize: main executable > primary DLL > other files

## Step 2: Check knowledge base

Read `knowledge/games/[slug]/overview.md` if it exists.
If prior analysis exists, summarize what is already known and skip re-deriving it.
Create the overview.md if it does not exist.

## Step 3: Initial triage

Use the `game-tools` MCP:
1. `pefile_analyze` on the main executable
   - Note: architecture, subsystem, linker version, suspicious imports
2. `strings_extract` with min_length=6, encoding=both
   - Scan for: engine names, version strings, error messages, file extensions
3. `detect_engine` on the binary or game directory

Document findings in `knowledge/games/[slug]/overview.md`.

## Step 4: Engine-specific pre-processing

**Unity IL2CPP detected** (GameAssembly.dll + global-metadata.dat):
- Run `il2cpp_dump` before Ghidra analysis
- This will rename thousands of functions automatically via `ImportIl2CppSymbols`

**Unity Mono detected**:
- Note: managed decompilation is separate (`/decompile-managed`)
- Still run Ghidra on the Unity player executable for native hook points

**Unreal Engine detected**:
- Plan to run `AnalyzeUnrealClasses` Ghidra script

**Unknown / Custom engine**:
- Proceed with full binary analysis — this is the most important path

## Step 5: Ghidra analysis

If `--deep` flag is set OR engine is unknown/custom:
Run `ghidra_analyze` with:
- `scripts: ["ExportFunctions", "ExportStrings", "FindVTables", "ExportDecompiledC"]`
- Warn the user: first-run analysis on large binaries takes 20-40 minutes

Otherwise (known engine, quick triage):
Run `ghidra_analyze` with:
- `scripts: ["ExportFunctions", "ExportStrings"]`

After analysis completes:
- Run `ghidra_export_symbols` to retrieve the function list
- Report: total functions, named functions, unnamed functions

## Step 6: Symbol enrichment

Apply naming from available sources (in priority order):
1. Import/export table
2. RTTI type names (if C++)
3. IL2CPP stubs (if applicable)
4. String cross-references from the strings export

Save all identified symbols to `knowledge/games/[slug]/symbols.json`.

## Step 7: Report

Produce a summary report covering:
- Engine and version identified
- Binary stats (size, architecture, sections)
- Symbol recovery: X named out of Y total functions
- Key identified functions (game loop, player controller, main hooks)
- Notable strings found
- Anti-tamper observations
- Recommended next steps

Update `knowledge/games/[slug]/overview.md` with the session findings.
