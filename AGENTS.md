# Repository implementation standards

Before implementing or changing application code in this repository, read and apply both project skills:

- [Clean code](.agents/skills/clean-code/SKILL.md)
- [NestJS architecture](.agents/skills/nestjs-clean-architecture/SKILL.md)

Use cohesive NestJS feature modules, injectable providers, and explicit exports. Ordinary services may inject TypeORM repositories directly. Add application ports, domain policies, or query providers when they isolate a real responsibility; do not require four layers for every feature. Preserve existing layered modules and their dependency boundaries. Keep controllers focused on transport concerns and workers focused on lifecycle/scheduling. Preserve contracts, authorization, persistence semantics, and unrelated uncommitted work.

Run `pnpm contracts:check` after refactoring controllers, DTOs, or entities. The declaration baseline complements behavioral and isolated database tests; it does not replace them. Intentional contract changes require an explicitly reviewed baseline update.
