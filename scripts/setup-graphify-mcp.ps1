# Writes machine-local Graphify MCP configs for Cursor and Claude Code.
# Requires: uv tool install "graphifyy[mcp]" and an existing graphify-out/graph.json
$ErrorActionPreference = "Stop"

$repoRoot = Resolve-Path (Join-Path $PSScriptRoot "..")
$graphPath = Join-Path $repoRoot "graphify-out\graph.json"
$graphUri = ($graphPath -replace "\\", "/")

if (-not (Test-Path $graphPath)) {
  Write-Host "No graph found. Build one first:"
  Write-Host "  graphify extract . --code-only"
  Write-Host "  graphify cluster-only . --no-label"
  exit 1
}

$mcpBody = @{
  mcpServers = @{
    graphify = @{
      command = "graphify-mcp"
      args    = @($graphUri)
    }
  }
} | ConvertTo-Json -Depth 5

$cursorDir = Join-Path $repoRoot ".cursor"
$codexDir = Join-Path $repoRoot ".codex"
New-Item -ItemType Directory -Force -Path $cursorDir | Out-Null
New-Item -ItemType Directory -Force -Path $codexDir | Out-Null
Set-Content -Path (Join-Path $cursorDir "mcp.json") -Value $mcpBody -Encoding utf8
Set-Content -Path (Join-Path $repoRoot ".mcp.json") -Value $mcpBody -Encoding utf8

$codexToml = @"
# Local Graphify MCP (machine-specific path). Regenerate with scripts/setup-graphify-mcp.ps1
[mcp_servers.graphify]
command = "graphify-mcp"
args = ["$graphUri"]
"@
Set-Content -Path (Join-Path $codexDir "config.toml") -Value $codexToml -Encoding utf8

Write-Host "Wrote:"
Write-Host "  .cursor/mcp.json"
Write-Host "  .mcp.json           (Claude Code / generic MCP clients)"
Write-Host "  .codex/config.toml  (Codex local MCP)"
Write-Host ""
Write-Host "Optional CLI alternatives:"
Write-Host "  codex mcp add graphify -- graphify-mcp `"$graphUri`""
Write-Host "  gemini mcp add --transport stdio graphify -- graphify-mcp `"$graphUri`""
Write-Host ""
Write-Host "Reload MCP servers in your agent after this script."
