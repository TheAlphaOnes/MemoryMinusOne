# Agent rules

This repository is the Memory Minus One library. Read [docs/rules.md](docs/rules.md) before writing code. Read [docs/project.md](docs/project.md) and the system file for the module you are changing before adding a module or changing the public API. The build order is [docs/plan.md](docs/plan.md).

## Commit after every coherent change

When a change is finished, commit it in the same turn. Do not wait to be asked. Do not push unless the user asked.

A coherent change is one module, one fix, or one documentation pass that belongs together. Do not commit a half-written module, a failing check you have not looked at, or unrelated work bundled into one commit. Do not commit secrets, `.env` files, or dependencies that were not asked for.

Write the commit message as a sentence that says what changed and why. The subject is the change, not the word "update".
