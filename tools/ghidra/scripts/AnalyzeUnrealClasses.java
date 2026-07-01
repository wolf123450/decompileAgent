// AnalyzeUnrealClasses.java — Ghidra headless script
// Identifies Unreal Engine class structures (UObject/UClass) in native binaries.
// Works by scanning for "Class /Script/" and "/Game/" string patterns that UE
// uses for class name registration, then tracing back to UClass::StaticClass().
//
// Also detects common UE function patterns: ProcessEvent, Tick, BeginPlay, etc.

import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.data.*;
import ghidra.program.model.address.*;
import ghidra.program.model.mem.*;
import ghidra.program.model.symbol.*;
import com.google.gson.*;
import java.io.*;
import java.util.*;
import java.util.regex.*;

public class AnalyzeUnrealClasses extends GhidraScript {

    // UE class name patterns
    private static final Pattern[] CLASS_PATTERNS = {
        Pattern.compile("/Script/([A-Za-z]+)\\.([A-Za-z_][A-Za-z0-9_]*)"),
        Pattern.compile("/Game/([A-Za-z_/]+)\\.([A-Za-z_][A-Za-z0-9_]*)"),
        Pattern.compile("Class /Script/([A-Za-z]+)\\.([A-Za-z_][A-Za-z0-9_]*)"),
    };

    // Well-known UE4/UE5 function signatures to look for in strings
    private static final String[][] KNOWN_UE_FUNCTIONS = {
        {"ProcessEvent", "UObject::ProcessEvent — dispatches Blueprint events"},
        {"BeginPlay", "AActor::BeginPlay — called when actor enters world"},
        {"EndPlay", "AActor::EndPlay — called when actor leaves world"},
        {"Tick", "AActor::Tick — per-frame update"},
        {"TakeDamage", "AActor::TakeDamage — damage entry point"},
        {"StaticClass", "UObject::StaticClass — class registration"},
        {"GetWorld", "UObject::GetWorld — world context"},
        {"PostInitializeComponents", "AActor::PostInitializeComponents"},
        {"UEngine::Init", "Main engine initialization"},
        {"FEngineLoop::Init", "Engine loop initialization"},
        {"FEngineLoop::Tick", "Engine main tick"},
        {"GEngine", "Global engine pointer"},
        {"GWorld", "Global world pointer"},
    };

