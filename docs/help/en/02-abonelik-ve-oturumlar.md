# Subscriptions and existing sessions

## No API key needed: your own subscription is used

SelfDrive doesn't connect to the models itself. It runs the agent tools installed on your computer, and those tools use **the
account you signed in with**:

| Tool | How it connects | What it uses |
|---|---|---|
| Claude Code | `claude` terminal interface, hooks | Your Claude subscription (Pro / Max) |
| Codex | `codex app-server` | Your ChatGPT subscription |
| opencode and others | Agent Client Protocol (ACP) | That tool's own settings |

So:

- There's no separate API bill; usage comes out of your subscription's limits.
- The **USAGE** section on the left shows Claude's and Codex's 5-hour / weekly usage.
- If a limit is reached, the project pauses and resumes on its own when the limit resets.
- When your Claude session is close to expiring, a warning appears. Refresh it in a terminal with `claude auth login`.

## Bringing in existing sessions

If you worked in a folder with Claude or Codex before SelfDrive, you can continue that conversation:

1. Open the project.
2. Click the **clock icon** (Sessions) in the agent header.
3. The list shows every conversation opened in that folder, including ones you started outside SelfDrive.
4. When you choose **Continue from this session**, the agent restarts with that conversation.

![Session picker](../img/sessions.png)

The **pencil icon** (New session) in the agent header starts a clean conversation instead.

Next: [First project](03-ilk-proje.md)
