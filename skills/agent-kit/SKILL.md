---
name: agent-kit
description: Agent Kit으로 공통 에이전트 자원을 등록하고 원하는 클라이언트에 복제·적용하거나 적용 현황을 조회한다. Use for registering shared skills, instructions, agents or MCP definitions, distributing them to selected AI clients, and inspecting their installed state.
---

# Agent Kit

Use the installed CLI through `scripts/agent-kit.mjs` beside this skill. Run it
with Node.js and an absolute script path; it works outside the Agent Kit checkout.
Start with `help` when an option is uncertain. Do not require the user to operate
the GUI or enter internal Kit paths.

The installer automatically registers this management skill in each supported
local discovery path. Apps and CLIs sharing that path use the same registration.
Client and scope selection below applies to the user's resources, not to installing
this management skill. Claude Chat/Cowork account skills use a separate channel;
local registration does not establish account availability or runtime execution.

Logical tool scopes provided by the CLI: `agent-kit.resource.register`,
`agent-kit.resource.apply`, and `agent-kit.resource.status`. This skill does not
own MCP connections or an agent runtime.

## Register a common resource

For an explicitly selected skill folder:

```sh
node <skill-root>/scripts/agent-kit.mjs register --kind skills --source <absolute-folder> --asset <stable-id>
```

`SKILL.md` and supporting files are copied into the common Kit. The original is
preserved. Instructions use `--kind instructions --source <file>`. Typed Agent,
MCP and other definitions use `register --definition <json-file>`; keep logical
dependencies and credential references intact. Existing native formats can be
inspected with `discover` / `catalog` and registered with `import`; do not pretend
that an unverified native format is portable.

When asked to create a new resource, prepare its content in a temporary working
folder and register it with the same command. The user does not need to create
Kit directories, choose internal paths or edit a Manifest manually.

Derive a readable stable ID from the supplied resource and report it. If no Kit
exists and the user asked to create/register a resource, run `init` and continue.
Do not initialize a Kit for a status query. A duplicate ID needs an update or a
different ID; do not overwrite it or retry with broader scope.

## Apply or copy to clients

```sh
node <skill-root>/scripts/agent-kit.mjs apply --assets <id> --client <client-id> --dry-run
node <skill-root>/scripts/agent-kit.mjs apply --assets <id> --client <client-id>
```

Use exactly the requested clients and asset IDs. Global application is the
default; `--project <directory> --project-name <name>` selects that project's
registered resources. Client IDs, surfaces and verified support come from the
CLI catalog/plan. The service converts, backs up, validates and records changes.
Do not copy files directly or edit ownership records or client settings by hand.

Client updates are checked automatically. If a dry run is blocked only because
the installed build is not yet verified, wait for `compatibility --check --client
<client-id> --capabilities <kind>-<global|project>` and create a fresh plan. This
runs bounded verification and activates only passing features; the user does not
need to request verification separately. Normal `apply` waits for these checks
itself. `compatibility` and `status` are read-only. A failed verification or an
unverified restoration remains blocked; report its recorded reason rather than
editing client definitions or claiming support from a version string.

If the requested resource/client is excluded by the Manifest target selection,
use `select --assets <id> --client <client-id> --dry-run` and then the same command
without `--dry-run` to record the user's chosen destination before applying.
It preserves other resources and clients. An explicitly disabled destination is
shown in this plan; confirm a reversal if the user's request did not authorize it.
Target selection does not override capability, credential or tool policy denial.

When the user has authorized applying, continue through a valid plan without
asking again for the same action. Surface conflicts, unsupported capabilities
and effects on additional resources/readers when a new decision is needed.
For scoped prerequisites use `--observe-prerequisites`; provider discovery also
requires the user's authorization and `--discover-providers`. Do not bypass a
blocked plan or claim that partial success applied every client. Existing
`saved-plans`, `resume`, `history`, `rollback` and `recover` handle advanced work.

## Inspect status

```sh
node <skill-root>/scripts/agent-kit.mjs status
node <skill-root>/scripts/agent-kit.mjs status --asset <id> --client <client-id>
```

Report the common resource ID, requested client/scope, applied/pending/blocked
state and an actionable reason. File/configuration agreement is separate from
native discovery and actual model execution. Do not turn a status request into
an apply, provider call or credential change.

Only the bootstrap installer (`setup`) updates this management skill. Preserve
unmanaged shared skills, external links, existing credentials and user settings.
