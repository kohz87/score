package app.score.companion

/** Made up, all of it. */
val MADE_UP_NOTE = """
**Take the small plan now.** It carries ten times today’s visitors, and we can move up in a *minute*.

| Plan | A month | Memory |
| --- | --- | --- |
| Small | $6 | 2 GB |
| Middle | $14 | 4 GB |
| Large | $32 | 8 GB |

## Before we move

- [x] Ask what a backup costs
- [ ] Check if Tokyo is near enough
- [ ] Tell the team about the bill, and that the old server stays on for two more weeks

The date is in [[Release 2.4]], and how it works in [the guide](https://example.org/guide).

## Things to keep in mind

- Mails go out through another program
  - its password is in the safe
- The old address must lead to the new one
- Pictures are 😀 large

1. Copy the pictures
2. Switch the address
3. Look at the start page

> Nothing moves on a Friday.

Write whatever you like here.
""".trim() + "\n"

/** About 5,000 lines with 40 tables. */
fun longNote(): String = buildString {
    repeat(40) { part ->
        append("## Part ${part + 1}\n\n")
        repeat(13) { n ->
            append("A paragraph with **some bold words**, a [[Link $n]] and *a few* more, about as long as people write.\n\n")
            append("- [ ] Look at number $n\n- [x] Done with number $n\n- A point about it\n  - and one below it\n\n")
            append("Another short line.\nAnd `one` more.\n\n")
        }
        append("| Plan | A month | Memory |\n| --- | --- | --- |\n| Small | 6 | 2 GB |\n| Large | 32 | 8 GB |\n\n")
    }
}