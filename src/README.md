# Angular source layout

- `core/directives`: application-wide reusable directives.
- `core/constants`: shared limits and configuration constants.
- `core/guards`: route access guards.
- `core/interfaces`: global contracts and shared types.
- `core/pipes`: application-wide reusable pipes.
- `core/providers`: bootstrap configuration and application-level providers.
- `core/services`: singleton clients, stores, repositories, orchestration, and infrastructure.
- `core/services/posts`: post data, drafts, and notification services.
- `core/types` and `core/utils`: shared value types and utility functions.
- `pages`: route-level screens and page-owned code. Login and account enrollment live in `pages/login`; direct messages, profiles, and profile settings live in `pages/messages`, `pages/profile`, and `pages/user-settings`.
- `shared/components`: reusable UI components shared by unrelated pages.
- `shared/layout`: structural application UI such as the root shell.
- `shared/overlay`: shared popover, tooltip, and overlay infrastructure.

Cross-layer TypeScript imports use the `@core`, `@pages`, and `@shared` aliases. Keep page-specific code inside its page directory; promote it to `shared` or `core` only when unrelated pages genuinely share it.
