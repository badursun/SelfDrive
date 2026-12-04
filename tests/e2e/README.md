End-to-end tests: real SelfDrive daemons on temporary data folders and ports, stand-in agents
(`fake-acp.mjs`, an ACP agent that fails or answers on command), no real CLI and no subscription use.

    pnpm test:e2e                 # all, about a minute
    pnpm test:e2e fallback        # one scenario: fallback | machines | shared

1. fallback: transient errors retried three times, a backup takes over with the user's request in its
   hand-over note, back to the primary after the turn
2. machines: pairing (wrong and reused codes refused), the relayed screen, auth checks, unpairing
3. shared: link with a main machine, the pre-push guard, the branch rule in the prompt, mailbox request /
   reply / close / archive search, delivery after the other machine was off

Test-only environment knobs: SELFDRIVE_RETRY_DELAYS (ms, comma separated), SELFDRIVE_OUTBOX_MS.
