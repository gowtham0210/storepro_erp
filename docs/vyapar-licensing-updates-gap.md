# Subscription, Licensing & App Updates gap analysis

[Research](vyapar-licensing-updates.md) · [StorePro baseline](VYAPAR_RESEARCH_PROGRESS.md) · [Plan](planning/VYAPAR_LICENSING_UPDATES_GAP_PLAN.md)

**StorePro already covers activation and staged updates.** Tests in `src/main/licence/licence.test.ts` cover a 15-day trial from activation, offline countdown, offline activation and the distinction between invalid details and an unreachable server.

The update service tests cover signed release lists, downloaded-installer checks, safety backup before closing data and starting installation, and recovery when installer launch fails. Rollout bucket tests verify stable assignment per installation.

The useful follow-up is a support workflow distinguishing entitlement expiry, temporary loss of connectivity, an unavailable release and a database version mismatch. Confirm existing UI coverage before adding screens. Current Vyapar prices and trial lengths were outside this study.
