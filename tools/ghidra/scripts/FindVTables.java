// FindVTables.java — Ghidra headless script
// Detects C++ virtual function tables (vtables) using pointer alignment heuristics.
// Works on x86/x64 PE binaries. Correlates vtables with RTTI typeinfo where present.
//
// Approach:
//   1. Scan .rdata/.data sections for aligned pointer arrays pointing to .text
//   2. Require minimum 3 consecutive function pointers (vtable threshold)
//   3. Check for preceding typeinfo pointer (standard Itanium ABI layout)
//   4. Resolve class names from RTTI if present

import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.data.*;
import ghidra.program.model.address.*;
import ghidra.program.model.mem.*;
import ghidra.program.model.symbol.*;
import com.google.gson.*;
import java.io.*;
import java.util.*;

public class FindVTables extends GhidraScript {

    private static final int MIN_VTABLE_ENTRIES = 3;
    private static final int POINTER_SIZE_64 = 8;
    private static final int POINTER_SIZE_32 = 4;

    @Override
    public void run() throws Exception {
        Memory mem = currentProgram.getMemory();
        FunctionManager fm = currentProgram.getFunctionManager();
        SymbolTable st = currentProgram.getSymbolTable();
        AddressFactory af = currentProgram.getAddressFactory();
        String outputDir = System.getProperty("ghidra.project.dir",
            currentProgram.getDomainFile().getParent().toString());

        boolean is64bit = currentProgram.getLanguage().getLanguageDescription()
            .getSize() == 64;
        int ptrSize = is64bit ? POINTER_SIZE_64 : POINTER_SIZE_32;

        File outputFile = new File(outputDir, "vtables.json");
        println("FindVTables: analyzing " + (is64bit ? "64-bit" : "32-bit") + " binary");

        JsonArray vtables = new JsonArray();

        // Get .rdata and .data sections — vtables live here
        List<MemoryBlock> dataBlocks = new ArrayList<>();
        for (MemoryBlock block : mem.getBlocks()) {
            String name = block.getName().toLowerCase();
            if ((name.contains("rdata") || name.contains(".data") || name.equals("const"))
                && block.isInitialized() && !block.isExecute()) {
                dataBlocks.add(block);
            }
        }

        // Get text section boundaries for validating function pointers
        List<MemoryBlock> textBlocks = new ArrayList<>();
        for (MemoryBlock block : mem.getBlocks()) {
            if (block.isExecute() && block.isInitialized()) {
                textBlocks.add(block);
            }
        }

        for (MemoryBlock block : dataBlocks) {
            if (monitor.isCancelled()) break;
            monitor.setMessage("Scanning " + block.getName() + " for vtables...");

            Address addr = block.getStart();
            Address end = block.getEnd();

            while (addr.compareTo(end) < 0 && !monitor.isCancelled()) {
                // Check alignment
                if (addr.getOffset() % ptrSize != 0) {
                    addr = addr.add(ptrSize);
                    continue;
                }

                // Read pointer
                long ptr = readPointer(mem, addr, ptrSize, is64bit);
                if (ptr == 0) {
                    addr = addr.add(ptrSize);
                    continue;
                }

                Address targetAddr = af.getDefaultAddressSpace().getAddress(ptr);
                if (!isInTextBlock(targetAddr, textBlocks)) {
                    addr = addr.add(ptrSize);
                    continue;
                }

                // Potential vtable start — count consecutive function pointers
                List<Long> entries = new ArrayList<>();
                List<String> entryNames = new ArrayList<>();
                Address scanAddr = addr;

                while (scanAddr.compareTo(end) < 0) {
                    long entryPtr = readPointer(mem, scanAddr, ptrSize, is64bit);
                    if (entryPtr == 0) break;
                    Address entryTarget = af.getDefaultAddressSpace().getAddress(entryPtr);
                    if (!isInTextBlock(entryTarget, textBlocks)) break;

                    entries.add(entryPtr);
                    Function func = fm.getFunctionAt(entryTarget);
                    entryNames.add(func != null ? func.getName() : "sub_" + Long.toHexString(entryPtr));

                    scanAddr = scanAddr.add(ptrSize);
                }

                if (entries.size() >= MIN_VTABLE_ENTRIES) {
                    JsonObject vtable = new JsonObject();
                    vtable.addProperty("address", "0x" + addr.toString());
                    vtable.addProperty("slot_count", entries.size());

                    // Try to get class name from RTTI (pointer before vtable, in MSVC ABI)
                    String className = resolveRttiName(mem, af, addr, ptrSize, is64bit);
                    vtable.addProperty("class_name", className != null ? className : "Unknown_" + addr.toString());
                    vtable.addProperty("rtti_resolved", className != null);

                    // Check for existing symbol at this address
                    Symbol sym = st.getPrimarySymbol(addr);
                    if (sym != null) {
                        vtable.addProperty("symbol", sym.getName());
                    }

                    JsonArray slots = new JsonArray();
                    for (int i = 0; i < entries.size(); i++) {
                        JsonObject slot = new JsonObject();
                        slot.addProperty("index", i);
                        slot.addProperty("address", "0x" + Long.toHexString(entries.get(i)));
                        slot.addProperty("function", entryNames.get(i));
                        slots.add(slot);
                    }
                    vtable.add("slots", slots);
                    vtables.add(vtable);

                    // Skip past this vtable
                    addr = scanAddr;
                    continue;
                }

                addr = addr.add(ptrSize);
            }
        }

        JsonObject root = new JsonObject();
        root.addProperty("program", currentProgram.getName());
        root.addProperty("vtable_count", vtables.size());
        root.add("vtables", vtables);

        Gson gson = new GsonBuilder().setPrettyPrinting().create();
        try (FileWriter writer = new FileWriter(outputFile)) {
            gson.toJson(root, writer);
        }

        println("FindVTables: found " + vtables.size() + " vtables");
    }

