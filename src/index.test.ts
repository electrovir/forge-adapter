import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';

describe('index', () => {
    it('imports without Node.js built-ins', async () => {
        const forgeAdapter = await import('./index.js');

        assert.deepEquals(
            forgeAdapter.parseRemoteUrl('https://github.com/electrovir/forge-adapter.git'),
            {
                host: 'github.com',
                owner: 'electrovir',
                name: 'forge-adapter',
            },
        );
    });
    it('runs a forge with a token', async () => {
        const forgeAdapter = await import('./index.js');
        const forge = forgeAdapter.createForge({
            forgeType: forgeAdapter.ForgeType.Github,
            repo: {
                host: 'github.com',
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: forgeAdapter.AuthType.Token,
                token: 'fake-token',
            },
            async fetch() {
                return await Promise.resolve(
                    Response.json({
                        data: {
                            viewer: {
                                __typename: 'User',
                                login: 'example-user',
                                avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
                                url: 'https://github.com/example-user',
                            },
                        },
                    }),
                );
            },
        });

        assert.strictEquals((await forge.getCurrentUser()).username, 'example-user');
    });
    it('runs a Gitea forge with a token', async () => {
        const forgeAdapter = await import('./index.js');
        const forge = forgeAdapter.createForge({
            forgeType: forgeAdapter.ForgeType.Gitea,
            repo: {
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: forgeAdapter.AuthType.Token,
                token: 'fake-token',
            },
            async fetch() {
                return await Promise.resolve(
                    Response.json({
                        login: 'example-user',
                        full_name: '',
                        avatar_url: 'https://gitea.example.com/avatars/1',
                        html_url: 'https://gitea.example.com/example-user',
                        type: 'User',
                    }),
                );
            },
        });

        assert.strictEquals((await forge.getCurrentUser()).username, 'example-user');
    });
    it('runs a Forgejo forge with a token', async () => {
        const forgeAdapter = await import('./index.js');
        const forge = forgeAdapter.createForge({
            forgeType: forgeAdapter.ForgeType.Forgejo,
            repo: {
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: forgeAdapter.AuthType.Token,
                token: 'fake-token',
            },
            async fetch() {
                return await Promise.resolve(
                    Response.json({
                        login: 'example-user',
                        full_name: '',
                        avatar_url: 'https://codeberg.org/avatars/1',
                        html_url: 'https://codeberg.org/example-user',
                        type: 'User',
                    }),
                );
            },
        });

        assert.strictEquals((await forge.getCurrentUser()).username, 'example-user');
    });
    it('runs a GitLab forge with a token', async () => {
        const forgeAdapter = await import('./index.js');
        const forge = forgeAdapter.createForge({
            forgeType: forgeAdapter.ForgeType.Gitlab,
            repo: {
                owner: 'example-owner',
                name: 'example-repo',
            },
            auth: {
                type: forgeAdapter.AuthType.Token,
                token: 'fake-token',
            },
            async fetch() {
                return await Promise.resolve(
                    Response.json({
                        id: 1,
                        username: 'example-user',
                        name: 'Example User',
                        avatar_url: null,
                        web_url: 'https://gitlab.com/example-user',
                    }),
                );
            },
        });

        assert.strictEquals((await forge.getCurrentUser()).username, 'example-user');
    });
});
