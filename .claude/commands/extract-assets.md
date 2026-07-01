Extract game assets from all archive formats found in a game workspace.

Load the agent persona from `agents/asset-extractor.md`.

The argument is a game slug: $ARGUMENTS

## Step 1: Check what's already known

Read `knowledge/games/[slug]/file-formats.md` and `knowledge/games/[slug]/overview.md`.
Do not re-extract already-cataloged formats. Note what tools were used previously.

## Step 2: Inventory input files

List all files in `workspaces/[slug]/input/assets/`.
Group by extension and magic bytes:

| Extension | Engine guess | Tool |
|---|---|---|
| `.bundle`, `.assets`, `.resource` | Unity | UnityPy / AssetRipper |
| `.pak` | Unreal | repak + umodel |
| `.pck` | Godot | gdre |
| `.pac`, `.bsa`, `.dat`, `.arc` | Unknown/Custom | QuickBMS |
| No extension, high entropy | Encrypted | Document, skip |

For each unrecognized file: run `strings_extract` and examine header bytes.

## Step 3: Engine-specific extraction

### Unity
1. Run unity bundle parser on each `.bundle` file
   - Output to `workspaces/[slug]/extracted-assets/unity/[bundle-name]/`
2. For full project reconstruction: run `assetripper_extract`
   - Output to `workspaces/[slug]/extracted-assets/project/`
3. Catalog: types found (Texture2D, Mesh, AudioClip, AnimationClip, MonoBehaviour, Shader)

### Unreal Engine
1. Run `repak_extract` on each `.pak` file
   - If encrypted: check knowledge base for AES key, or note "key required"
   - Output to `workspaces/[slug]/extracted-assets/ue/raw/`
2. Run umodel on extracted .uasset files for mesh/texture export
   - Output to `workspaces/[slug]/extracted-assets/ue/exported/`

### Godot
1. Run `gdre_extract` on `.pck` file or game executable (embedded pck)
   - Output to `workspaces/[slug]/extracted-assets/godot/`
2. Report GDScript recovery success rate

### Custom / Unknown
1. For each unknown archive:
   a. Check knowledge base for existing BMS script
   b. Analyze header structure (magic, version, offsets)
   c. Run QuickBMS if a script exists
   d. If no script: document header analysis in `file-formats.md`
      and attempt to write a BMS script or Python construct parser
2. Save any working parser/script to `knowledge/games/[slug]/bms_scripts/`

## Step 4: Build asset catalog

Write `workspaces/[slug]/extracted-assets/catalog.json`:
```json
{
  "game": "[slug]",
  "extraction_date": "[date]",
  "archives": [
    {
      "source": "input/assets/game.pak",
      "tool": "repak",
      "status": "complete",
      "file_count": 4821,
      "types": {"uasset": 1200, "png": 800, "wav": 300}
    }
  ],
  "totals": {
    "files_extracted": 4821,
    "archives_failed": 0
  }
}
```

## Step 5: Report

Summary covering:
- Archives processed and status (complete/partial/failed)
- Total files extracted
- Asset type breakdown
- Any encrypted or unrecognized formats with analysis notes
- New format documentation written

Update `knowledge/games/[slug]/file-formats.md`.