    private long readPointer(Memory mem, Address addr, int ptrSize, boolean is64bit) {
        try {
            if (is64bit) {
                return mem.getLong(addr);
            } else {
                return mem.getInt(addr) & 0xFFFFFFFFL;
            }
        } catch (Exception e) {
            return 0;
        }
    }

    private boolean isInTextBlock(Address addr, List<MemoryBlock> textBlocks) {
        for (MemoryBlock b : textBlocks) {
            if (addr.compareTo(b.getStart()) >= 0 && addr.compareTo(b.getEnd()) <= 0) {
                return true;
            }
        }
        return false;
    }

    private String resolveRttiName(Memory mem, AddressFactory af, Address vtableAddr,
                                    int ptrSize, boolean is64bit) {
        try {
            // MSVC: at vtableAddr - ptrSize is a pointer to RTTI Complete Object Locator
            Address rttipPtr = vtableAddr.subtract(ptrSize);
            long rttiPtr = readPointer(mem, rttipPtr, ptrSize, is64bit);
            if (rttiPtr == 0) return null;

            Address rttiAddr = af.getDefaultAddressSpace().getAddress(rttiPtr);
            // RTTI Complete Object Locator has typeDescriptor pointer at offset 12 (32-bit) or 12 (64-bit relative)
            // Simplified: try to find a null-terminated string near this address
            // Full RTTI parsing would require reading the struct layout — this is a heuristic
            byte[] buf = new byte[128];
            mem.getBytes(rttiAddr.add(is64bit ? 16 : 12), buf);
            // Look for ".?AV" prefix which precedes class names in MSVC RTTI
            String raw = new String(buf);
            int classIdx = raw.indexOf(".?AV");
            if (classIdx < 0) classIdx = raw.indexOf(".?AU"); // struct prefix
            if (classIdx >= 0) {
                int end = raw.indexOf('\0', classIdx);
                if (end > classIdx) {
                    String rttiName = raw.substring(classIdx + 4, end);
                    // Remove trailing "@@" (MSVC mangling)
                    if (rttiName.endsWith("@@")) rttiName = rttiName.substring(0, rttiName.length() - 2);
                    return rttiName;
                }
            }
        } catch (Exception e) {
            // RTTI not present or unreadable — normal for many binaries
        }
        return null;
    }
}
