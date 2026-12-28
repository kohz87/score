"""Starts a fallback coding CLI or a sandbox so that it dies with Score, and not before Score has recorded it (7.7a v4 review #5).

usage: pdeathsig-exec.py --probe
       pdeathsig-exec.py PARENTPID GATEFD [--cgroup DIR | --fds N] -- COMMAND [ARG ...]

Sets prctl(PR_SET_PDEATHSIG, SIGKILL), so the kernel kills this process when its parent (Score) dies, and checks the
parent is still PARENTPID (it may have died before the prctl took effect). Then it waits for the single byte "g" on
GATEFD, which Score writes only after the process is recorded durably; EOF or anything else (Score died, or the record
failed) ends it without running the command. Finally it closes GATEFD and execs the command, which must be an absolute path (execv; no PATH search). PDEATHSIG survives
execve, so the CLI is killed when Score dies; descendants the CLI starts are NOT covered (they are not our children).
The signal follows the parent *thread* that spawned us, which is Node's main thread for child_process.
With --cgroup DIR (7.7a design section 1, payload subgroup) the launcher writes its OWN pid to DIR/cgroup.procs after
the gate opened and before the exec, so the command and every descendant are born inside that cgroup and are never
moved after spawning. If that write fails the command is not run.
With --fds N (sandboxes) every open file numbered N or above is closed first: Node passes on what Score itself inherited
from the program that started it. If that can't be done the command is not run.
Exit codes: 0 never (exec replaces us), 3 parent gone or gate not opened, 4 prctl unsupported, 5 bad usage,
6 could not enter the cgroup, 7 could not close the files, 127 command could not be executed. Standard library only; run with `python3 -I`.
"""
import ctypes
import errno
import os
import signal
import sys

PR_SET_PDEATHSIG = 1


def set_pdeathsig():
    libc = ctypes.CDLL(None, use_errno=True)
    return libc.prctl(PR_SET_PDEATHSIG, int(signal.SIGKILL), 0, 0, 0) == 0


def close_from(first):
    """Closes the open files numbered `first` or above. The folder that is being read is one of them, and already gone."""
    for number in [int(name) for name in os.listdir("/proc/self/fd")]:
        if number >= first:
            try:
                os.close(number)
            except OSError as error:
                if error.errno != errno.EBADF:
                    raise


def main(argv):
    if len(argv) == 2 and argv[1] == "--probe":
        if not sys.platform.startswith("linux") or not set_pdeathsig():
            return 4
        sys.stdout.write(sys.executable + "\n")
        return 0
    if len(argv) < 5 or not argv[1].isdigit() or not argv[2].isdigit():
        sys.stderr.write("pdeathsig-exec: bad usage\n")
        return 5
    cgroup = None
    fds = None
    rest = 3
    if argv[3] == "--cgroup":
        if len(argv) < 7 or argv[5] != "--" or not os.path.isabs(argv[4]):
            sys.stderr.write("pdeathsig-exec: bad usage\n")
            return 5
        cgroup = argv[4]
        rest = 5
    elif argv[3] == "--fds":
        if len(argv) < 7 or argv[5] != "--" or not argv[4].isdigit() or int(argv[4]) < 3:
            sys.stderr.write("pdeathsig-exec: bad usage\n")
            return 5
        fds = int(argv[4])
        rest = 5
    elif argv[3] != "--":
        sys.stderr.write("pdeathsig-exec: bad usage\n")
        return 5
    parent = int(argv[1])
    gate = int(argv[2])
    command = argv[rest + 1 :]
    if not command:
        sys.stderr.write("pdeathsig-exec: bad usage\n")
        return 5
    try:
        if not set_pdeathsig():
            return 4
    except Exception:
        return 4
    if os.getppid() != parent:
        return 3
    try:
        opened = os.read(gate, 1) == b"g"
    except OSError:
        opened = False
    if not opened or os.getppid() != parent:
        return 3
    os.close(gate)
    # Score passes the verified native executable's absolute path: never search a PATH of our own.
    if not os.path.isabs(command[0]):
        sys.stderr.write("pdeathsig-exec: cannot run %s: not an absolute path\n" % command[0])
        return 127
    if cgroup is not None:
        try:
            fd = os.open(os.path.join(cgroup, "cgroup.procs"), os.O_WRONLY)
            try:
                os.write(fd, str(os.getpid()).encode())
            finally:
                os.close(fd)
        except OSError as error:
            sys.stderr.write("pdeathsig-exec: cannot enter cgroup %s: %s\n" % (cgroup, error.strerror))
            return 6
    if fds is not None:
        try:
            close_from(fds)
        except OSError as error:
            sys.stderr.write("pdeathsig-exec: cannot close files: %s\n" % error.strerror)
            return 7
    try:
        os.execv(command[0], command)
    except OSError as error:
        sys.stderr.write("pdeathsig-exec: cannot run %s: %s\n" % (command[0], error.strerror))
        return 127


if __name__ == "__main__":
    sys.exit(main(sys.argv))
