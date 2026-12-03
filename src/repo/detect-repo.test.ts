import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {execFile} from 'node:child_process';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {ForgeType} from '../data/forge-type.js';
import {detectRepo} from './detect-repo.js';

async function withGitRepo(remoteUrl: string, callback: (cwd: string) => Promise<void>) {
    const cwd = await mkdtemp(join(tmpdir(), 'forge-adapter-test-'));
    try {
        await promisify(execFile)(
            'git',
            [
                'init',
                '--quiet',
            ],
            {
                cwd,
            },
        );
        await promisify(execFile)(
            'git',
            [
                'remote',
                'add',
                'upstream',
                remoteUrl,
            ],
            {
                cwd,
            },
        );
        await callback(cwd);
    } finally {
        await rm(cwd, {
            recursive: true,
            force: true,
        });
    }
}

describe(detectRepo.name, () => {
    it('detects a repo from the given remote', async () => {
        await withGitRepo('git@git.example.com:team/repo.git', async (cwd) => {
            assert.deepEquals(
                await detectRepo({
                    cwd,
                    remoteName: 'upstream',
                    knownHosts: {
                        'git.example.com': ForgeType.Gitea,
                    },
                }),
                {
                    host: 'git.example.com',
                    owner: 'team',
                    name: 'repo',
                    remoteUrl: 'git@git.example.com:team/repo.git',
                    serverUrl: undefined,
                    forgeType: ForgeType.Gitea,
                },
            );
        });
    });
    it('removes credentials from an HTTPS remote', async () => {
        await withGitRepo('https://user:fake-token@git.example.com/team/repo.git', async (cwd) => {
            assert.deepEquals(
                await detectRepo({
                    cwd,
                    remoteName: 'upstream',
                }),
                {
                    host: 'git.example.com',
                    owner: 'team',
                    name: 'repo',
                    remoteUrl: 'https://git.example.com/team/repo.git',
                    serverUrl: undefined,
                    forgeType: undefined,
                },
            );
        });
        await withGitRepo('https://user:fake-token@git.example.com/', async (cwd) => {
            await assert.throws(
                detectRepo({
                    cwd,
                    remoteName: 'upstream',
                }),
                {
                    matchMessage:
                        "Git remote 'upstream' has an unrecognized URL: https://git.example.com/",
                },
            );
        });
    });
    it('uses plain HTTP for a plain HTTP remote', async () => {
        await withGitRepo('http://localhost:3000/team/repo.git', async (cwd) => {
            assert.deepEquals(
                await detectRepo({
                    cwd,
                    remoteName: 'upstream',
                }),
                {
                    host: 'localhost:3000',
                    owner: 'team',
                    name: 'repo',
                    remoteUrl: 'http://localhost:3000/team/repo.git',
                    serverUrl: 'http://localhost:3000',
                    forgeType: undefined,
                },
            );
        });
    });
    it("removes the server URL's sub-path from the owner", async () => {
        await withGitRepo('https://example.com/git/team/repo.git', async (cwd) => {
            assert.deepEquals(
                [
                    await detectRepo({
                        cwd,
                        remoteName: 'upstream',
                        serverUrl: 'https://example.com/git',
                    }),
                    (
                        await detectRepo({
                            cwd,
                            remoteName: 'upstream',
                            serverUrl: 'https://example.com/other',
                        })
                    ).owner,
                ],
                [
                    {
                        host: 'example.com',
                        owner: 'team',
                        name: 'repo',
                        remoteUrl: 'https://example.com/git/team/repo.git',
                        serverUrl: 'https://example.com/git',
                        forgeType: undefined,
                    },
                    'git/team',
                ],
            );
        });
    });
    it('rejects an unrecognizable remote URL', async () => {
        await withGitRepo('/some/local/path', async (cwd) => {
            await assert.throws(
                detectRepo({
                    cwd,
                    remoteName: 'upstream',
                }),
                {
                    matchMessage: 'unrecognized URL',
                },
            );
        });
    });
    it("defaults to the current directory's origin", async () => {
        assert.strictEquals((await detectRepo()).name, 'forge-adapter');
    });
    it('defaults to origin in the given directory', async () => {
        await withGitRepo('git@github.com:team/repo.git', async (cwd) => {
            await assert.throws(
                detectRepo({
                    cwd,
                }),
                {
                    matchMessage: "Failed to read git remote 'origin'",
                },
            );
        });
    });
});
