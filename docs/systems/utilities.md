# Utilities

Utilities are the pure functions the systems share. They are a module so the package is not one pile of helpers copied into every system, and so a contributor can test them without a database.

They do not import the database port. They do not take an AI SDK model. They do not know what a user is.

| Helper | Used by | What it does |
| --- | --- | --- |
| Markdown render and parse | [files](files.md), [tools](tools.md) | The header shape `id`, `type`, `aliases`, then the fact list, then `[[id]]` links. Parse is the inverse of render. |
| Id slug | [decision](decision.md) | `title` to a file id: lowercase, spaces to hyphens, drop anything else. |
| Ticket parse | [decision](decision.md), [dreaming](dreaming.md) | Model or plugin output into the ticket or dream-operation union, or a typed invalid result. No repair of a bad sector. |
| Score math | [search](search.md) | Lexical tier to a number, cosine, and the weighted combine. Weights that are negative or both zero are `invalid_weights`. |

A system that needs one of these imports `utilities`. It does not reimplement it. A new helper is added here only when a second system needs it. A helper used once stays private in that system.

The package entry does not re-export utilities. They are internal. The public surface stays the calls in [the plan](../plan.md).
