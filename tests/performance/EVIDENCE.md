# Traffic classification evidence (isolated local stack)

Recorded on the same disposable Development stack as [BASELINES.md](BASELINES.md) (2026-12-05). Scope: this isolated stack only. It is not production configuration evidence, and production stays disabled (README.md).

| Traffic | User-Agent | Identity | Classified as | Internal flag | In audience reporting |
|---|---|---|---|---|---|
| Anonymous k6 reads | ends `QuizymodeE2E/k6` | none | automated | n/a | excluded |
| Authenticated k6 reads | ends `QuizymodeE2E/k6` | DevTest `perf-user` (non-admin) | automated | true (set by launcher setup) | excluded |
| Control (genuine-traffic stand-in) | ordinary Chrome | anonymous | audience | n/a | included |

Notes and caveats:

- Audit-report exclusion is a separate mechanism that needs a configured email in `AuditLogs:ExcludedEmails` (#977). DevTest `perf-user` has no email, so on this stack its activity still appears in audit logs unless that setting is configured. This table therefore does not claim audit-report exclusion, only analytics classification and internal flagging.
- The daily-digest check used data whose timestamps were shifted with SQL so the traffic fell inside the digest window; it shows how the digest classifies the rows, not organic digest output over time.
- Operational telemetry (logs, metrics) still sees the k6 traffic by design; the `X-Run-Id` header and the user-agent token identify it.