    @Override
    public void run() throws Exception {
        Memory mem = currentProgram.getMemory();
        FunctionManager fm = currentProgram.getFunctionManager();
        SymbolTable st = currentProgram.getSymbolTable();
        ReferenceManager refMgr = currentProgram.getReferenceManager();
        String outputDir = System.getProperty("ghidra.project.dir",
            currentProgram.getDomainFile().getParent().toString());

        File outputFile = new File(outputDir, "ue_classes.json");
        println("AnalyzeUnrealClasses: scanning for UE class patterns...");

        JsonArray classes = new JsonArray();
        JsonArray knownFunctions = new JsonArray();
        Set<String> foundClasses = new TreeSet<>();

        // Scan all initialized memory for class name strings
        for (MemoryBlock block : mem.getBlocks()) {
            if (!block.isInitialized() || monitor.isCancelled()) continue;

            byte[] bytes = new byte[(int) Math.min(block.getSize(), 10 * 1024 * 1024)];
            try {
                block.getBytes(block.getStart(), bytes);
            } catch (Exception e) {
                continue;
            }

            String content = new String(bytes, "ISO-8859-1");

            for (Pattern p : CLASS_PATTERNS) {
                Matcher m = p.matcher(content);
                while (m.find()) {
                    String moduleName = m.group(1);
                    String className = m.group(2);
                    String fullName = moduleName + "." + className;

                    if (foundClasses.contains(fullName)) continue;
                    foundClasses.add(fullName);

                    // Find exact address of this string in the block
                    int matchStart = m.start();
                    Address strAddr = block.getStart().add(matchStart);

                    JsonObject classObj = new JsonObject();
                    classObj.addProperty("class_name", className);
                    classObj.addProperty("module", moduleName);
                    classObj.addProperty("full_path", m.group(0));
                    classObj.addProperty("string_address", "0x" + strAddr.toString());

                    // Find functions that reference this string
                    JsonArray referencedBy = new JsonArray();
                    ReferenceIterator refs = refMgr.getReferencesTo(strAddr);
                    while (refs.hasNext()) {
                        Reference ref = refs.next();
                        Function func = fm.getFunctionContaining(ref.getFromAddress());
                        if (func != null) {
                            referencedBy.add(func.getEntryPoint().toString()
                                + " (" + func.getName() + ")");

                            // If function is auto-named, rename it based on class context
                            if (func.getName().startsWith("FUN_")) {
                                String guessedName = "UE_" + className + "_StaticClass_or_Register";
                                try {
                                    int tx = currentProgram.startTransaction("Rename UE func");
                                    func.setName(guessedName, SourceType.ANALYSIS);
                                    currentProgram.endTransaction(tx, true);
                                } catch (Exception e) {
                                    // ignore naming conflicts
                                }
                            }
                        }
                    }
                    classObj.add("referenced_by", referencedBy);
                    classes.add(classObj);
                }
            }
        }

        // Look for well-known UE function patterns via string search
        for (String[] knownFunc : KNOWN_UE_FUNCTIONS) {
            if (monitor.isCancelled()) break;
            String funcName = knownFunc[0];
            String description = knownFunc[1];

            // Search for this exact string in data sections
            List<Address> found = findStringInData(funcName, mem);
            for (Address strAddr : found) {
                JsonObject funcObj = new JsonObject();
                funcObj.addProperty("name", funcName);
                funcObj.addProperty("description", description);
                funcObj.addProperty("string_address", "0x" + strAddr.toString());

                // Find callers
                JsonArray callers = new JsonArray();
                ReferenceIterator refs = refMgr.getReferencesTo(strAddr);
                while (refs.hasNext()) {
                    Reference ref = refs.next();
                    Function func = fm.getFunctionContaining(ref.getFromAddress());
                    if (func != null) {
                        callers.add(func.getEntryPoint().toString() + " (" + func.getName() + ")");
                    }
                }
                funcObj.add("referenced_by", callers);
                knownFunctions.add(funcObj);
            }
        }

        // Detect UE version from version strings
        String ueVersion = detectUEVersion(mem);

        JsonObject root = new JsonObject();
        root.addProperty("program", currentProgram.getName());
        root.addProperty("ue_version_detected", ueVersion);
        root.addProperty("class_count", classes.size());
        root.add("classes", classes);
        root.addProperty("known_function_count", knownFunctions.size());
        root.add("known_functions", knownFunctions);

        Gson gson = new GsonBuilder().setPrettyPrinting().create();
        try (FileWriter writer = new FileWriter(outputFile)) {
            gson.toJson(root, writer);
        }

        println("AnalyzeUnrealClasses: found " + classes.size() + " UE classes, "
            + knownFunctions.size() + " known UE functions. UE version: " + ueVersion);
    }

    private String detectUEVersion(Memory mem) {
        // Common UE version strings
        String[] versionPatterns = {
            "Unreal Engine 4", "Unreal Engine 5",
            "++UE4+Release-", "++UE5+Release-",
            "4.27", "4.26", "4.25", "5.0", "5.1", "5.2", "5.3", "5.4"
        };

        for (MemoryBlock block : mem.getBlocks()) {
            if (!block.isInitialized() || block.getSize() > 50 * 1024 * 1024) continue;
            try {
                byte[] bytes = new byte[(int) block.getSize()];
                block.getBytes(block.getStart(), bytes);
                String content = new String(bytes, "ISO-8859-1");
                for (String pattern : versionPatterns) {
                    if (content.contains(pattern)) return pattern;
                }
            } catch (Exception e) {
                // ignore
            }
        }
        return "Unknown";
    }

    private List<Address> findStringInData(String target, Memory mem) {
        List<Address> results = new ArrayList<>();
        byte[] targetBytes = target.getBytes();

        for (MemoryBlock block : mem.getBlocks()) {
            if (!block.isInitialized() || block.isExecute()) continue;
            if (block.getSize() > 20 * 1024 * 1024) continue;

            try {
                byte[] bytes = new byte[(int) block.getSize()];
                block.getBytes(block.getStart(), bytes);

                for (int i = 0; i <= bytes.length - targetBytes.length; i++) {
                    boolean match = true;
                    for (int j = 0; j < targetBytes.length; j++) {
                        if (bytes[i + j] != targetBytes[j]) { match = false; break; }
                    }
                    if (match) {
                        results.add(block.getStart().add(i));
                        if (results.size() >= 5) return results; // Limit matches per string
                    }
                }
            } catch (Exception e) {
                // ignore
            }
        }
        return results;
    }
}
