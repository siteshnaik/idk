---
name: ship-check
description: Final quality check for a web project. Use before finishing a build or feature, or when asked if it is ready to ship.
---
1. Run the lint, typecheck, test and build scripts that exist in package.json.
2. Run the web-tester agent on the running app.
3. Run the web-reviewer agent on the branch.
4. Fix confirmed problems, then repeat the checks that failed. Stop after three rounds and record what remains.
5. Report each check as passed, failed or not run. Never report a skipped check as passed.
