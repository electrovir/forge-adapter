import {
    type giteaBranchProtectionShape,
    type giteaBranchShape,
    type giteaTimelineEventShape,
} from './gitea-pull-request-includes.js';
import {
    GiteaIssueState,
    type giteaPullRequestDetailsShape,
    type giteaPullRequestShape,
    type giteaRepoNameShape,
    type giteaUserShape,
} from './gitea-pull-request.js';
import {type giteaReleaseShape} from './gitea-release.js';
import {type giteaRepoShape} from './gitea-repo.js';
import {
    GiteaReviewState,
    type giteaIssueCommentShape,
    type giteaReviewCommentShape,
    type giteaReviewShape,
} from './gitea-review.js';
import {type GiteaSearchedIssue} from './gitea-search.js';

/**
 * Builds a Gitea `User`, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaUser(
    overrides: Partial<typeof giteaUserShape.runtimeType> = {},
): typeof giteaUserShape.runtimeType {
    return {
        login: 'example-user',
        full_name: 'Example User',
        avatar_url: 'https://gitea.example.com/avatars/1',
        html_url: 'https://gitea.example.com/example-user',
        type: 'User',
        ...overrides,
    };
}

/**
 * Builds the owner and name of a Gitea `Repository`, copied in structure from a real response with
 * fake values.
 *
 * @category Internal
 */
export function createGiteaRepoName(
    overrides: Partial<typeof giteaRepoNameShape.runtimeType> = {},
): typeof giteaRepoNameShape.runtimeType {
    return {
        name: 'example-repo',
        owner: {
            login: 'example-owner',
        },
        ...overrides,
    };
}

/**
 * Builds a Gitea `Repository`, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaRepo(
    overrides: Partial<typeof giteaRepoShape.runtimeType> = {},
): typeof giteaRepoShape.runtimeType {
    return {
        default_branch: 'main',
        empty: false,
        html_url: 'https://gitea.example.com/example-owner/example-repo',
        archived: false,
        private: false,
        owner: {
            ...createGiteaUser({
                login: 'example-owner',
                full_name: '',
            }),
            visibility: 'public',
        },
        allow_merge_commits: true,
        allow_squash_merge: true,
        allow_rebase: false,
        allow_fast_forward_only_merge: false,
        default_delete_branch_after_merge: true,
        ...overrides,
    };
}

/**
 * Builds a Gitea `PullRequest`, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaPullRequest(
    overrides: Partial<typeof giteaPullRequestShape.runtimeType> = {},
): typeof giteaPullRequestShape.runtimeType {
    return {
        number: 5,
        html_url: 'https://gitea.example.com/example-owner/example-repo/pulls/5',
        title: 'Add a feature',
        body: 'Some description.',
        user: createGiteaUser(),
        state: GiteaIssueState.Open,
        merged: false,
        draft: false,
        head: {
            ref: 'feature',
            label: 'feature',
            sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            repo_id: 10,
            repo: createGiteaRepoName(),
        },
        base: {
            ref: 'main',
            sha: '5c1b3d7f0e2a4c6e8a0b2d4f6a8c0e2b4d6f8a0c',
            repo_id: 10,
            repo: createGiteaRepoName(),
        },
        merge_base: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b',
        assignees: [
            createGiteaUser({
                login: 'assigned-user',
            }),
        ],
        labels: [
            {
                name: 'bug',
                color: 'd73a4a',
            },
        ],
        created_at: '2026-10-28T22:13:29Z',
        updated_at: '2026-10-29T12:00:00Z',
        closed_at: null,
        merged_at: null,
        merged_by: null,
        ...overrides,
    };
}

/**
 * Builds a Gitea `PullRequest` with the fields only a single pull request GET returns, copied in
 * structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaPullRequestDetails(
    overrides: Partial<typeof giteaPullRequestDetailsShape.runtimeType> = {},
): typeof giteaPullRequestDetailsShape.runtimeType {
    return {
        ...createGiteaPullRequest(),
        additions: 12,
        deletions: 3,
        changed_files: 2,
        mergeable: true,
        requested_reviewers: [
            createGiteaUser({
                login: 'requested-user',
            }),
        ],
        requested_reviewers_teams: [
            {
                id: 7,
                name: 'reviewers',
            },
        ],
        base: {
            ...createGiteaPullRequest().base,
            repo: {
                ...createGiteaRepoName(),
                archived: false,
                permissions: {
                    admin: false,
                    push: true,
                },
            },
        },
        ...overrides,
    };
}

/**
 * Builds a Gitea `Release`, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaRelease(
    overrides: Partial<typeof giteaReleaseShape.runtimeType> = {},
): typeof giteaReleaseShape.runtimeType {
    return {
        id: 60,
        tag_name: 'v1.0.0',
        name: 'v1.0.0',
        body: 'First release.',
        draft: false,
        prerelease: false,
        html_url: 'https://gitea.example.com/example-owner/example-repo/releases/tag/v1.0.0',
        created_at: '2026-10-30T12:00:00Z',
        published_at: '2026-10-30T12:00:00Z',
        ...overrides,
    };
}

/**
 * Builds a Gitea `PullReview`, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaReview(
    overrides: Partial<typeof giteaReviewShape.runtimeType> = {},
): typeof giteaReviewShape.runtimeType {
    return {
        id: 20,
        user: createGiteaUser({
            login: 'reviewer-user',
        }),
        team: null,
        state: GiteaReviewState.Comment,
        body: 'Looks fine.',
        commit_id: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        dismissed: false,
        official: false,
        stale: false,
        comments_count: 0,
        submitted_at: '2026-10-29T12:00:00Z',
        updated_at: '2026-10-29T12:00:00Z',
        html_url:
            'https://gitea.example.com/example-owner/example-repo/pulls/5#pullrequestreview-20',
        ...overrides,
    };
}

/**
 * Builds a Gitea `PullReviewComment`, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaReviewComment(
    overrides: Partial<typeof giteaReviewCommentShape.runtimeType> = {},
): typeof giteaReviewCommentShape.runtimeType {
    return {
        id: 30,
        pull_request_review_id: 20,
        user: createGiteaUser({
            login: 'reviewer-user',
        }),
        resolver: null,
        path: 'src/index.ts',
        position: 4,
        original_position: 0,
        diff_hunk: '@@ -1,3 +1,4 @@\n+export {};',
        body: 'Rename this.',
        html_url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#issuecomment-30',
        created_at: '2026-10-29T12:00:00Z',
        ...overrides,
    };
}

/**
 * Builds a Gitea issue `Comment`, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGiteaIssueComment(
    overrides: Partial<typeof giteaIssueCommentShape.runtimeType> = {},
): typeof giteaIssueCommentShape.runtimeType {
    return {
        id: 40,
        user: createGiteaUser(),
        body: 'Thanks!',
        html_url: 'https://gitea.example.com/example-owner/example-repo/pulls/5#issuecomment-40',
        created_at: '2026-10-29T13:00:00Z',
        ...overrides,
    };
}

/**
 * Builds an issue from Gitea's `/repos/issues/search`, copied in structure from a real response
 * with fake values.
 *
 * @category Internal
 */
