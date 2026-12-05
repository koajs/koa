# Contributing

Run `npm test` and `npm run lint`. Lean model and live-response checks require [Elan](https://lean-lang.org/install/): `cd tests/proofs && lake build && node application/index.js`.

Proof filenames mirror source modules: `lib/application.js` → `tests/proofs/Application.lean`. Lean proves the model; HTTP checks exercise selected JavaScript cases.
