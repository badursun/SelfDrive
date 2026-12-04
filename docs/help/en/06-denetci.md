# Auditor

The auditor is a third agent that **independently** checks the work the developer calls "done". It doesn't take the report as
it is: it reads the changed code, runs the tests itself and checks off each acceptance criterion one by one. The task doesn't
close until it approves.

## Turning it on

1. Click the **Auditor** icon in the right sidebar.
2. **Add auditor**.
3. Choose its tool and model from its header. Choosing a different model from the developer's reduces blind spots.

![Auditor](../img/auditor.png)

The auditor doesn't change code; it only reads and checks.

## How it works

1. The developer finishes the task and reports. The task moves to the **In review** column.
2. SelfDrive has recorded what changed during the task: commits, files, commands that were run. If the project has "done"
   checks, it runs those too.
3. The auditor examines these and the code and gives its verdict:
   - **Accepted**: the task moves to **Done**.
   - **Needs fixing** or **Missing evidence**: the task goes back, the findings go to the manager and the manager hands the task out again.
4. A task sent back three times is asked to be split up.

Verdicts and evidence show task by task in the **Verification** panel in the right sidebar. The right side of the task card also
shows the latest verdict and the item-by-item results.

If the auditor is off, the manager does the verification.

Next: [Overnight work](07-gece-calismasi.md)
