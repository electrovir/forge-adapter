import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseRemoteUrl} from '../repo/parse-remote-url.js';
import {readGitRemoteUrl} from './read-git-remote-url.js';
import {runCommand} from './run-command.js';

describe(readGitRemoteUrl.name, () => {
    it("reads a repo's origin", async () => {
        const cwd = await mkdtemp(join(tmpdir(), 'fake-repo-'));
        await runCommand({
            command: 'git',
            args: [
                'init',
            ],
            cwd,
        });
        await runCommand({
            command: 'git',
            args: [
                'remote',
                'add',
                'origin',
                'git@github.com:example-owner/example-repo.git',
            ],
            cwd,
        });

        assert.deepEquals(
            parseRemoteUrl(
                await readGitRemoteUrl({
                    cwd,
                    remoteName: 'origin',
                }),
            ),
            {
                host: 'github.com',
                owner: 'example-owner',
                name: 'example-repo',
            },
        );
    });
    it('rejects a missing remote', async () => {
        await assert.throws(
            readGitRemoteUrl({
                cwd: undefined,
                remoteName: 'forge-adapter-missing-remote',
            }),
            {
                matchMessage: "Failed to read git remote 'forge-adapter-missing-remote'",
            },
        );
    });
});
