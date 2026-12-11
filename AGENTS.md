# OmniVODs agent instructions

## Local Docker verification

After every change, including documentation edits, run `docker compose up -d --build` from the repository root. Verify that the local OmniVODs container is running and healthy, and leave it running for testing.

## Pushes and releases

Keep work local unless the user explicitly requests a push or publication for the current change. Treat committing, pushing a branch, and publishing a release as separate actions. Authorization for one release expires with that release.

Pushing a version tag triggers the Docker publishing workflow. Treat that tag push as publication, even if CI creates the GitHub release and uploads the image automatically.

## Investigating production issues

Use the deployed version, production logs, and affected records to establish which code path ran. If a provider returns different results in production and locally, ask for the smallest read-only check that distinguishes the possible causes. State which findings were reproduced locally and which were verified on production.

## Changing live or VOD matching

Read [the matching guide](docs/vod-matching.md) before changing provider matching, runtime precedence, chapter handover, or duplicate cleanup. Update the guide when those rules change. For a reported regression, exercise the affected sync path with the provider responses and existing record state that triggered it. Run the backend suite with `go test ./...`.
