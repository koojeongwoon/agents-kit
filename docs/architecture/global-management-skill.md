# Global Agent Kit management skill

Decision (2026-11-08): the primary entry point is a client-neutral management
skill automatically registered in the official local discovery paths without a
client choice. `clients/management-skills/registrations.json` is the reviewed,
versioned discovery registry, bundled into both the CLI and desktop backend.
Registrations are grouped by the resolved target path, so apps and CLIs sharing
a path receive one installation. One packaged skill source supplies all copies:

| Local registration | Readers |
| --- | --- |
| `~/.agents/skills/agent-kit` | Codex CLI, local desktop and IDE; Gemini CLI |
| `~/.claude/skills/agent-kit` | Claude Code CLI and desktop Code local sessions |
| `~/.gemini/config/skills/agent-kit` | Antigravity App, CLI and IDE |

All routes are registered, including for clients not installed yet. Detection is
not required and does not gate future discovery. Sources and the review date are
in the registry. Claude Chat/Cowork account uploads and remote hosts are outside
this local bootstrap; no account operation is implied. No client settings are
edited, and this registry does not add Gemini resource deployment support.

`agent-kit-management.yaml` is the versioned desired asset. The bootstrap
installer owns only this skill's declared files and receipt at each target. Unknown folders,
symlinks and user edits are preserved. Updates check ownership, create an
exclusive backup, write atomically and roll back all changed registrations on failure.
Existing single-path installations are upgraded by adding missing registrations;
unchanged files retain their identity. Status includes all unique registrations,
reports partial or blocked installations, and keeps discovery/runtime unverified.
This narrowly
authorized bootstrap does not grant the GUI permission to mutate other shared
skills or external links.
Normal deployment and rollback also reject this reserved management path; the
management skill cannot replace itself through a regular resource operation.

The skill calls the CLI; the CLI and GUI call the existing application services.
No agent loop, MCP connection owner, credential store or memory engine is added.
The installed launcher records the installed CLI location; packaged desktop
builds include that CLI so the source checkout is not required.

| User operation | Service / interface | Evidence |
| --- | --- | --- |
| Install without client selection | Management skill plan/apply; npm postinstall, `setup`, desktop startup | Installer ownership, collision, rollback and idempotence tests |
| Register a common source | `planRegistration` / `applyRegistration`; `register` | Original preservation, manifest and source preconditions, recovery tests |
| Apply selected resources | Existing deployment service; `apply --assets` | Existing capability, backup, rollback and selected-root tests |
| Record the requested destination | `planTargetSelection` / `applyTargetSelection`; `select --assets` | Existing resource lists and other clients are preserved |
| Inspect applications | `resourceStatus`; `status` | File comparison with unverified runtime reported separately |
| Verify bootstrap | Read-only `/api/management-skill` | Packaged app and API tests |

Registration copies only explicitly selected files/folders into the Kit and
records a common asset in the Manifest. Typed JSON definitions use the same
contract and dependency validation. Existing native discovery/import commands
remain available for client-specific formats. Unsupported conversions remain
blocked. Registering does not apply client files or change Manifest target policy.

Queries do not initialize a Kit. The skill can run the existing explicit `init`
command when creating a user's first resource. Client selection belongs to a
resource application request. Multiple clients retain their existing transaction
and capability boundaries; no successful file comparison implies model use.
