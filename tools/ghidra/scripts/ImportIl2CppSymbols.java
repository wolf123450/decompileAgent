// ImportIl2CppSymbols.java — Ghidra headless script
// Imports function names and class namespace from Il2CppDumper's script.json.
// Run this after Il2CppDumper has processed GameAssembly.dll.
//
// script.json path is read from system property: il2cpp.script.json
// Default: <project_dir>/il2cpp-dump/script.json

import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.symbol.*;
import ghidra.program.model.address.*;
import com.google.gson.*;
import com.google.gson.stream.*;
import java.io.*;
import java.util.*;

public class ImportIl2CppSymbols extends GhidraScript {

    @Override
    public void run() throws Exception {
        String outputDir = System.getProperty("ghidra.project.dir",
            currentProgram.getDomainFile().getParent().toString());

        // Try multiple default locations for script.json
        String scriptJsonPath = System.getProperty("il2cpp.script.json");
        if (scriptJsonPath == null) {
            String[] candidates = {
                outputDir + "/il2cpp-dump/script.json",
                outputDir + "/../decompiled/managed/il2cpp-dump/script.json",
                outputDir + "/script.json"
            };
            for (String c : candidates) {
                if (new File(c).exists()) { scriptJsonPath = c; break; }
            }
        }

        if (scriptJsonPath == null || !new File(scriptJsonPath).exists()) {
            println("ImportIl2CppSymbols: script.json not found. Set system property " +
                "il2cpp.script.json or place script.json in: " + outputDir + "/il2cpp-dump/");
            return;
        }

        println("ImportIl2CppSymbols: loading " + scriptJsonPath);

        FunctionManager fm = currentProgram.getFunctionManager();
        SymbolTable st = currentProgram.getSymbolTable();
        AddressFactory af = currentProgram.getAddressFactory();

        // Parse script.json — format: {"ScriptMethod": [...], "ScriptString": [...], ...}
        Gson gson = new Gson();
        JsonObject root;
        try (FileReader reader = new FileReader(scriptJsonPath)) {
            root = gson.fromJson(reader, JsonObject.class);
        }

        int renamed = 0;
        int notFound = 0;
        int conflicts = 0;

        JsonArray methods = root.getAsJsonArray("ScriptMethod");
        if (methods == null) {
            println("ImportIl2CppSymbols: no ScriptMethod array in script.json");
            return;
        }

        println("ImportIl2CppSymbols: importing " + methods.size() + " method symbols");
        monitor.initialize(methods.size());

        int tx = currentProgram.startTransaction("Import Il2Cpp Symbols");
        try {
            for (JsonElement elem : methods) {
                if (monitor.isCancelled()) break;
                monitor.incrementProgress(1);

                JsonObject method = elem.getAsJsonObject();

                // script.json uses "Address" and "Name" fields
                long addrLong = method.get("Address").getAsLong();
                String name = method.get("Name").getAsString();

                if (addrLong == 0 || name == null || name.isEmpty()) continue;

                // Sanitize name (Ghidra doesn't allow certain characters)
                name = sanitizeSymbolName(name);

                Address addr = af.getDefaultAddressSpace().getAddress(addrLong);
                Function func = fm.getFunctionAt(addr);

                if (func == null) {
                    // Try to create a function at this address
                    try {
                        func = fm.createFunction(name, addr,
                            fm.getFunctionAt(addr) != null
                                ? fm.getFunctionAt(addr).getBody()
                                : null,
                            SourceType.IMPORTED);
                    } catch (Exception e) {
                        notFound++;
                        continue;
                    }
                }

                if (func != null) {
                    String existingName = func.getName();
                    boolean wasAutoNamed = existingName.startsWith("FUN_")
                        || existingName.startsWith("thunk_FUN_");

                    if (wasAutoNamed || existingName.equals(func.getEntryPoint().toString())) {
                        try {
                            func.setName(name, SourceType.IMPORTED);
                            renamed++;
                        } catch (Exception e) {
                            conflicts++;
                        }
                    } else {
                        conflicts++;
                    }
                } else {
                    notFound++;
                }
            }
        } finally {
            currentProgram.endTransaction(tx, true);
        }

        println("ImportIl2CppSymbols: renamed " + renamed + " functions, "
            + notFound + " addresses not found, " + conflicts + " name conflicts");

        // Also import ScriptString for cross-reference context
        JsonArray strings = root.getAsJsonArray("ScriptString");
        if (strings != null) {
            println("ImportIl2CppSymbols: " + strings.size() + " string literals available " +
                "(use ExportStrings for cross-reference analysis)");
        }
    }

    private String sanitizeSymbolName(String name) {
        // Replace characters Ghidra doesn't allow in symbol names
        return name.replaceAll("[<>]", "_")
                   .replaceAll("\\s+", "_")
                   .replace("::", "__")
                   .replace(",", "_")
                   .replace("(", "_")
                   .replace(")", "_")
                   .replace("[", "_")
                   .replace("]", "_")
                   .substring(0, Math.min(name.length(), 256));
    }
}
