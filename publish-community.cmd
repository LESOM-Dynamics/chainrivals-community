@echo off
REM One-off: commit the Community docs fix and push it to GitHub (written by Claude).
cd /d "%~dp0"
git add -A -- . ":(exclude)publish-community.cmd"
git commit -q -m "docs: point public docs at this repository" -m "Clone/import instructions now use Isomkevin/chainrivals-community; removed references to the private source repo, the Devpost kit and src/ee; Community-specific LICENSING.md and EDITIONS.md; dropped the internal export script." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" -m "Claude-Session: https://claude.ai/code/session_01V3KJAyiQyG2P8ghfU1kbDn"
git log --oneline -2
git push origin main
echo.
echo ===== PUSH EXIT CODE: %ERRORLEVEL% =====
pause
