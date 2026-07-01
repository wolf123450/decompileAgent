import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import Database from "better-sqlite3";
import * as path from "path";
import * as fs from "fs";

// ── Database setup ────────────────────────────────────────────────────────────

const DB_PATH = process.env.KNOWLEDGE_DB ?? "D:\\Projects\\decompileAgent\\knowledge\\knowledge.db";
fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });

const db = new Database(DB_PATH);

// Schema
db.exec(`
  CREATE TABLE IF NOT EXISTS games (
    slug TEXT PRIMARY KEY,
    engine TEXT,
    engine_version TEXT,
    scripting_backend TEXT,
    anti_tamper TEXT,
    notes TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS symbols (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_slug TEXT NOT NULL,
    address TEXT NOT NULL,
    name TEXT NOT NULL,
    type TEXT DEFAULT 'function',
    confidence TEXT DEFAULT 'medium',
    source TEXT,
    signature TEXT,
    notes TEXT,
    game_version TEXT,
    session_date TEXT,
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(game_slug, address),
    FOREIGN KEY(game_slug) REFERENCES games(slug)
  );

  CREATE TABLE IF NOT EXISTS classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_slug TEXT NOT NULL,
    class_name TEXT NOT NULL,
    namespace TEXT,
    base_class TEXT,
    assembly TEXT,
    il2cpp_offset TEXT,
    notes TEXT,
    UNIQUE(game_slug, class_name),
    FOREIGN KEY(game_slug) REFERENCES games(slug)
  );

  CREATE TABLE IF NOT EXISTS class_methods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    class_id INTEGER NOT NULL,
    method_name TEXT NOT NULL,
    signature TEXT,
    address TEXT,
    is_virtual INTEGER DEFAULT 0,
    vtable_slot INTEGER,
    is_hook_point INTEGER DEFAULT 0,
    hook_type TEXT,
    notes TEXT,
    FOREIGN KEY(class_id) REFERENCES classes(id)
  );

  CREATE TABLE IF NOT EXISTS vtables (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_slug TEXT NOT NULL,
    class_name TEXT NOT NULL,
    vtable_address TEXT NOT NULL,
    slot_count INTEGER,
    UNIQUE(game_slug, vtable_address),
    FOREIGN KEY(game_slug) REFERENCES games(slug)
  );

  CREATE TABLE IF NOT EXISTS vtable_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    vtable_id INTEGER NOT NULL,
    slot_index INTEGER NOT NULL,
    function_address TEXT,
    function_name TEXT,
    FOREIGN KEY(vtable_id) REFERENCES vtables(id)
  );

  CREATE TABLE IF NOT EXISTS file_formats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_slug TEXT,
    engine TEXT,
    extension TEXT,
    magic_bytes TEXT,
    description TEXT,
    status TEXT DEFAULT 'unknown',
    bms_script TEXT,
    notes TEXT,
    FOREIGN KEY(game_slug) REFERENCES games(slug)
  );

  CREATE TABLE IF NOT EXISTS mod_patterns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    engine TEXT NOT NULL,
    pattern_name TEXT NOT NULL,
    description TEXT,
    framework TEXT,
    code_template TEXT,
    notes TEXT,
    UNIQUE(engine, pattern_name)
  );

  CREATE TABLE IF NOT EXISTS session_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_slug TEXT,
    session_date TEXT,
    persona TEXT,
    summary TEXT,
    symbols_added INTEGER DEFAULT 0,
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_symbols_game ON symbols(game_slug);
  CREATE INDEX IF NOT EXISTS idx_symbols_name ON symbols(name);
  CREATE INDEX IF NOT EXISTS idx_classes_game ON classes(game_slug);
`);

// ── Handlers ──────────────────────────────────────────────────────────────────

function handleGetGame(args: { slug: string }): object {
  const game = db.prepare("SELECT * FROM games WHERE slug = ?").get(args.slug);
  if (!game) return { found: false, slug: args.slug };

  const symbolCount = (db.prepare("SELECT COUNT(*) as c FROM symbols WHERE game_slug = ?").get(args.slug) as any).c;
  const classCount = (db.prepare("SELECT COUNT(*) as c FROM classes WHERE game_slug = ?").get(args.slug) as any).c;
  const hookPoints = db.prepare(
    "SELECT cm.*, c.class_name FROM class_methods cm JOIN classes c ON cm.class_id = c.id WHERE c.game_slug = ? AND cm.is_hook_point = 1"
  ).all(args.slug);
  const sessions = db.prepare("SELECT * FROM session_log WHERE game_slug = ? ORDER BY created_at DESC LIMIT 5").all(args.slug);

  return { ...game, symbol_count: symbolCount, class_count: classCount, hook_points: hookPoints, recent_sessions: sessions };
}

