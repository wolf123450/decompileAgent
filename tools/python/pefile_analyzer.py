#!/usr/bin/env python3
"""
pefile_analyzer.py — PE binary triage using pefile library.
Outputs structured JSON: architecture, imports, exports, sections, resources, anomalies.
Usage: python pefile_analyzer.py <binary_path>
"""

import sys
import json
import os
import struct
import hashlib
from pathlib import Path


def compute_entropy(data: bytes) -> float:
    """Shannon entropy of a byte sequence."""
    if not data:
        return 0.0
    freq = [0] * 256
    for b in data:
        freq[b] += 1
    entropy = 0.0
    length = len(data)
    for f in freq:
        if f > 0:
            p = f / length
            entropy -= p * (p.bit_length() - 1)  # approximation
    # Use proper log2
    import math
    entropy = 0.0
    for f in freq:
        if f > 0:
            p = f / length
            entropy -= p * math.log2(p)
    return round(entropy, 4)


def analyze(binary_path: str) -> dict:
    try:
        import pefile
    except ImportError:
        return {"error": "pefile not installed. Run: pip install pefile"}

    path = Path(binary_path)
    if not path.exists():
        return {"error": f"File not found: {binary_path}"}

    result = {
        "path": str(path.absolute()),
        "filename": path.name,
        "size_bytes": path.stat().st_size,
        "size_mb": round(path.stat().st_size / (1024 * 1024), 2),
        "md5": None,
        "sha256": None,
        "architecture": None,
        "subsystem": None,
        "linker_version": None,
        "compile_timestamp": None,
        "is_dll": False,
        "is_64bit": False,
        "imports": [],
        "exports": [],
        "sections": [],
        "anomalies": [],
        "engine_hints": [],
        "packed": False,
    }

    # Hash (first 4MB is enough for fingerprinting)
    data = path.read_bytes()
    result["md5"] = hashlib.md5(data).hexdigest()
    result["sha256"] = hashlib.sha256(data).hexdigest()

    try:
        pe = pefile.PE(binary_path, fast_load=False)
    except pefile.PEFormatError as e:
        result["error"] = f"Not a valid PE file: {e}"
        # Still return basic file info
        return result

    # Basic PE info
    result["is_64bit"] = pe.FILE_HEADER.Machine == 0x8664
    result["architecture"] = "x86_64" if result["is_64bit"] else "x86"
    result["is_dll"] = bool(pe.FILE_HEADER.Characteristics & 0x2000)

    try:
        import datetime
        ts = pe.FILE_HEADER.TimeDateStamp
        result["compile_timestamp"] = datetime.datetime.utcfromtimestamp(ts).isoformat()
    except Exception:
        pass

    try:
        major = pe.OPTIONAL_HEADER.MajorLinkerVersion
        minor = pe.OPTIONAL_HEADER.MinorLinkerVersion
        result["linker_version"] = f"{major}.{minor}"
    except Exception:
        pass

    subsystem_map = {
        2: "GUI", 3: "Console", 5: "OS2", 7: "POSIX", 9: "CE",
        14: "EFI", 16: "EFI_boot", 17: "EFI_runtime"
    }
    try:
        result["subsystem"] = subsystem_map.get(pe.OPTIONAL_HEADER.Subsystem, str(pe.OPTIONAL_HEADER.Subsystem))
    except Exception:
        pass

    # Sections
    high_entropy_sections = 0
    for section in pe.sections:
        try:
            name = section.Name.decode("utf-8", errors="replace").rstrip("\x00")
            sec_data = section.get_data()
            entropy = compute_entropy(sec_data)
            sec_info = {
                "name": name,
                "virtual_address": hex(section.VirtualAddress),
                "virtual_size": section.Misc_VirtualSize,
                "raw_size": section.SizeOfRawData,
                "entropy": entropy,
                "flags": {
                    "executable": bool(section.Characteristics & 0x20000000),
                    "writable": bool(section.Characteristics & 0x80000000),
                    "readable": bool(section.Characteristics & 0x40000000),
                }
            }
            result["sections"].append(sec_info)
            if entropy > 7.0:
                high_entropy_sections += 1
        except Exception:
            pass

    if high_entropy_sections > 1:
        result["packed"] = True
        result["anomalies"].append(f"{high_entropy_sections} high-entropy sections — likely packed or encrypted")

    # Imports
    engine_import_hints = {
        "UnrealEngine": "Unreal Engine",
        "UE4": "Unreal Engine",
        "mono": "Unity (Mono)",
        "il2cpp": "Unity (IL2CPP)",
        "GameAssembly": "Unity (IL2CPP)",
        "GodotSharp": "Godot C#",
        "Steam": "Steamworks SDK",
        "EasyAntiCheat": "EAC anti-cheat",
        "BEClient": "BattlEye anti-cheat",
        "XignCode": "XignCode anti-cheat",
        "BlackCipher": "GameGuard anti-tamper",
    }

    try:
        for entry in pe.DIRECTORY_ENTRY_IMPORT:
            dll_name = entry.dll.decode("utf-8", errors="replace")
            functions = []
            for imp in entry.imports:
                if imp.name:
                    functions.append(imp.name.decode("utf-8", errors="replace"))
                else:
                    functions.append(f"Ordinal_{imp.ordinal}")

            result["imports"].append({
                "dll": dll_name,
                "function_count": len(functions),
                "functions": functions[:50],  # First 50 per DLL
            })

            # Check for engine hints
            for keyword, engine_name in engine_import_hints.items():
                if keyword.lower() in dll_name.lower():
                    if engine_name not in result["engine_hints"]:
                        result["engine_hints"].append(engine_name)
    except AttributeError:
        result["anomalies"].append("No import table (packed or manually loaded?)")

    # Exports
    try:
        for exp in pe.DIRECTORY_ENTRY_EXPORT.symbols:
            if exp.name:
                result["exports"].append({
                    "name": exp.name.decode("utf-8", errors="replace"),
                    "address": hex(pe.OPTIONAL_HEADER.ImageBase + exp.address),
                    "ordinal": exp.ordinal,
                })
    except AttributeError:
        pass  # No exports is normal for EXEs

    # .NET / managed detection
    try:
        if pe.OPTIONAL_HEADER.DATA_DIRECTORY[14].VirtualAddress != 0:
            result["engine_hints"].append(".NET / managed code (CLR header present)")
    except Exception:
        pass

    # Anomalies
    if not result["imports"]:
        result["anomalies"].append("No import directory — binary may be packed or use manual loading")
    if result["is_dll"] and not result["exports"]:
        result["anomalies"].append("DLL with no exports — unusual")

    pe.close()
    result["success"] = True
    return result


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: pefile_analyzer.py <binary_path>"}))
        sys.exit(1)
    print(json.dumps(analyze(sys.argv[1]), indent=2))
