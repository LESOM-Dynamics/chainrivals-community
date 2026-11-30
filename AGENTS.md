## graphify

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships. Skills are registered under agent folders (`.claude/`, `.codex/`, `.opencode/`, `.agents/`, `.gemini/`, etc.). Claude Code / Cursor / generic MCP clients can also use `graphify-mcp` against `graphify-out/graph.json` (see `.mcp.json.example` and `scripts/setup-graphify-mcp.ps1`).

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, run `graphify query "<question>"` (or MCP `query_graph`) before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. Read raw files only for lines the graph or an earlier read already located. Use `graphify path "<A>" "<B>"` / `shortest_path` for relationships and `graphify explain "<concept>"` / `get_node` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
- A committed graphify-out/graph.json is rewritten whole on every build, so a large diff to it in a pull request is expected. Do not flag it as churn or suggest skipping the graph rebuild or its hooks.

## Open-core boundary

- `src/ee/**` (Investigator) is closed source, Cloud only. Community code must never import `@/ee/*` (ESLint enforces it); use `src/lib/edition.ts` for edition checks.
- Cloud-only paths are listed in `editions.config.mjs`; add new Investigator routes/migrations there.
- Every Investigator API route starts with `requireInvestigatorAccess(request)`.
- See docs/EDITIONS.md and LICENSING.md.
