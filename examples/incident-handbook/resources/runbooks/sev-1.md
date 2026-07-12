# SEV-1 — Critical Customer Impact

> Use for broad outage, customer-safety risk, active security compromise, or credible irreversible data-loss risk. Page incident command immediately.

## First five minutes

- [ ] Declare SEV-1 in the incident channel and record the declaration time.
- [ ] Assign **Incident Commander**, **Operations Lead**, **Communications Lead**, and **Scribe**.
- [ ] Freeze unrelated production changes.
- [ ] State the customer impact in one sentence; separate observations from hypotheses.
- [ ] Open a timestamped evidence log and preserve dashboards, traces, and deploy identifiers.

## Stabilize before diagnosing

1. Protect people, data integrity, and the largest customer cohort.
2. Choose the safest reversible action: traffic shift, feature disable, queue pause, or rollback.
3. Set a ten-minute decision timer. If the action does not reduce impact, revert it and reassess.
4. Keep one command channel. Move investigation branches to linked threads.

### Rollback gate

- Confirm the last-known-good version and migration compatibility.
- Name one operator and one verifier.
- Write the abort condition before execution.
- Capture the before/after customer-impact signal.

## Communication cadence

- Internal leadership update every **15 minutes**.
- Customer status update every **30 minutes**, or sooner when impact materially changes.
- Use: impact, affected surface, mitigation underway, next update time.
- Do not publish unverified root-cause language.

## Exit criteria

- [ ] Primary customer-impact indicators remain healthy for 30 minutes.
- [ ] Backlogs are draining and no silent data loss is detected.
- [ ] Temporary controls have named owners and expiry times.
- [ ] Follow-up review is scheduled before closing command.

`SEV-1 ends when impact is stable; investigation may continue.`
