import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { spawn } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as os from "os";

// ── Configuration ─────────────────────────────────────────────────────────────

const GHIDRA_HOME = process.env.GHIDRA_HOME ?? "C:\\Tools\\ghidra";
const WORKSPACE_ROOT = process.env.WORKSPACE_ROOT ?? "D:\\Projects\\decompileAgent\\workspaces";
const TOOLS_ROOT = process.env.TOOLS_ROOT ?? "C:\\Tools";
const SCRIPTS_DIR = path.join(path.dirname(new URL(import.meta.url).pathname), "..", "..", "..", "tools", "ghidra", "scripts");

// ── Path validation ───────────────────────────────────────────────────────────

function assertSafePath(p: string): string {
  const resolved = path.resolve(p);
  const allowedRoots = [
    path.resolve(WORKSPACE_ROOT),
    path.resolve(path.join(WORKSPACE_ROOT, "..", "knowledge")),
    path.resolve(path.join(WORKSPACE_ROOT, "..", "tools")),
    TOOLS_ROOT,
    os.tmpdir(),
  ];
  const safe = allowedRoots.some(root => resolved.startsWith(root));
  if (!safe) throw new Error(`Path not in allowed workspace: ${p}`);
  return resolved;
}

// ── Process runner ────────────────────────────────────────────────────────────

interface ProcessResult {
  stdout: string;
  stderr: string;
  code: number;
  success: boolean;
}

