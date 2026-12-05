# Users

The library owns the user. A caller cannot read, write, search, dream, or compact until it has named one. There is no ambient user, no process-wide user, and no query that returns rows from two users.

This is a separate system because the rest of the library is meaningless without that boundary. Files, history, search, todos, recaps, and the one-pager are all partitions of one user. They do not each invent their own notion of who the user is.

## What a user is

One row in `mmo_user`.

| Field | Who writes it | Notes |
| --- | --- | --- |
| `id` | The application, at create | Stable. We do not generate a second id. The application already has one. |
| `name` | The application | Part of the identity block. Not inferred. |
| `timezone` | The application | Part of the identity block. Stored as an IANA name, not an offset. An offset goes stale. |
| `email` | The application | Part of the identity block. The context image called it the account email. It is optional. A user with no email is valid. |

Identity is the small block from the Instinct context image: name, timezone, account email. Dreaming does not invent or rewrite it. A model never fills these fields in. If the application has not set them, the context packet carries them empty.

The one-pager is not on this row. It is a generated cache. See [profile](profile.md).

## Public operations

```ts
await memory.users.create({ id, name, timezone, email })
await memory.users.get(id)
await memory.users.delete(id)

const user = memory.for(userId)
```

`create` fails with `user_exists` if the id is already there. It does not upsert. An upsert would let a buggy caller wipe the identity block.

`get` fails with `unknown_user` if the id is not there. It does not return null. Callers branch on the error code.

`delete` erases the user: every file revision, commit, head pointer, session and transcript, todo, profile, vector, and decision row, then the user row, in one transaction. It fails with `unknown_user` if the id is not there. It is how an application honors a request to forget a person. Afterwards the id can be created again, and it starts empty.

`for(userId)` checks the row exists, then returns the scoped handle. Every method on that handle closes over the id. There is no method that accepts a second user id. A caller who wants another user calls `for` again.

`profile.setIdentity` is the update path for name, timezone, and email after create. It writes this same row. The profile module does not own a second copy. See [profile](profile.md).

## What it refuses

- A call with no user id.
- A `for` on an id that was never created.
- A search, list, or log that is not already bound to one user.
- Deleting a user in the first version. Deleting is a cascade across history, and it is not designed yet. Until it is, the row stays.

## How it connects

Every other system takes the user id from the scoped handle. None of them look up "the current user" from anywhere else.

The context packet's first block is this row, unchanged. See [context](context.md).

## Invariants

- Two users cannot share a file id, a commit, a todo, a recap, or an embedding. Ids are unique per user, not globally, except `mmo_user.id`, which the application guarantees.
- A test that inserts a row for user A and reads it as user B is a failed test.
- Identity fields change only through `users.create` and `profile.setIdentity`.
