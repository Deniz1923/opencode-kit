#!/usr/bin/env python3
"""Check the installed OpenCode before trusting it: all integration tests plus the reviewed tool list.

--notify: for the systemd unit. Stay quiet for tested versions, otherwise report on the desktop.
"""
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

import opencode_integration as suite

ROOT = Path(__file__).resolve().parents[1]
SHARDS = 3  # More parallel servers can exceed the harness's 5 s startup wait.


def main():
    notify = '--notify' in sys.argv[1:]
    version = suite.opencode_version()
    tested = subprocess.run(['node', '--input-type=module', '-e', 'import {TESTED} from "./kit/doctor.mjs"; console.log(TESTED.opencode.join(" "))'],
                            cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
    if notify and version in tested:
        return 0
    names = unittest.TestLoader().getTestCaseNames(suite.AgentIntegration)
    print(f'OpenCode {version}: running {len(names)} checks', flush=True)
    # The sandbox hides /tmp, which would change what the outside-write test sees.
    with tempfile.TemporaryDirectory(prefix='opencode-check-', dir='/var/tmp') as artifacts:
        shards = []
        for i in range(SHARDS):
            directory = Path(artifacts) / str(i); directory.mkdir()
            shards.append(subprocess.Popen([sys.executable, str(ROOT / 'test/opencode_integration.py'),
                                            *('AgentIntegration.' + name for name in names[i::SHARDS])],
                                           env={**os.environ, 'OPENCODE_KIT_TEST_ARTIFACTS': str(directory)},
                                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True))
        outputs = [shard.communicate()[0] for shard in shards]
    failed = [name for output in outputs for name in re.findall(r'^(?:FAIL|ERROR): (\w+)', output, re.M)]
    changes = [line for output in outputs for line in re.findall(r'^TOOL CHANGE (.*)$', output, re.M)]
    okay = all(shard.returncode == 0 for shard in shards)
    if not okay:
        print('\n'.join(output for output, shard in zip(outputs, shards) if shard.returncode))
    if okay:
        summary = f'All {len(names)} checks passed and no agent tools changed.' + ('' if version in tested else ' Add this version to the tested lists (docs/project-handoff.md).')
    else:
        summary = '\n'.join([f'Failed: {", ".join(failed) or "a test process stopped early"}.', *changes, 'Review before relying on the sandbox. Run: npm run check:opencode'])
    print(f'\nOpenCode {version}: {summary}')
    if notify:
        subprocess.run(['notify-send', '--app-name=opencode-kit', '--urgency=' + ('normal' if okay else 'critical'),
                        f'OpenCode {version} ' + ('looks safe' if okay else 'needs review'), summary], check=False)
    return 0 if okay else 1


if __name__ == '__main__':
    sys.exit(main())