function runProcess(
  cmd: string,
  args: string[],
  cwd?: string,
  timeoutMs = 1800000
): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { cwd, shell: true, windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Process timed out after ${timeoutMs / 1000}s: ${cmd}`));
    }, timeoutMs);

    proc.stdout.on("data", (d: Buffer) => { stdout += d.toString(); });
    proc.stderr.on("data", (d: Buffer) => { stderr += d.toString(); });
    proc.on("close", (code: number | null) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? 1, success: (code ?? 1) === 0 });
    });
    proc.on("error", (err: Error) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

// ── Tool handlers ─────────────────────────────────────────────────────────────

async function handleGhidraAnalyze(args: {
  binary_path: string;
  project_name: string;
  scripts?: string[];
}): Promise<object> {
  const binaryPath = assertSafePath(args.binary_path);
  if (!fs.existsSync(binaryPath)) throw new Error(`Binary not found: ${binaryPath}`);

  const projectDir = path.join(WORKSPACE_ROOT, args.project_name, "ghidra-project");
  fs.mkdirSync(projectDir, { recursive: true });

  const analyzeHeadless = path.join(GHIDRA_HOME, "support", "analyzeHeadless.bat");
  if (!fs.existsSync(analyzeHeadless)) {
    throw new Error(`Ghidra not found at ${GHIDRA_HOME}. Run setup.ps1 first.`);
  }

  const scripts = args.scripts ?? ["ExportFunctions", "ExportStrings"];
  const scriptArgs = scripts.flatMap(s => ["-postScript", s.endsWith(".java") ? s : s + ".java"]);

  // Check if project already exists (reopen vs re-import)
  const projectFile = path.join(projectDir, args.project_name + ".gpr");
  const importArgs = fs.existsSync(projectFile)
    ? [] // Reopen existing project
    : ["-import", binaryPath, "-overwrite"];

  const cmdArgs = [
    projectDir,
    args.project_name,
    ...importArgs,
    "-scriptPath", SCRIPTS_DIR,
    ...scriptArgs,
    "-scriptlog", path.join(projectDir, "ghidra_script.log"),
    "-Dghidra.project.dir=" + projectDir,
  ];

  const result = await runProcess(analyzeHeadless, cmdArgs, undefined, 3600000); // 1hr max

  // Parse output files
  const functionsFile = path.join(projectDir, "functions.json");
  let functionCount = 0;
  let namedCount = 0;
  if (fs.existsSync(functionsFile)) {
    const data = JSON.parse(fs.readFileSync(functionsFile, "utf8"));
    functionCount = data.total_functions ?? 0;
    namedCount = data.named_functions ?? 0;
  }

  return {
    success: result.success,
    project_dir: projectDir,
    project_exists: fs.existsSync(projectFile),
    total_functions: functionCount,
    named_functions: namedCount,
    unnamed_functions: functionCount - namedCount,
    outputs: scripts.map(s => path.join(projectDir, s.replace(".java", "").toLowerCase() + ".json")),
    log_tail: (result.stderr + result.stdout).split("\n").slice(-30).join("\n"),
  };
}

async function handleGhidraDecompileFunction(args: {
  project_name: string;
  function_address: string;
}): Promise<object> {
  const projectDir = path.join(WORKSPACE_ROOT, args.project_name, "ghidra-project");
  const analyzeHeadless = path.join(GHIDRA_HOME, "support", "analyzeHeadless.bat");

  // Write a temporary script to decompile one function
  const tmpScript = path.join(os.tmpdir(), `decompile_${Date.now()}.java`);
  const addr = args.function_address.replace("0x", "");
  fs.writeFileSync(tmpScript, `
import ghidra.app.script.GhidraScript;
import ghidra.app.decompiler.*;
import ghidra.program.model.address.*;
import java.io.*;
public class TmpDecompile extends GhidraScript {
  public void run() throws Exception {
    Address addr = currentProgram.getAddressFactory().getDefaultAddressSpace().getAddress("${addr}");
    DecompInterface di = new DecompInterface();
    di.openProgram(currentProgram);
    var func = currentProgram.getFunctionManager().getFunctionAt(addr);
    if (func == null) { println("FUNCTION_NOT_FOUND"); return; }
    var result = di.decompileFunction(func, 60, monitor);
    if (result.decompileCompleted()) {
      File out = new File(System.getProperty("ghidra.project.dir"), "decompile_result.c");
      try (PrintWriter pw = new PrintWriter(out)) { pw.print(result.getDecompiledFunction().getC()); }
      println("DECOMPILE_OK: " + out.getAbsolutePath());
    } else { println("DECOMPILE_FAILED: " + result.getErrorMessage()); }
    di.dispose();
  }
}
`);

  const cmdArgs = [projectDir, args.project_name,
    "-scriptPath", path.dirname(tmpScript),
    "-postScript", path.basename(tmpScript),
    "-scriptlog", path.join(projectDir, "decompile_tmp.log"),
    "-Dghidra.project.dir=" + projectDir,
  ];

  const result = await runProcess(analyzeHeadless, cmdArgs, undefined, 120000);
  fs.unlinkSync(tmpScript);

  const outFile = path.join(projectDir, "decompile_result.c");
  let cCode = "";
  if (fs.existsSync(outFile)) {
    cCode = fs.readFileSync(outFile, "utf8");
    fs.unlinkSync(outFile);
  }

  return {
    success: result.success && cCode.length > 0,
    address: args.function_address,
    c_code: cCode,
    error: cCode ? null : "Decompilation failed or function not found",
  };
}

async function handleGhidraExportSymbols(args: { project_name: string }): Promise<object> {
  const projectDir = path.join(WORKSPACE_ROOT, args.project_name, "ghidra-project");
  const functionsFile = path.join(projectDir, "functions.json");
  if (!fs.existsSync(functionsFile)) {
    throw new Error(`No functions.json found. Run ghidra_analyze first for project: ${args.project_name}`);
  }
  const data = JSON.parse(fs.readFileSync(functionsFile, "utf8"));
  return data;
}

async function handleIlspyDecompile(args: {
  assembly_path: string;
  output_dir: string;
  type_filter?: string;
}): Promise<object> {
  const assemblyPath = assertSafePath(args.assembly_path);
  const outputDir = assertSafePath(args.output_dir);
  if (!fs.existsSync(assemblyPath)) throw new Error(`Assembly not found: ${assemblyPath}`);
  fs.mkdirSync(outputDir, { recursive: true });

  const cmdArgs = [assemblyPath, "-p", "-o", outputDir, "--nested-directories"];
  if (args.type_filter) cmdArgs.push("--type", args.type_filter);

  const result = await runProcess("ilspycmd", cmdArgs, undefined, 600000);

  // Count output files
  const csFiles: string[] = [];
  function countFiles(dir: string) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory()) countFiles(full);
      else if (f.endsWith(".cs")) csFiles.push(full);
    }
  }
  if (fs.existsSync(outputDir)) countFiles(outputDir);

  return {
    success: result.success,
    output_dir: outputDir,
    cs_files_count: csFiles.length,
    stderr: result.stderr.slice(0, 2000),
  };
}

async function handleIl2CppDump(args: {
  il2cpp_path: string;
  metadata_path: string;
  output_dir: string;
}): Promise<object> {
  const il2cppPath = assertSafePath(args.il2cpp_path);
  const metadataPath = assertSafePath(args.metadata_path);
  const outputDir = assertSafePath(args.output_dir);
  fs.mkdirSync(outputDir, { recursive: true });

  const dumper = path.join(TOOLS_ROOT, "Il2CppDumper", "Il2CppDumper.exe");
  if (!fs.existsSync(dumper)) throw new Error(`Il2CppDumper not found at ${dumper}. Run setup.ps1.`);

  const result = await runProcess(dumper, [il2cppPath, metadataPath, outputDir], undefined, 300000);

  const dumpCs = path.join(outputDir, "dump.cs");
  const scriptJson = path.join(outputDir, "script.json");

  let typeCount = 0;
  let methodCount = 0;
  if (fs.existsSync(dumpCs)) {
    const content = fs.readFileSync(dumpCs, "utf8");
    typeCount = (content.match(/^(class|struct|interface|enum)\s/gm) ?? []).length;
    methodCount = (content.match(/\/\/ RVA:/gm) ?? []).length;
  }

  return {
    success: result.success && fs.existsSync(dumpCs),
    output_dir: outputDir,
    dump_cs: dumpCs,
    script_json: scriptJson,
    script_json_exists: fs.existsSync(scriptJson),
    type_count: typeCount,
    method_count: methodCount,
    next_step: fs.existsSync(scriptJson)
      ? "Import script.json into Ghidra using ImportIl2CppSymbols script"
      : "script.json not generated — check Il2CppDumper output",
  };
}

async function handleRepakExtract(args: {
  pak_path: string;
  output_dir: string;
  aes_key?: string;
}): Promise<object> {
  const pakPath = assertSafePath(args.pak_path);
  const outputDir = assertSafePath(args.output_dir);
  fs.mkdirSync(outputDir, { recursive: true });

  const repak = path.join(TOOLS_ROOT, "repak", "repak.exe");
  if (!fs.existsSync(repak)) throw new Error(`repak not found at ${repak}. Run setup.ps1.`);

  const cmdArgs = ["unpack", "--output", outputDir];
  if (args.aes_key) cmdArgs.push("--aes-key", args.aes_key);
  cmdArgs.push(pakPath);

  const result = await runProcess(repak, cmdArgs, undefined, 600000);

  let fileCount = 0;
  function countExtracted(dir: string) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory()) countExtracted(full);
      else fileCount++;
    }
  }
  if (fs.existsSync(outputDir)) countExtracted(outputDir);

  return {
    success: result.success,
    output_dir: outputDir,
    files_extracted: fileCount,
    stderr: result.stderr.slice(0, 1000),
    encrypted_error: result.stderr.includes("encrypt") || result.stderr.includes("AES"),
  };
}

async function handleGdreExtract(args: { pck_path: string; output_dir: string }): Promise<object> {
  const pckPath = assertSafePath(args.pck_path);
  const outputDir = assertSafePath(args.output_dir);
  fs.mkdirSync(outputDir, { recursive: true });

  const gdre = path.join(TOOLS_ROOT, "gdre", "gdre.exe");
  if (!fs.existsSync(gdre)) throw new Error(`gdre not found at ${gdre}. Run setup.ps1.`);

  const result = await runProcess(
    gdre, ["--headless", `--recover=${pckPath}`, `--output-dir=${outputDir}`],
    undefined, 600000
  );

  let gdFiles = 0, sceneFiles = 0, totalFiles = 0;
  function countGodot(dir: string) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory()) { countGodot(full); continue; }
      totalFiles++;
      if (f.endsWith(".gd")) gdFiles++;
      if (f.endsWith(".tscn") || f.endsWith(".scn")) sceneFiles++;
    }
  }
  if (fs.existsSync(outputDir)) countGodot(outputDir);

  return {
    success: result.success,
    output_dir: outputDir,
    total_files: totalFiles,
    gdscript_files: gdFiles,
    scene_files: sceneFiles,
    gdscript_recovered: gdFiles > 0,
  };
}

async function handleUabeaExtract(args: { bundle_path: string; output_dir: string }): Promise<object> {
  const bundlePath = assertSafePath(args.bundle_path);
  const outputDir = assertSafePath(args.output_dir);
  fs.mkdirSync(outputDir, { recursive: true });

  const uabea = path.join(TOOLS_ROOT, "UABEA", "UABEAvaloniaCli.exe");
  if (!fs.existsSync(uabea)) throw new Error(`UABEA not found at ${uabea}. Run setup.ps1.`);

  const result = await runProcess(uabea, ["extract", bundlePath, outputDir], undefined, 300000);

  return {
    success: result.success,
    output_dir: outputDir,
    stdout: result.stdout.slice(0, 2000),
  };
}

async function handleQuickbmsExtract(args: {
  bms_script: string;
  archive_path: string;
  output_dir: string;
}): Promise<object> {
  const archivePath = assertSafePath(args.archive_path);
  const outputDir = assertSafePath(args.output_dir);
  fs.mkdirSync(outputDir, { recursive: true });

  const quickbms = path.join(TOOLS_ROOT, "quickbms", "quickbms.exe");
  if (!fs.existsSync(quickbms)) throw new Error(`quickbms not found at ${quickbms}. Run setup.ps1.`);

  // Handle inline script vs file path
  let scriptPath = args.bms_script;
  let tempScript = false;
  if (!args.bms_script.endsWith(".bms") && !fs.existsSync(args.bms_script)) {
    // Treat as inline script content
    scriptPath = path.join(os.tmpdir(), `tmp_${Date.now()}.bms`);
    fs.writeFileSync(scriptPath, args.bms_script);
    tempScript = true;
  }

  const result = await runProcess(
    quickbms, ["-o", "-Q", scriptPath, archivePath, outputDir],
    undefined, 600000
  );

  if (tempScript) fs.unlinkSync(scriptPath);

  let fileCount = 0;
  function count(dir: string) {
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      if (fs.statSync(full).isDirectory()) count(full); else fileCount++;
    }
  }
  if (fs.existsSync(outputDir)) count(outputDir);

  return {
    success: result.success,
    output_dir: outputDir,
    files_extracted: fileCount,
    stdout: result.stdout.slice(0, 2000),
    stderr: result.stderr.slice(0, 1000),
  };
}

async function handlePefileAnalyze(args: { binary_path: string }): Promise<object> {
  const binaryPath = assertSafePath(args.binary_path);
  const script = path.join(
    path.dirname(new URL(import.meta.url).pathname),
    "..", "..", "..", "tools", "python", "pefile_analyzer.py"
  );
  const result = await runProcess("python", [script, binaryPath], undefined, 30000);
  try {
    return JSON.parse(result.stdout);
  } catch {
    return { success: false, error: result.stderr || result.stdout };
  }
}

async function handleStringsExtract(args: {
  binary_path: string;
  min_length?: number;
  encoding?: string;
}): Promise<object> {
  const binaryPath = assertSafePath(args.binary_path);
  const minLen = args.min_length ?? 6;
  const encoding = args.encoding ?? "both";

  // Use Python for cross-platform string extraction with unicode support
  const pyScript = `
import sys, struct, json, re
path = sys.argv[1]
min_len = int(sys.argv[2])
enc = sys.argv[3]
results = []
with open(path, 'rb') as f:
    data = f.read()
if enc in ('ascii', 'both'):
    for m in re.finditer(rb'[ -~]{' + str(min_len).encode() + rb',}', data):
        results.append({'offset': hex(m.start()), 'value': m.group().decode('ascii', errors='replace'), 'encoding': 'ascii'})
if enc in ('unicode', 'both'):
    try:
        decoded = data.decode('utf-16-le', errors='ignore')
        for m in re.finditer(r'[ -~]{' + str(min_len) + r',}', decoded):
            results.append({'offset': hex(m.start() * 2), 'value': m.group(), 'encoding': 'unicode'})
    except: pass
results.sort(key=lambda x: len(x['value']), reverse=True)
print(json.dumps({'total': len(results), 'strings': results[:5000]}))
`;
  const tmpPy = path.join(os.tmpdir(), `strings_${Date.now()}.py`);
  fs.writeFileSync(tmpPy, pyScript);
  const result = await runProcess("python", [tmpPy, binaryPath, String(minLen), encoding], undefined, 60000);
  fs.unlinkSync(tmpPy);

  try {
    return JSON.parse(result.stdout);
  } catch {
    return { success: false, error: result.stderr };
  }
}

async function handleRadare2Command(args: { binary_path: string; commands: string[] }): Promise<object> {
  const binaryPath = assertSafePath(args.binary_path);
  const results: Record<string, unknown> = {};

  for (const cmd of args.commands) {
    const jsonCmd = cmd.endsWith("j") ? cmd : cmd + "j";
    const result = await runProcess(
      "r2", ["-q", "-c", jsonCmd, binaryPath], undefined, 30000
    );
    try {
      results[cmd] = JSON.parse(result.stdout);
    } catch {
      results[cmd] = result.stdout.trim();
    }
  }

  return results;
}

async function handleDetectEngine(args: { path: string }): Promise<object> {
  const targetPath = assertSafePath(args.path);

  const indicators: string[] = [];
  let engine = "unknown";
  let confidence = "low";

  const checkFiles = fs.existsSync(targetPath) && fs.statSync(targetPath).isDirectory()
    ? fs.readdirSync(targetPath)
    : [path.basename(targetPath)];

  const fileStr = checkFiles.join(" ").toLowerCase();

  // Unity IL2CPP
  if (checkFiles.some(f => f === "GameAssembly.dll") &&
      checkFiles.some(f => f === "global-metadata.dat")) {
    engine = "unity-il2cpp"; confidence = "high";
    indicators.push("GameAssembly.dll + global-metadata.dat present");
  }
  // Unity Mono
  else if (checkFiles.some(f => f === "Assembly-CSharp.dll")) {
    engine = "unity-mono"; confidence = "high";
    indicators.push("Assembly-CSharp.dll present");
  }
  // Godot
  else if (checkFiles.some(f => f.endsWith(".pck"))) {
    engine = "godot"; confidence = "medium";
    indicators.push(".pck file present");
  }
  // Unreal
  else if (fileStr.includes(".uasset") || fileStr.includes(".pak") ||
           checkFiles.some(f => f.match(/.*-WindowsNoEditor.*/))) {
    engine = "unreal"; confidence = "medium";
    indicators.push("UE asset/pak files detected");
  }

  // String-based detection for executables
  if (engine === "unknown" && fs.existsSync(targetPath) && fs.statSync(targetPath).isFile()) {
    const head = Buffer.alloc(1024 * 1024);
    const fd = fs.openSync(targetPath, "r");
    const bytesRead = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    const content = head.slice(0, bytesRead).toString("latin1");

    if (content.includes("UnrealEngine") || content.includes("UE4") || content.includes("/Script/")) {
      engine = "unreal"; confidence = "medium"; indicators.push("UE strings in binary");
    } else if (content.includes("Unity") || content.includes("UNITY")) {
      engine = "unity"; confidence = "medium"; indicators.push("Unity strings in binary");
    } else if (content.includes("Godot")) {
      engine = "godot"; confidence = "medium"; indicators.push("Godot string in binary");
    } else if (content.includes("BlackSpace") || content.includes("Pearl Abyss") ||
               content.includes(".pac")) {
      engine = "blackspace"; confidence = "medium"; indicators.push("BlackSpace/Pearl Abyss strings");
    }
  }

  return { engine, confidence, indicators, path: targetPath };
}

// ── Tool definitions ──────────────────────────────────────────────────────────

const tools: Tool[] = [
  { name: "ghidra_analyze", description: "Run Ghidra headless analysis on a binary. Creates or reopens a Ghidra project, runs full analysis, and executes post-analysis scripts (ExportFunctions, ExportStrings, FindVTables, etc.). First run on large binaries takes 20-40 minutes.", inputSchema: { type: "object", properties: { binary_path: { type: "string" }, project_name: { type: "string" }, scripts: { type: "array", items: { type: "string" }, description: "Ghidra script names, e.g. ['ExportFunctions', 'ExportStrings', 'FindVTables', 'ExportDecompiledC', 'ImportIl2CppSymbols', 'AnalyzeUnrealClasses']" } }, required: ["binary_path", "project_name"] } },
  { name: "ghidra_decompile_function", description: "Decompile a specific function by address to C pseudocode using Ghidra's decompiler.", inputSchema: { type: "object", properties: { project_name: { type: "string" }, function_address: { type: "string", description: "Hex address, e.g. 0x140012345" } }, required: ["project_name", "function_address"] } },
  { name: "ghidra_export_symbols", description: "Retrieve the functions.json exported by a previous Ghidra analysis run.", inputSchema: { type: "object", properties: { project_name: { type: "string" } }, required: ["project_name"] } },
  { name: "ilspy_decompile", description: "Decompile a .NET assembly to C# source using ILSpy CLI. Produces full C# project output. Use for Unity Mono assemblies and Godot C# assemblies.", inputSchema: { type: "object", properties: { assembly_path: { type: "string" }, output_dir: { type: "string" }, type_filter: { type: "string" } }, required: ["assembly_path", "output_dir"] } },
  { name: "il2cpp_dump", description: "Run Il2CppDumper on a Unity IL2CPP binary (GameAssembly.dll) and global-metadata.dat. Produces dump.cs (C# stubs with RVA offsets) and script.json (for Ghidra symbol import).", inputSchema: { type: "object", properties: { il2cpp_path: { type: "string" }, metadata_path: { type: "string" }, output_dir: { type: "string" } }, required: ["il2cpp_path", "metadata_path", "output_dir"] } },
  { name: "repak_extract", description: "Extract Unreal Engine .pak file using repak. Supports AES-encrypted paks.", inputSchema: { type: "object", properties: { pak_path: { type: "string" }, output_dir: { type: "string" }, aes_key: { type: "string" } }, required: ["pak_path", "output_dir"] } },
  { name: "gdre_extract", description: "Extract a Godot .pck archive and recover GDScript source files using Godot RE Tools.", inputSchema: { type: "object", properties: { pck_path: { type: "string" }, output_dir: { type: "string" } }, required: ["pck_path", "output_dir"] } },
  { name: "uabea_extract", description: "Extract a Unity AssetBundle or .assets file using UABEA CLI.", inputSchema: { type: "object", properties: { bundle_path: { type: "string" }, output_dir: { type: "string" } }, required: ["bundle_path", "output_dir"] } },
  { name: "quickbms_extract", description: "Extract a custom archive using a QuickBMS script. The bms_script can be a file path or inline BMS script content.", inputSchema: { type: "object", properties: { bms_script: { type: "string" }, archive_path: { type: "string" }, output_dir: { type: "string" } }, required: ["bms_script", "archive_path", "output_dir"] } },
  { name: "pefile_analyze", description: "Analyze a Windows PE binary: architecture, headers, imports, exports, sections, resources. Fast triage without Ghidra.", inputSchema: { type: "object", properties: { binary_path: { type: "string" } }, required: ["binary_path"] } },
  { name: "strings_extract", description: "Extract printable ASCII and/or Unicode strings from a binary file.", inputSchema: { type: "object", properties: { binary_path: { type: "string" }, min_length: { type: "number" }, encoding: { type: "string", enum: ["ascii", "unicode", "both"] } }, required: ["binary_path"] } },
  { name: "radare2_command", description: "Run radare2 commands on a binary. Commands are run with -j flag for JSON output. E.g. ['aaa', 'aflj'] = analyze all + list functions as JSON.", inputSchema: { type: "object", properties: { binary_path: { type: "string" }, commands: { type: "array", items: { type: "string" } } }, required: ["binary_path", "commands"] } },
  { name: "detect_engine", description: "Detect which game engine a binary or directory belongs to. Checks file signatures, known filenames, and binary strings.", inputSchema: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
];

// ── Server setup ──────────────────────────────────────────────────────────────

const server = new Server(
  { name: "game-tools-mcp", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;

  try {
    let result: object;
    switch (name) {
      case "ghidra_analyze":           result = await handleGhidraAnalyze(args as any); break;
      case "ghidra_decompile_function": result = await handleGhidraDecompileFunction(args as any); break;
      case "ghidra_export_symbols":    result = await handleGhidraExportSymbols(args as any); break;
      case "ilspy_decompile":          result = await handleIlspyDecompile(args as any); break;
      case "il2cpp_dump":              result = await handleIl2CppDump(args as any); break;
      case "repak_extract":            result = await handleRepakExtract(args as any); break;
      case "gdre_extract":             result = await handleGdreExtract(args as any); break;
      case "uabea_extract":            result = await handleUabeaExtract(args as any); break;
      case "quickbms_extract":         result = await handleQuickbmsExtract(args as any); break;
      case "pefile_analyze":           result = await handlePefileAnalyze(args as any); break;
      case "strings_extract":          result = await handleStringsExtract(args as any); break;
      case "radare2_command":          result = await handleRadare2Command(args as any); break;
      case "detect_engine":            result = await handleDetectEngine(args as any); break;
      default: throw new Error(`Unknown tool: ${name}`);
    }
    return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
  } catch (err: any) {
    return {
      content: [{ type: "text", text: JSON.stringify({ error: err.message }) }],
      isError: true,
    };
  }
});

const transport = new StdioServerTransport();
await server.connect(transport);