function handleAddSymbol(args: {
  slug: string;
  address: string;
  name: string;
  type?: string;
  confidence: string;
  source: string;
  signature?: string;
  notes?: string;
  game_version?: string;
}): object {
  // Ensure game exists
  db.prepare("INSERT OR IGNORE INTO games (slug) VALUES (?)").run(args.slug);

  const existing = db.prepare("SELECT * FROM symbols WHERE game_slug = ? AND address = ?").get(args.slug, args.address);

  if (existing) {
    const existingTyped = existing as any;
    // Conflict resolution: higher confidence wins
    const confidenceRank: Record<string, number> = { high: 3, medium: 2, low: 1 };
    const newRank = confidenceRank[args.confidence] ?? 1;
    const existingRank = confidenceRank[existingTyped.confidence] ?? 1;

    if (newRank >= existingRank) {
      const conflictNote = existingTyped.name !== args.name
        ? `[CONFLICT] Previously: "${existingTyped.name}" (${existingTyped.confidence}/${existingTyped.source}). Overridden.`
        : "";
      const combinedNotes = [conflictNote, args.notes].filter(Boolean).join(" ");

      db.prepare(`
        UPDATE symbols SET name=?, type=?, confidence=?, source=?, signature=?, notes=?,
          game_version=?, session_date=date('now')
        WHERE game_slug=? AND address=?
      `).run(args.name, args.type ?? "function", args.confidence, args.source,
             args.signature ?? null, combinedNotes, args.game_version ?? null,
             args.slug, args.address);

      return { action: "updated", address: args.address, previous_name: existingTyped.name, new_name: args.name, conflict: existingTyped.name !== args.name };
    } else {
      return { action: "skipped", reason: "existing entry has higher confidence", existing: existingTyped };
    }
  } else {
    db.prepare(`
      INSERT INTO symbols (game_slug, address, name, type, confidence, source, signature, notes, game_version, session_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, date('now'))
    `).run(args.slug, args.address, args.name, args.type ?? "function",
           args.confidence, args.source, args.signature ?? null,
           args.notes ?? null, args.game_version ?? null);

    return { action: "inserted", address: args.address, name: args.name };
  }
}

function handleBulkAddSymbols(args: { slug: string; symbols: any[] }): object {
  db.prepare("INSERT OR IGNORE INTO games (slug) VALUES (?)").run(args.slug);

  let inserted = 0, updated = 0, skipped = 0;
  const insertMany = db.transaction((symbols: any[]) => {
    for (const sym of symbols) {
      const result = handleAddSymbol({ slug: args.slug, ...sym }) as any;
      if (result.action === "inserted") inserted++;
      else if (result.action === "updated") updated++;
      else skipped++;
    }
  });
  insertMany(args.symbols);

  return { inserted, updated, skipped, total: args.symbols.length };
}

function handleSearchSymbols(args: { slug: string; query: string; limit?: number }): object {
  const limit = args.limit ?? 50;
  const q = `%${args.query}%`;
  const results = db.prepare(`
    SELECT * FROM symbols
    WHERE game_slug = ? AND (name LIKE ? OR notes LIKE ? OR signature LIKE ?)
    ORDER BY
      CASE confidence WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
      CASE WHEN name LIKE ? THEN 0 ELSE 1 END
    LIMIT ?
  `).all(args.slug, q, q, q, `%${args.query}%`, limit);

  return { query: args.query, count: (results as any[]).length, symbols: results };
}

