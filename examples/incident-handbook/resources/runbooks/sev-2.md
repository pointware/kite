# SEV-2 — Major Degradation

> Use for material customer impact with a viable workaround, constrained blast radius, or degraded non-critical workflows.

## Mobilize within fifteen minutes

- [ ] Name an Incident Commander and Scribe.
- [ ] Identify affected tenants, regions, and product paths.
- [ ] Link the owning service dashboard and the last three relevant changes.
- [ ] Publish the workaround to support and customer-facing teams.

## Diagnose with bounded experiments

1. Write the top two hypotheses and the signal that would disprove each.
2. Run one reversible experiment at a time.
3. Record command, operator, timestamp, expected result, and actual result.
4. Escalate to SEV-1 if impact broadens, data integrity becomes uncertain, or the workaround fails.

### Useful checks

```
traffic shape → error class → dependency health → recent change → capacity
```

- Compare affected and healthy cohorts.
- Check saturation before adding capacity.
- Prefer a scoped feature disable over a broad rollback when migrations differ.

## Communication cadence

- Internal update every **30 minutes**.
- Customer update when impact or workaround changes.
- State what remains unknown; do not fill gaps with confidence language.

## Exit criteria

- [ ] Workaround or mitigation covers all affected customers.
- [ ] Error and latency indicators remain within agreed thresholds for 30 minutes.
- [ ] Repair work has an owner, deadline, and rollback plan.
