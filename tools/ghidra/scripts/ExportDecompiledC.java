// ExportDecompiledC.java — Ghidra headless script
// Runs the Ghidra decompiler on all named (non-auto-named) functions and
// writes the C pseudocode output to individual .c files.
// Also decompiles any function with >= 50 instructions even if unnamed.
//
// Output: decompiled/ directory relative to project dir
//         One file per function: decompiled/[namespace]/[function_name].c

import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.listing.*;
import ghidra.program.model.address.*;
import ghidra.util.task.ConsoleTaskMonitor;
import com.google.gson.*;
import java.io.*;
import java.util.*;

public class ExportDecompiledC extends GhidraScript {

    private static final int MIN_INSTRUCTIONS_UNNAMED = 50;
    private static final int DECOMPILE_TIMEOUT_SECS = 60;

    @Override
    public void run() throws Exception {
        FunctionManager fm = currentProgram.getFunctionManager();
        String outputDir = System.getProperty("ghidra.project.dir",
            currentProgram.getDomainFile().getParent().toString());

        File decompiledDir = new File(outputDir, "decompiled");
        decompiledDir.mkdirs();

        // Initialize decompiler
        DecompInterface decompiler = new DecompInterface();
        DecompileOptions options = new DecompileOptions();
        options.setMaxPayload(50); // MB
        decompiler.setOptions(options);

        if (!decompiler.openProgram(currentProgram)) {
            println("ExportDecompiledC: failed to open decompiler");
            return;
        }

        println("ExportDecompiledC: decompiler initialized");

        int exported = 0;
        int failed = 0;
        int skipped = 0;

        FunctionIterator iter = fm.getFunctions(true);
        while (iter.hasNext() && !monitor.isCancelled()) {
            Function func = iter.next();

            String name = func.getName();
            boolean isAutoNamed = name.startsWith("FUN_") || name.startsWith("LAB_")
                || name.startsWith("thunk_") || (name.length() == 1);

            // Determine if we should decompile this function
            boolean shouldDecompile = !isAutoNamed; // Always decompile named functions

            if (!shouldDecompile) {
                // Also decompile large unnamed functions (likely important)
                try {
                    long instrCount = currentProgram.getListing()
                        .getNumDefinedInstructions();
                    // Rough size check via code unit count
                    long bodySize = func.getBody().getNumAddresses();
                    if (bodySize >= MIN_INSTRUCTIONS_UNNAMED * 4) { // 4 bytes avg per instruction
                        shouldDecompile = true;
                    }
                } catch (Exception e) {
                    // ignore
                }
            }

            if (!shouldDecompile) {
                skipped++;
                continue;
            }

            if (func.isThunk() || func.isExternal()) {
                skipped++;
                continue;
            }

            // Determine output directory (by namespace)
            String namespace = func.getParentNamespace().getName();
            String safeNamespace = sanitizeFilename(
                namespace.equals("Global Functions") ? "_global" : namespace);
            File nsDir = new File(decompiledDir, safeNamespace);
            nsDir.mkdirs();

            String safeName = sanitizeFilename(name);
            String addr = func.getEntryPoint().toString();
            File outFile = new File(nsDir, safeName + "_" + addr + ".c");

            // Skip if already decompiled (incremental mode)
            if (outFile.exists()) {
                skipped++;
                continue;
            }

            monitor.setMessage("Decompiling " + name + "...");

            try {
                DecompileResults result = decompiler.decompileFunction(
                    func, DECOMPILE_TIMEOUT_SECS, monitor);

                if (result.decompileCompleted()) {
                    String cCode = result.getDecompiledFunction().getC();
                    try (PrintWriter pw = new PrintWriter(new FileWriter(outFile))) {
                        pw.println("// Function: " + name);
                        pw.println("// Address:  " + addr);
                        pw.println("// Size:     " + func.getBody().getNumAddresses() + " bytes");
                        if (!namespace.equals("Global Functions")) {
                            pw.println("// Class:    " + namespace);
                        }
                        pw.println("// Params:   " + func.getParameterCount());
                        pw.println();
                        pw.print(cCode);
                    }
                    exported++;
                } else {
                    String errMsg = result.getErrorMessage();
                    try (PrintWriter pw = new PrintWriter(new FileWriter(outFile))) {
                        pw.println("// DECOMPILE FAILED: " + name);
                        pw.println("// Address: " + addr);
                        pw.println("// Error: " + errMsg);
                    }
                    failed++;
                }
            } catch (Exception e) {
                println("Failed to decompile " + name + ": " + e.getMessage());
                failed++;
            }

            if ((exported + failed) % 100 == 0) {
                println("Progress: " + exported + " exported, " + failed + " failed, "
                    + skipped + " skipped");
            }
        }

        decompiler.dispose();

        println("ExportDecompiledC: complete — " + exported + " exported, "
            + failed + " failed, " + skipped + " skipped");
        println("Output directory: " + decompiledDir.getAbsolutePath());

        // Write index file
        File indexFile = new File(decompiledDir, "_index.json");
        JsonObject index = new JsonObject();
        index.addProperty("program", currentProgram.getName());
        index.addProperty("exported", exported);
        index.addProperty("failed", failed);
        index.addProperty("skipped", skipped);
        index.addProperty("output_dir", decompiledDir.getAbsolutePath());

        Gson gson = new GsonBuilder().setPrettyPrinting().create();
        try (FileWriter w = new FileWriter(indexFile)) {
            gson.toJson(index, w);
        }
    }

    private String sanitizeFilename(String name) {
        return name.replaceAll("[<>:\"/\\\\|?*]", "_")
                   .replaceAll("\\s+", "_")
                   .substring(0, Math.min(name.length(), 80));
    }
}
