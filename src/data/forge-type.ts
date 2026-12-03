/**
 * Every git forge this package can talk to.
 *
 * @category Internal
 */
export enum ForgeType {
    Github = 'github',
    Gitea = 'gitea',
    Forgejo = 'forgejo',
    Gitlab = 'gitlab',
}

/**
 * The host each forge type uses when none is given: its main public instance.
 *
 * @category Internal
 */
export const defaultForgeHosts: Readonly<Record<ForgeType, string>> = {
    [ForgeType.Github]: 'github.com',
    [ForgeType.Gitea]: 'gitea.com',
    [ForgeType.Forgejo]: 'codeberg.org',
    [ForgeType.Gitlab]: 'gitlab.com',
};

/**
 * Words a forge's own UI uses, for messages shown to its users.
 *
 * @category Internal
 */
export type ForgeTerms = {
    /** Lowercase and singular, such as `'merge request'` on GitLab. */
    pullRequest: string;
};

/**
 * The {@link ForgeTerms} for each forge type.
 *
 * @category Internal
 */
export const forgeTerms: Readonly<Record<ForgeType, Readonly<ForgeTerms>>> = {
    [ForgeType.Github]: {
        pullRequest: 'pull request',
    },
    [ForgeType.Gitea]: {
        pullRequest: 'pull request',
    },
    [ForgeType.Forgejo]: {
        pullRequest: 'pull request',
    },
    [ForgeType.Gitlab]: {
        pullRequest: 'merge request',
    },
};
