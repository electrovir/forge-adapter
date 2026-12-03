import {assert} from '@augment-vir/assert';
import {describe, it} from '@augment-vir/test';
import {AuthorRole} from '../data/author-role.js';
import {AuthorRoleCache} from './author-role-cache.js';

const repo = {
    host: 'git.example.com',
    owner: 'owner',
    name: 'name',
};

describe(AuthorRoleCache.name, () => {
    it('looks up each distinct user once, even across calls', async () => {
        const cache = new AuthorRoleCache();
        const fetched: string[] = [];
        async function fetchRole(username: string) {
            fetched.push(username);
            return await Promise.resolve(AuthorRole.Member);
        }

        assert.deepEquals(
            await cache.getRoles({
                repo,
                usernames: [
                    'one',
                    'one',
                    'two',
                ],
                fetchRole,
            }),
            {
                one: AuthorRole.Member,
                two: AuthorRole.Member,
            },
        );
        await cache.getRoles({
            repo,
            usernames: [
                'ONE',
                'three',
            ],
            fetchRole,
        });
        assert.deepEquals(fetched, [
            'one',
            'two',
            'three',
        ]);
    });
    it('caches an undefined role and separates repos', async () => {
        const cache = new AuthorRoleCache();
        const fetched: string[] = [];
        async function fetchRole(username: string) {
            fetched.push(username);
            return await Promise.resolve(undefined);
        }

        await cache.getRoles({
            repo,
            usernames: [
                'one',
            ],
            fetchRole,
        });
        await cache.getRoles({
            repo,
            usernames: [
                'one',
            ],
            fetchRole,
        });
        await cache.getRoles({
            repo: {
                ...repo,
                name: 'other',
            },
            usernames: [
                'one',
            ],
            fetchRole,
        });
        assert.isLengthExactly(fetched, 2);
    });
    it('retries after a failed lookup', async () => {
        const cache = new AuthorRoleCache();

        await assert.throws(
            cache.getRoles({
                repo,
                usernames: [
                    'one',
                ],
                async fetchRole() {
                    return await Promise.reject(new Error('nope'));
                },
            }),
            {
                matchMessage: 'nope',
            },
        );
        assert.deepEquals(
            await cache.getRoles({
                repo,
                usernames: [
                    'one',
                ],
                async fetchRole() {
                    return await Promise.resolve(AuthorRole.None);
                },
            }),
            {
                one: AuthorRole.None,
            },
        );
    });
});
