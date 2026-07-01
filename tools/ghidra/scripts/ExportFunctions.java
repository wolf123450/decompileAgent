// ExportFunctions.java — Ghidra headless script
// Exports all functions to functions.json in the project directory.
// Each entry includes address, name, size, parameter count, and namespace.
//
// Usage (headless): analyzeHeadless.bat <projDir> <projName> -postScript ExportFunctions.java

import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.symbol.*;
import ghidra.program.model.address.*;
import ghidra.program.model.data.*;
import com.google.gson.*;
import java.io.*;
import java.util.*;

public class ExportFunctions extends GhidraScript {

    @Override
    public void run() throws Exception {
        FunctionManager fm = currentProgram.getFunctionManager();
        SymbolTable st = currentProgram.getSymbolTable();
        String outputDir = System.getProperty("ghidra.project.dir",
            currentProgram.getDomainFile().getParent().toString());

        File outputFile = new File(outputDir, "functions.json");
        println("ExportFunctions: writing to " + outputFile.getAbsolutePath());

        JsonArray functions = new JsonArray();
        int count = 0;

        FunctionIterator iter = fm.getFunctions(true);
        while (iter.hasNext() && !monitor.isCancelled()) {
            Function func = iter.next();
            JsonObject obj = new JsonObject();

            String addr = func.getEntryPoint().toString();
            String name = func.getName();
            String namespace = func.getParentNamespace().getName();
            boolean isThunk = func.isThunk();
            boolean isExternal = func.isExternal();
            long size = func.getBody().getNumAddresses();
            int paramCount = func.getParameterCount();

            // Determine if the function has a user-defined name or is auto-named
            boolean isAutoNamed = name.startsWith("FUN_") || name.startsWith("LAB_")
                || name.startsWith("thunk_FUN_") || name.equals("_")
                || (name.length() == 1);

            obj.addProperty("address", addr);
            obj.addProperty("name", name);
            obj.addProperty("namespace", namespace.equals("Global Functions") ? "" : namespace);
            obj.addProperty("size", size);
            obj.addProperty("param_count", paramCount);
            obj.addProperty("is_thunk", isThunk);
            obj.addProperty("is_external", isExternal);
            obj.addProperty("is_auto_named", isAutoNamed);

            // Include calling convention if available
            String callingConv = func.getCallingConventionName();
            if (callingConv != null && !callingConv.isEmpty()) {
                obj.addProperty("calling_convention", callingConv);
            }

            // Include return type
            DataType returnType = func.getReturnType();
            if (returnType != null) {
                obj.addProperty("return_type", returnType.getDisplayName());
            }

            functions.add(obj);
            count++;

            if (count % 1000 == 0) {
                monitor.setMessage("Exported " + count + " functions...");
            }
        }

        // Write summary stats
        int named = 0;
        for (JsonElement e : functions) {
            if (!e.getAsJsonObject().get("is_auto_named").getAsBoolean()) named++;
        }

        JsonObject root = new JsonObject();
        root.addProperty("program", currentProgram.getName());
        root.addProperty("total_functions", count);
        root.addProperty("named_functions", named);
        root.addProperty("unnamed_functions", count - named);
        root.add("functions", functions);

        Gson gson = new GsonBuilder().setPrettyPrinting().create();
        try (FileWriter writer = new FileWriter(outputFile)) {
            gson.toJson(root, writer);
        }

        println("ExportFunctions: exported " + count + " functions (" + named + " named, "
            + (count - named) + " unnamed)");
    }
}
