// ExportStrings.java — Ghidra headless script
// Exports all defined strings with their cross-references to strings.json.
// Cross-references are critical for function naming via string evidence.
//
// Usage (headless): analyzeHeadless.bat <projDir> <projName> -postScript ExportStrings.java

import ghidra.app.script.GhidraScript;
import ghidra.program.model.listing.*;
import ghidra.program.model.data.*;
import ghidra.program.model.address.*;
import ghidra.program.model.symbol.*;
import com.google.gson.*;
import java.io.*;
import java.util.*;

public class ExportStrings extends GhidraScript {

    private static final int MAX_STRING_LENGTH = 512;
    private static final int MIN_STRING_LENGTH = 4;

    @Override
    public void run() throws Exception {
        Listing listing = currentProgram.getListing();
        ReferenceManager refMgr = currentProgram.getReferenceManager();
        FunctionManager fm = currentProgram.getFunctionManager();
        String outputDir = System.getProperty("ghidra.project.dir",
            currentProgram.getDomainFile().getParent().toString());

        File outputFile = new File(outputDir, "strings.json");
        println("ExportStrings: writing to " + outputFile.getAbsolutePath());

        JsonArray strings = new JsonArray();
        int count = 0;

        DataIterator dataIter = listing.getDefinedData(true);
        while (dataIter.hasNext() && !monitor.isCancelled()) {
            Data data = dataIter.next();
            DataType dt = data.getDataType();

            boolean isString = (dt instanceof StringDataType)
                || (dt instanceof UnicodeDataType)
                || (dt instanceof Unicode32DataType)
                || dt.getName().toLowerCase().contains("string");

            if (!isString) continue;

            String value;
            try {
                Object val = data.getValue();
                if (val == null) continue;
                value = val.toString();
            } catch (Exception e) {
                continue;
            }

            if (value.length() < MIN_STRING_LENGTH || value.length() > MAX_STRING_LENGTH) continue;

            // Skip strings that are all whitespace or non-printable
            if (value.trim().isEmpty()) continue;

            JsonObject obj = new JsonObject();
            obj.addProperty("address", data.getAddress().toString());
            obj.addProperty("value", value);
            obj.addProperty("length", value.length());
            obj.addProperty("type", dt.getName());

            // Find cross-references (which functions use this string)
            JsonArray xrefs = new JsonArray();
            ReferenceIterator refIter = refMgr.getReferencesTo(data.getAddress());
            while (refIter.hasNext()) {
                Reference ref = refIter.next();
                Address fromAddr = ref.getFromAddress();
                Function containingFunc = fm.getFunctionContaining(fromAddr);

                JsonObject xref = new JsonObject();
                xref.addProperty("from_address", fromAddr.toString());
                if (containingFunc != null) {
                    xref.addProperty("function", containingFunc.getName());
                    xref.addProperty("function_address", containingFunc.getEntryPoint().toString());
                    xref.addProperty("function_namespace", containingFunc.getParentNamespace().getName());
                }
                xref.addProperty("ref_type", ref.getReferenceType().getName());
                xrefs.add(xref);
            }
            obj.add("xrefs", xrefs);
            obj.addProperty("xref_count", xrefs.size());

            strings.add(obj);
            count++;

            if (count % 500 == 0) {
                monitor.setMessage("Exported " + count + " strings...");
            }
        }

        // Sort by xref_count descending — most-referenced strings are most useful
        List<JsonElement> stringList = new ArrayList<>();
        for (JsonElement e : strings) stringList.add(e);
        stringList.sort((a, b) -> {
            int xrefA = a.getAsJsonObject().get("xref_count").getAsInt();
            int xrefB = b.getAsJsonObject().get("xref_count").getAsInt();
            return Integer.compare(xrefB, xrefA);
        });

        JsonArray sorted = new JsonArray();
        for (JsonElement e : stringList) sorted.add(e);

        JsonObject root = new JsonObject();
        root.addProperty("program", currentProgram.getName());
        root.addProperty("total_strings", count);
        root.add("strings", sorted);

        Gson gson = new GsonBuilder().setPrettyPrinting().create();
        try (FileWriter writer = new FileWriter(outputFile)) {
            gson.toJson(root, writer);
        }

        println("ExportStrings: exported " + count + " strings");
    }
}
