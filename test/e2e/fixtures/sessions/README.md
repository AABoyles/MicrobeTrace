# Sessions saved by earlier releases

`old-sessions.spec.js` opens each of these (#180). They were saved by the app, not built by a
test, so they hold what each release really wrote. Keep them as they are: a session that no
longer opens is a bug in today's code, not in the file.

| File | Format | Saved by | From |
|---|---|---|---|
| `2019-06-demo-outbreak.microbetrace.gz` | 0 | The 2019 app, June 2019 | The demo session as committed in `abd5569` (`demo/Demo_outbreak_session.microbetrace`), gzipped: 86 nodes, 3655 links, compared by SNPs at a threshold of 16 |
| `v0.8.0.microbetrace.gz` | 1 | v0.8.0 | `input/`, saved with `save-session.js` |
| `format-2.microbetrace.gz` | 2 | `master` after #414 (`8b61a76`), before a release | `input/`, saved with `save-session.js` |

`input/` is a 40-sequence slice of `../seqs.fasta` with its rows of `../nodes.csv` and the links of
`../links.csv` among them (50 nodes with the links' own), so that a saved session stays small.

## Adding a release

When a release ships, save a session with it and add it here, with its row above and its line in
`SESSIONS` in `old-sessions.spec.js`. `save-session.js` says how: build the release in a worktree,
serve it, run the script against it, and gzip the file (`gzip -9 -n`, so the archive holds no
name or time). The script prints the statistics the release showed; they go in `SESSIONS`, and
should match those of the sessions from `input/` before it unless the release meant to change them.
