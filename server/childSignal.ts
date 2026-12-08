import type { ChildProcess } from 'node:child_process';

/**
 * Signal a child started with child_process, only when it is really there.
 *
 * Node reports a failed spawn (missing binary, missing cwd) a tick later, and until then the child has a handle
 * but no pid: ChildProcess.kill() then passes pid 0 to kill(2), which signals this process's whole process group
 * — the daemon itself and whatever shares its group. Seen when a Codex agent whose project folder was gone was
 * stopped right after starting: SIGTERM took down SelfDrive (and in tests, the test runner and its shell).
 */
export function signalChild(child: ChildProcess | null | undefined, signal: NodeJS.Signals = 'SIGTERM'): boolean {
  if (!child || !child.pid || child.exitCode !== null || child.signalCode !== null) return false;
  try {
    return child.kill(signal);
  } catch {
    return false;
  }
}
