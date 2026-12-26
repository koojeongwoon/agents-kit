# Automatic client compatibility v1

An installation enables automatic compatibility checks. The desktop backend
checks installed CLI binaries at startup and every minute. CLI application waits
for missing checks for its selected resource kinds. Read-only CLI status and dry
runs never start a model turn. Closing the desktop pauses its watcher; the next
desktop launch or resource application resumes detection.

Reviewed, versioned recipes in `clients/compatibility/recipes.json` name the
existing five-stage verifiers, capability, scope and resource profile. Only
Codex and Antigravity CLI recipes are declared. Unsupported surfaces and formats
remain closed. Each feature succeeds independently; version strings alone grant
no support. No recipe copies login material or changes permission settings.

The coordinator pins a native executable, verifies its version and SHA-256, runs
the reviewed verifier with existing native authentication, grades all five public
evidence stages and restoration, and checks the installed executable again.
Changed binaries, modified policy/verifier files, failures and unverified cleanup
cannot activate support. A local authenticated receipt binds the complete result
to the client, feature, exact executable, OS/architecture and verifier revision.
CLI and GUI read the same receipts through the client-definition loader. Receipt
changes invalidate reviewed and saved plans. Installation never edits shipped
client definitions to add a machine-specific version.

One cross-process lease serializes native verification. Bounded attempts and
backoff prevent repeated calls for a failed build. Authentication changes allow
an early retry. A failed cleanup or interrupted worker requires recovery rather
than automatically removing unknown files. Passing jobs are cached; new builds
and changed verifier recipes get new identities. Status queries expose concise
states and reasons, never credentials, raw conversations or hidden reasoning.

Tests cover detection, duplicate suppression, partial activation, exact identity,
evidence grading, tampering, expired/interrupted work, retry, read-only status,
saved-plan invalidation and packaged execution. Live acceptance checks use the
same worker and loader as installed operation.