export function createGiteaSearchedIssue(
    overrides: Partial<GiteaSearchedIssue> = {},
): GiteaSearchedIssue {
    return {
        number: 5,
        created_at: '2026-10-28T22:13:29Z',
        updated_at: '2026-10-29T12:00:00Z',
        repository: {
            owner: 'example-owner',
            name: 'example-repo',
        },
        pull_request: {
            merged: false,
        },
        ...overrides,
    };
}

/**
 * Builds a Gitea `Branch`, unprotected by default, copied in structure from a real response with
 * fake values.
 *
 * @category Internal
 */
export function createGiteaBranch(
    overrides: Partial<typeof giteaBranchShape.runtimeType> = {},
): typeof giteaBranchShape.runtimeType {
    return {
        commit: {
            id: '9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c4d3e2f1a0b',
        },
        protected: false,
        required_approvals: 0,
        enable_status_check: false,
        status_check_contexts: [],
        effective_branch_protection_name: '',
        ...overrides,
    };
}

/**
 * Builds a protected Gitea `Branch` whose rule is named `main`.
 *
 * @category Internal
 */
export function createGiteaProtectedBranch(
    overrides: Partial<typeof giteaBranchShape.runtimeType> = {},
) {
    return createGiteaBranch({
        protected: true,
        effective_branch_protection_name: 'main',
        ...overrides,
    });
}

/**
 * Builds a Gitea `BranchProtection` with nothing but the defaults set, copied in structure from a
 * real response with fake values.
 *
 * @category Internal
 */
export function createGiteaBranchProtection(
    overrides: Partial<typeof giteaBranchProtectionShape.runtimeType> = {},
): typeof giteaBranchProtectionShape.runtimeType {
    return {
        block_on_rejected_reviews: false,
        block_on_official_review_requests: false,
        block_on_outdated_branch: false,
        ignore_stale_approvals: false,
        block_on_codeowner_reviews: false,
        protected_file_patterns: '',
        require_signed_commits: false,
        ...overrides,
    };
}

/**
 * Builds a Gitea `TimelineComment` for a title change, copied in structure from a real response
 * with fake values.
 *
 * @category Internal
 */
export function createGiteaTimelineEvent(
    overrides: Partial<typeof giteaTimelineEventShape.runtimeType> = {},
): typeof giteaTimelineEventShape.runtimeType {
    return {
        type: 'change_title',
        old_title: 'WIP: Add a feature',
        new_title: 'Add a feature',
        created_at: '2026-10-29T11:00:00Z',
        ...overrides,
    };
}