function handleAddClass(args: {
  slug: string;
  class_name: string;
  namespace?: string;
  base_class?: string;
  assembly?: string;
  il2cpp_offset?: string;
  notes?: string;
  methods?: Array<{
    name: string;
    signature?: string;
    address?: string;
    is_virtual?: boolean;
    vtable_slot?: number;
    is_hook_point?: boolean;
    hook_type?: string;
    notes?: string;
  }>;
}): object {
  db.prepare("INSERT OR IGNORE INTO games (slug) VALUES (?)").run(args.slug);

  db.prepare(`
    INSERT INTO classes (game_slug, class_name, namespace, base_class, assembly, il2cpp_offset, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(game_slug, class_name) DO UPDATE SET
      namespace=excluded.namespace, base_class=excluded.base_class,
      assembly=excluded.assembly, il2cpp_offset=excluded.il2cpp_offset,
      notes=excluded.notes
  `).run(args.slug, args.class_name, args.namespace ?? null, args.base_class ?? null,
         args.assembly ?? null, args.il2cpp_offset ?? null, args.notes ?? null);

  const classRow = db.prepare("SELECT id FROM classes WHERE game_slug=? AND class_name=?").get(args.slug, args.class_name) as any;
  let methodsAdded = 0;

  if (args.methods && classRow) {
    for (const m of args.methods) {
      db.prepare(`
        INSERT OR REPLACE INTO class_methods (class_id, method_name, signature, address, is_virtual, vtable_slot, is_hook_point, hook_type, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(classRow.id, m.name, m.signature ?? null, m.address ?? null,
             m.is_virtual ? 1 : 0, m.vtable_slot ?? null,
             m.is_hook_point ? 1 : 0, m.hook_type ?? null, m.notes ?? null);
      methodsAdded++;
    }
  }

  return { action: "upserted", class_name: args.class_name, methods_added: methodsAdded };
}

function handleListGames(): object {
  const games = db.prepare(`
    SELECT g.*,
      (SELECT COUNT(*) FROM symbols s WHERE s.game_slug = g.slug) as symbol_count,
      (SELECT COUNT(*) FROM classes c WHERE c.game_slug = g.slug) as class_count
    FROM games g ORDER BY g.updated_at DESC
  `).all();
  return { count: (games as any[]).length, games };
}

function handleGetModPatterns(args: { engine: string }): object {
  const patterns = db.prepare("SELECT * FROM mod_patterns WHERE engine = ? OR engine = 'all'").all(args.engine);
  return { engine: args.engine, count: (patterns as any[]).length, patterns };
}

function handleSaveNotes(args: {
  slug: string;
  notes: string;
  persona?: string;
  symbols_added?: number;
}): object {
  db.prepare("INSERT OR IGNORE INTO games (slug) VALUES (?)").run(args.slug);
  db.prepare(`
    INSERT INTO session_log (game_slug, session_date, persona, summary, symbols_added)
    VALUES (?, date('now'), ?, ?, ?)
  `).run(args.slug, args.persona ?? null, args.notes, args.symbols_added ?? 0);

  return { saved: true, game_slug: args.slug };
}

function handleGetSymbols(args: { slug: string; confidence?: string; limit?: number; offset?: number }): object {
  const limit = args.limit ?? 100;
  const offset = args.offset ?? 0;
  const confidenceFilter = args.confidence ? " AND confidence = ?" : "";
  const params = args.confidence ? [args.slug, args.confidence, limit, offset] : [args.slug, limit, offset];

  const symbols = db.prepare(
    `SELECT * FROM symbols WHERE game_slug = ?${confidenceFilter} ORDER BY address LIMIT ? OFFSET ?`
  ).all(...params);
  const total = (db.prepare(`SELECT COUNT(*) as c FROM symbols WHERE game_slug = ?${confidenceFilter}`).get(
    ...(args.confidence ? [args.slug, args.confidence] : [args.slug])
  ) as any).c;

  return { total, returned: (symbols as any[]).length, offset, symbols };
}

function handleGetHookPoints(args: { slug: string; engine?: string }): object {
  const hookPoints = db.prepare(`
    SELECT cm.*, c.class_name, c.namespace, c.assembly
    FROM class_methods cm
    JOIN classes c ON cm.class_id = c.id
    WHERE c.game_slug = ? AND cm.is_hook_point = 1
    ORDER BY c.class_name, cm.method_name
  `).all(args.slug);

  return { count: (hookPoints as any[]).length, hook_points: hookPoints };
}

function handleUpdateGame(args: {
  slug: string;
  engine?: string;
  engine_version?: string;
  scripting_backend?: string;
  anti_tamper?: string;
  notes?: string;
}): object {
  db.prepare("INSERT OR IGNORE INTO games (slug) VALUES (?)").run(args.slug);
  const updates = Object.entries(args)
    .filter(([k, v]) => k !== "slug" && v !== undefined)
    .map(([k]) => `${k} = ?`);
  const values = Object.entries(args)
    .filter(([k, v]) => k !== "slug" && v !== undefined)
    .map(([, v]) => v);

  if (updates.length > 0) {
    db.prepare(`UPDATE games SET ${updates.join(", ")}, updated_at=datetime('now') WHERE slug = ?`)
      .run(...values, args.slug);
  }
  return { updated: true, slug: args.slug };
}

// ── Tool definitions ──────────────────────────────────────────────────────────

const tools: Tool[] = [
  { name: "knowledge_get_game", description: "Get overview, symbol count, class count, hook points, and recent sessions for a game.", inputSchema: { type: "object", properties: { slug: { type: "string" } }, required: ["slug"] } },
  { name: "knowledge_update_game", description: "Update or create a game entry with engine, version, scripting backend, and anti-tamper info.", inputSchema: { type: "object", properties: { slug: { type: "string" }, engine: { type: "string" }, engine_version: { type: "string" }, scripting_backend: { type: "string" }, anti_tamper: { type: "string" }, notes: { type: "string" } }, required: ["slug"] } },
  { name: "knowledge_add_symbol", description: "Add or update a single function/data symbol with confidence tracking and conflict resolution.", inputSchema: { type: "object", properties: { slug: { type: "string" }, address: { type: "string" }, name: { type: "string" }, type: { type: "string" }, confidence: { type: "string", enum: ["high", "medium", "low"] }, source: { type: "string" }, signature: { type: "string" }, notes: { type: "string" }, game_version: { type: "string" } }, required: ["slug", "address", "name", "confidence", "source"] } },
  { name: "knowledge_bulk_add_symbols", description: "Add multiple symbols at once. Each symbol object must have address, name, confidence, and source fields.", inputSchema: { type: "object", properties: { slug: { type: "string" }, symbols: { type: "array", items: { type: "object" } } }, required: ["slug", "symbols"] } },
  { name: "knowledge_get_symbols", description: "Retrieve symbols for a game with optional confidence filter and pagination.", inputSchema: { type: "object", properties: { slug: { type: "string" }, confidence: { type: "string", enum: ["high", "medium", "low"] }, limit: { type: "number" }, offset: { type: "number" } }, required: ["slug"] } },
  { name: "knowledge_search_symbols", description: "Fuzzy search symbols by name, notes, or signature for a game.", inputSchema: { type: "object", properties: { slug: { type: "string" }, query: { type: "string" }, limit: { type: "number" } }, required: ["slug", "query"] } },
  { name: "knowledge_add_class", description: "Add or update a class definition with fields, methods, and hook points.", inputSchema: { type: "object", properties: { slug: { type: "string" }, class_name: { type: "string" }, namespace: { type: "string" }, base_class: { type: "string" }, assembly: { type: "string" }, il2cpp_offset: { type: "string" }, notes: { type: "string" }, methods: { type: "array", items: { type: "object" } } }, required: ["slug", "class_name"] } },
  { name: "knowledge_get_hook_points", description: "Get all identified hook points (modding entry points) for a game.", inputSchema: { type: "object", properties: { slug: { type: "string" }, engine: { type: "string" } }, required: ["slug"] } },
  { name: "knowledge_list_games", description: "List all games in the knowledge base with symbol and class counts.", inputSchema: { type: "object", properties: {} } },
  { name: "knowledge_get_mod_patterns", description: "Get known modding patterns and code templates for a specific engine.", inputSchema: { type: "object", properties: { engine: { type: "string", description: "e.g. unity-mono, unity-il2cpp, unreal, godot" } }, required: ["engine"] } },
  { name: "knowledge_save_notes", description: "Save session notes and summary to the session log for a game.", inputSchema: { type: "object", properties: { slug: { type: "string" }, notes: { type: "string" }, persona: { type: "string" }, symbols_added: { type: "number" } }, required: ["slug", "notes"] } },
];

// ── Server setup ──────────────────────────────────────────────────────────────

const server = new Server(
  { name: "knowledge-mcp", version: "1.0.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  try {
    let result: object;
    switch (name) {
      case "knowledge_get_game":       result = handleGetGame(args as any); break;
      case "knowledge_update_game":    result = handleUpdateGame(args as any); break;
      case "knowledge_add_symbol":     result = handleAddSymbol(args as any); break;
      case "knowledge_bulk_add_symbols": result = handleBulkAddSymbols(args as any); break;
      case "knowledge_get_symbols":    result = handleGetSymbols(args as any); break;
      case "knowledge_search_symbols": result = handleSearchSymbols(args as any); break;
      case "knowledge_add_class":      result = handleAddClass(args as any); break;
      case "knowledge_get_hook_points": result = handleGetHookPoints(args as any); break;
      case "knowledge_list_games":     result = handleListGames(); break;
      case "knowledge_get_mod_patterns": result = handleGetModPatterns(args as any); break;
      case "knowledge_save_notes":     result = handleSaveNotes(args as any); break;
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
