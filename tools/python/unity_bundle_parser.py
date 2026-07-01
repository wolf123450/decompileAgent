#!/usr/bin/env python3
"""
unity_bundle_parser.py — Extract Unity AssetBundle files using UnityPy.
Produces organized output with asset catalog.
Usage: python unity_bundle_parser.py <bundle_path_or_dir> <output_dir> [--catalog-only]
"""

import sys
import json
import os
from pathlib import Path


def extract_bundle(bundle_path: Path, output_dir: Path, catalog_only: bool = False) -> dict:
    try:
        import UnityPy
    except ImportError:
        return {"error": "UnityPy not installed. Run: pip install unitypy"}

    result = {
        "source": str(bundle_path),
        "output_dir": str(output_dir),
        "unity_version": None,
        "assets": [],
        "errors": [],
        "type_summary": {},
    }

    try:
        env = UnityPy.load(str(bundle_path))
        result["unity_version"] = str(env.file.version) if hasattr(env, "file") else "unknown"
    except Exception as e:
        result["errors"].append(f"Failed to load bundle: {e}")
        return result

    if not catalog_only:
        output_dir.mkdir(parents=True, exist_ok=True)

    for path_str, obj in env.container.items():
        try:
            type_name = obj.type.name
            result["type_summary"][type_name] = result["type_summary"].get(type_name, 0) + 1

            asset_entry = {
                "path": path_str,
                "type": type_name,
                "output_path": None,
            }

            if not catalog_only:
                try:
                    data = obj.read()
                    rel_path = Path(path_str.lstrip("/"))
                    out_path = output_dir / rel_path

                    if type_name == "Texture2D":
                        out_path = out_path.with_suffix(".png")
                        out_path.parent.mkdir(parents=True, exist_ok=True)
                        data.image.save(str(out_path))
                        asset_entry["output_path"] = str(out_path)

                    elif type_name == "AudioClip":
                        samples = data.samples
                        if samples:
                            for clip_name, clip_data in samples.items():
                                clip_out = out_path.parent / clip_name
                                clip_out.parent.mkdir(parents=True, exist_ok=True)
                                clip_out.write_bytes(clip_data)
                                asset_entry["output_path"] = str(clip_out)

                    elif type_name == "TextAsset":
                        out_path = out_path.parent / (out_path.name + ".txt")
                        out_path.parent.mkdir(parents=True, exist_ok=True)
                        script = data.script
                        if isinstance(script, bytes):
                            out_path.write_bytes(script)
                        else:
                            out_path.write_text(str(script), encoding="utf-8")
                        asset_entry["output_path"] = str(out_path)

                    elif type_name == "MonoBehaviour":
                        out_path = out_path.with_suffix(".json")
                        out_path.parent.mkdir(parents=True, exist_ok=True)
                        try:
                            tree = data.read_typetree()
                            out_path.write_text(json.dumps(tree, indent=2, default=str), encoding="utf-8")
                            asset_entry["output_path"] = str(out_path)
                        except Exception:
                            pass  # Type tree not available for all MonoBehaviours

                    elif type_name == "Mesh":
                        # Export as OBJ
                        out_path = out_path.with_suffix(".obj")
                        out_path.parent.mkdir(parents=True, exist_ok=True)
                        try:
                            mesh = data
                            # Basic OBJ export
                            lines = [f"# Exported from {bundle_path.name}", f"o {mesh.name}"]
                            if hasattr(mesh, "m_Vertices") and mesh.m_Vertices:
                                verts = mesh.m_Vertices
                                for i in range(0, len(verts), 3):
                                    lines.append(f"v {verts[i]:.6f} {verts[i+1]:.6f} {verts[i+2]:.6f}")
                            out_path.write_text("\n".join(lines), encoding="utf-8")
                            asset_entry["output_path"] = str(out_path)
                        except Exception:
                            pass

                    elif type_name == "Shader":
                        out_path = out_path.with_suffix(".shader")
                        out_path.parent.mkdir(parents=True, exist_ok=True)
                        try:
                            parsed = data.read()
                            if hasattr(parsed, "m_Script"):
                                out_path.write_text(parsed.m_Script, encoding="utf-8")
                            asset_entry["output_path"] = str(out_path)
                        except Exception:
                            pass

                except Exception as e:
                    asset_entry["error"] = str(e)

            result["assets"].append(asset_entry)

        except Exception as e:
            result["errors"].append(f"Error processing {path_str}: {e}")

    result["total_assets"] = len(result["assets"])
    result["success"] = True
    return result


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: unity_bundle_parser.py <bundle_or_dir> <output_dir> [--catalog-only]"}))
        sys.exit(1)

    source = Path(sys.argv[1])
    output_dir = Path(sys.argv[2])
    catalog_only = "--catalog-only" in sys.argv

    if source.is_dir():
        # Process all bundle files in directory
        bundle_files = list(source.rglob("*.bundle")) + list(source.rglob("*.assets"))
        all_results = []
        for bf in bundle_files:
            rel_out = output_dir / bf.relative_to(source).parent
            r = extract_bundle(bf, rel_out, catalog_only)
            all_results.append(r)
        print(json.dumps({"source": str(source), "bundles_processed": len(all_results), "results": all_results}, indent=2))
    else:
        result = extract_bundle(source, output_dir, catalog_only)
        print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
