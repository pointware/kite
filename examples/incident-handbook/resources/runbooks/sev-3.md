# SEV-3 — Contained Service Issue

> Use for limited impact that needs coordinated repair but does not require an emergency response outside normal operating hours.

## Establish the boundary

- [ ] Identify the exact workflow, customer cohort, and start time.
- [ ] Confirm monitoring coverage and whether failures are visible to customers.
- [ ] Assign one repair owner and one reviewer.
- [ ] Create a tracking issue linked to evidence and the incident channel.

## Repair deliberately

1. Reproduce the fault with the smallest safe test case.
2. Choose between configuration correction, data repair, or code change.
3. Define success and rollback signals before applying the repair.
4. Validate the affected workflow and one adjacent workflow.

### Escalation triggers

- Impact expands to multiple tenants or regions.
- Data correctness becomes uncertain.
- The repair window exceeds four hours.
- A workaround creates security or compliance risk.

## Communication cadence

- Update the tracking issue at meaningful state changes.
- Notify support before applying a customer-visible repair.
- Escalate to SEV-2 when any trigger is met.

## Exit criteria

- [ ] The bounded customer workflow is healthy.
- [ ] Repaired records or configuration pass independent verification.
- [ ] Monitoring or test coverage closes the original detection gap.
