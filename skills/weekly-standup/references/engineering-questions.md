# Engineering questions for a feature that moves data

Answer each one for every feature that fetches, syncs, stores or sends data. Cite the source
(`path:line`, a doc URL, the PR) or write "not decided" with an owner. Never guess a limit,
schedule or price.

1. **Scope and window.** What data, from where, over what time window, with what caps (rows,
   bytes, pages)?
2. **Trigger and cadence.** What starts it: a user action, a schedule, a webhook? How often?
3. **Idempotency and duplicates.** What happens if it runs twice or overlaps? What key stops
   a duplicate write?
4. **Failure and retries.** What fails, how is it retried (count, backoff), and what does the
   user see when it gives up?
5. **Third-party limits and cost.** Rate limits, quotas and pricing of every external service,
   and the estimated cost at the feature's own call pattern, with the assumptions stated.
6. **Data handling.** What is stored, where, for how long, who can read it, and how it is
   deleted. Any personal data?
7. **Configuration and rollout.** Which values are constants, settings or env vars? Is it
   behind a flag? How is it turned off?
8. **Observability and proof.** What logs, metrics or alerts show it works, and what test or
   demo proves it?
