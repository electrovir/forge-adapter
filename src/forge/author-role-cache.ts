import {typedObjectFromEntries} from '@augment-vir/common';
import {type AuthorRole, type AuthorRoleFields} from '../data/author-role.js';
import {type ForgeUser} from '../data/forge-user.js';
import {type RepoRef} from '../data/repo-ref.js';
import {mapConcurrently} from '../http/map-concurrently.js';

const maxConcurrentRoleLookups = 5;

/**
 * Sets `authorRole` on `item` to the role `roles` has for its `author`, or `undefined` when it has
 * neither.
 *
 * @category Internal
 */
export function addAuthorRole<
    const Item extends Readonly<{author?: Readonly<ForgeUser> | undefined}>,
>({
    item,
    roles,
}: Readonly<{
    item: Item;
    roles: Readonly<Record<string, AuthorRole | undefined>>;
}>): Item & AuthorRoleFields {
    return {
        ...item,
        authorRole: item.author && roles[item.author.username],
    };
}

/**
 * Remembers each user's {@link AuthorRole} in each repo, for forges that need a request per user to
 * learn it. `GitForge.authorRoleCache` is one of these, shared with every forge from
 * `GitForge.forRepo`.
 *
 * @category Internal
 */
export class AuthorRoleCache {
    protected readonly roles = new Map<string, Promise<AuthorRole | undefined>>();

    /**
     * Looks up the role of every distinct user in `usernames` that this cache hasn't seen in `repo`
     * yet. Users are compared case-insensitively. A lookup that resolves to `undefined` is cached;
     * one that throws is not, and the error rejects this call.
     *
     * @returns Keyed by the usernames as given.
     */
    public async getRoles({
        repo,
        usernames,
        fetchRole,
    }: Readonly<{
        repo: Readonly<RepoRef>;
        usernames: ReadonlyArray<string>;
        /** Requests the role of one user. Called at most once per user per repo. */
        fetchRole: (username: string) => Promise<AuthorRole | undefined>;
    }>): Promise<Readonly<Record<string, AuthorRole | undefined>>> {
        const distinctUsernames = usernames.filter((username, index) => {
            return usernames.indexOf(username) === index;
        });

        return typedObjectFromEntries(
            await mapConcurrently({
                items: distinctUsernames,
                maxConcurrent: maxConcurrentRoleLookups,
                map: async (username) => {
                    return [
                        username,
                        await this.getRole({
                            repo,
                            username,
                            fetchRole,
                        }),
                    ] as const;
                },
            }),
        );
    }

    /** Looks up one user's role, calling `fetchRole` once per repo and user while it's cached. */
    protected async getRole({
        repo,
        username,
        fetchRole,
    }: Readonly<{
        repo: Readonly<RepoRef>;
        username: string;
        fetchRole: (username: string) => Promise<AuthorRole | undefined>;
    }>) {
        const key = [
            repo.host,
            repo.owner,
            repo.name,
            username,
        ]
            .join('\n')
            .toLowerCase();
        const cached = this.roles.get(key);

        if (cached) {
            return await cached;
        }

        const promise = fetchRole(username);
        this.roles.set(key, promise);
        /** A failed lookup is retried by the next call instead of failing forever. */
        promise.catch(() => {
            if (this.roles.get(key) === promise) {
                this.roles.delete(key);
            }
        });
        return await promise;
    }
}
