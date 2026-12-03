// cspell:words unreviewed

import {type gitlabPipelineShape} from './gitlab-ci.js';
import {type GitlabIncludeNode} from './gitlab-include.js';
import {
    GitlabMergeRequestState,
    type gitlabJobShape,
    type gitlabListedMergeRequestShape,
    type gitlabMergeRequestDetailsShape,
    type gitlabSingleMergeRequestShape,
    type gitlabUserShape,
} from './gitlab-merge-request.js';
import {type gitlabReleaseShape} from './gitlab-release.js';
import {
    type gitlabAwardEmojiShape,
    type gitlabDiscussionShape,
    type gitlabNoteShape,
} from './gitlab-review-thread.js';
import {
    GitlabReviewerState,
    type gitlabDiffVersionShape,
    type gitlabDraftNoteShape,
    type gitlabGraphqlReviewerShape,
    type gitlabGraphqlUserShape,
    type gitlabReviewerShape,
} from './gitlab-review.js';

/**
 * Builds a GitLab user, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabUser(
    overrides: Partial<typeof gitlabUserShape.runtimeType> = {},
): typeof gitlabUserShape.runtimeType {
    return {
        id: 101,
        username: 'example-user',
        name: 'Example User',
        avatar_url: 'https://gitlab.example.com/uploads/avatar.png',
        web_url: 'https://gitlab.example.com/example-user',
        bot: false,
        ...overrides,
    };
}

const baseMergeRequest = {
    iid: 5,
    web_url: 'https://gitlab.example.com/example-owner/example-repo/-/merge_requests/5',
    title: 'Add a feature',
    description: 'Some description.',
    author: createGitlabUser(),
    assignees: [],
    state: GitlabMergeRequestState.Opened,
    source_branch: 'feature',
    target_branch: 'main',
    sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
    draft: false,
    source_project_id: 10,
    target_project_id: 10,
    created_at: '2026-10-28T22:13:29.106Z',
    updated_at: '2026-10-29T08:00:00.000Z',
    closed_at: null,
    merged_at: null,
    merge_user: null,
    detailed_merge_status: 'mergeable',
    references: {
        full: 'example-owner/example-repo!5',
    },
};

/**
 * Builds a GitLab merge request as listed with `with_labels_details=true`, copied in structure from
 * a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabMergeRequest(
    overrides: Partial<typeof gitlabListedMergeRequestShape.runtimeType> = {},
): typeof gitlabListedMergeRequestShape.runtimeType {
    return {
        ...baseMergeRequest,
        labels: [],
        ...overrides,
    };
}

/**
 * Builds a GitLab merge request from the single merge request endpoint, copied in structure from a
 * real response with fake values.
 *
 * @category Internal
 */
export function createGitlabSingleMergeRequest(
    overrides: Partial<typeof gitlabSingleMergeRequestShape.runtimeType> = {},
): typeof gitlabSingleMergeRequestShape.runtimeType {
    return {
        ...baseMergeRequest,
        labels: [],
        diff_refs: {
            base_sha: '1111111111111111111111111111111111111111',
            start_sha: '2222222222222222222222222222222222222222',
        },
        ...overrides,
    };
}

/**
 * Builds a single GitLab merge request, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabMergeRequestDetails(
    overrides: Partial<typeof gitlabMergeRequestDetailsShape.runtimeType> = {},
): typeof gitlabMergeRequestDetailsShape.runtimeType {
    return {
        ...createGitlabSingleMergeRequest(),
        head_pipeline: {
            id: 77,
            project_id: 10,
        },
        squash: false,
        assignees: [
            createGitlabUser({
                id: 201,
                username: 'assignee-user',
            }),
        ],
        reviewers: [
            {
                id: 202,
            },
        ],
        user: {
            can_merge: true,
        },
        ...overrides,
    };
}

/**
 * Builds a GitLab CI job, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabJob(
    overrides: Partial<typeof gitlabJobShape.runtimeType> = {},
): typeof gitlabJobShape.runtimeType {
    return {
        id: 900,
        name: 'test',
        status: 'success',
        allow_failure: false,
        web_url: 'https://gitlab.example.com/example-owner/example-repo/-/jobs/900',
        started_at: '2026-10-31T12:01:00.000Z',
        finished_at: '2026-10-31T12:02:00.000Z',
        pipeline: {
            id: 700,
        },
        ...overrides,
    };
}

/**
 * Builds a GitLab reviewers list entry, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabReviewer(
    overrides: Partial<typeof gitlabReviewerShape.runtimeType> = {},
): typeof gitlabReviewerShape.runtimeType {
    return {
        user: createGitlabUser({
            id: 202,
            username: 'reviewer-user',
        }),
        state: GitlabReviewerState.Unreviewed,
        created_at: '2026-10-29T09:00:00.000Z',
        ...overrides,
    };
}

/**
 * Builds a GitLab draft note on a file, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabDraftNote(
    overrides: Partial<typeof gitlabDraftNoteShape.runtimeType> = {},
): typeof gitlabDraftNoteShape.runtimeType {
    return {
        id: 301,
        note: 'Draft comment.',
        position: {
            head_sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
            new_path: 'src/index.ts',
            new_line: 3,
        },
        ...overrides,
    };
}

/**
 * Builds a GitLab merge request diff version, copied in structure from a real response with fake
 * values.
 *
 * @category Internal
 */
export function createGitlabDiffVersion(
    overrides: Partial<typeof gitlabDiffVersionShape.runtimeType> = {},
): typeof gitlabDiffVersionShape.runtimeType {
    return {
        id: 401,
        head_commit_sha: 'bce9bddeb64eac3477e354e7ff87135ec1f04fd0',
        base_commit_sha: '1111111111111111111111111111111111111111',
        start_commit_sha: '2222222222222222222222222222222222222222',
        ...overrides,
    };
}

/**
 * Builds a GitLab note, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabNote(
    overrides: Partial<typeof gitlabNoteShape.runtimeType> = {},
): typeof gitlabNoteShape.runtimeType {
    return {
        id: 501,
        type: null,
        body: 'A comment.',
        author: createGitlabUser(),
        created_at: '2026-10-30T10:00:00.000Z',
        system: false,
        resolvable: false,
        ...overrides,
    };
}

/**
 * Builds a GitLab discussion, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabDiscussion(
    overrides: Partial<typeof gitlabDiscussionShape.runtimeType> = {},
): typeof gitlabDiscussionShape.runtimeType {
    return {
        id: '6a9c1750b37d513a43987b574953fceb50b03ce7',
        individual_note: true,
        notes: [
            createGitlabNote(),
        ],
        ...overrides,
    };
}

/**
 * Builds a GitLab emoji reaction, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabAwardEmoji(
    overrides: Partial<typeof gitlabAwardEmojiShape.runtimeType> = {},
): typeof gitlabAwardEmojiShape.runtimeType {
    return {
        id: 601,
        name: 'eyes',
        user: createGitlabUser(),
        ...overrides,
    };
}

/**
 * Builds a GitLab release, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabRelease(
    overrides: Partial<typeof gitlabReleaseShape.runtimeType> = {},
): typeof gitlabReleaseShape.runtimeType {
    return {
        tag_name: 'v1.0.0',
        name: 'Version 1.0.0',
        description: 'Release notes.',
        created_at: '2026-10-31T12:00:00.000Z',
        released_at: '2026-10-31T12:00:00.000Z',
        _links: {
            self: 'https://gitlab.example.com/example-owner/example-repo/-/releases/v1.0.0',
        },
        ...overrides,
    };
}

/**
 * Builds a GitLab user from a GraphQL response, copied in structure from a real response with fake
 * values.
 *
 * @category Internal
 */
export function createGitlabGraphqlUser(
    overrides: Partial<typeof gitlabGraphqlUserShape.runtimeType> = {},
): typeof gitlabGraphqlUserShape.runtimeType {
    return {
        username: 'reviewer-user',
        name: 'Reviewer User',
        avatarUrl: '/uploads/-/system/user/avatar/202/avatar.png',
        webUrl: 'https://gitlab.example.com/reviewer-user',
        bot: false,
        ...overrides,
    };
}

/**
 * Builds a merge request reviewer from a GraphQL response, copied in structure from a real response
 * with fake values.
 *
 * @category Internal
 */
export function createGitlabGraphqlReviewer(
    overrides: Partial<typeof gitlabGraphqlReviewerShape.runtimeType> = {},
): typeof gitlabGraphqlReviewerShape.runtimeType {
    return {
        ...createGitlabGraphqlUser(),
        mergeRequestInteraction: {
            reviewState: 'UNREVIEWED',
            approvedAt: null,
            updatedAt: '2026-10-29T09:00:00Z',
        },
        ...overrides,
    };
}

/**
 * Builds one merge request from the include query with every part queried, copied in structure from
 * a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabIncludeNode(
    overrides: Partial<GitlabIncludeNode> = {},
): GitlabIncludeNode {
    return {
        iid: '5',
        headPipeline: {
            id: 'gid://gitlab/Ci::Pipeline/77',
            status: 'SUCCESS',
            project: {
                fullPath: 'example-owner/example-repo',
            },
            jobs: {
                pageInfo: {
                    hasNextPage: false,
                },
                nodes: [
                    {
                        name: 'test',
                        status: 'SUCCESS',
                        allowFailure: false,
                        webPath: '/example-owner/example-repo/-/jobs/900',
                        startedAt: '2026-10-31T12:01:00.000Z',
                    },
                ],
            },
        },
        reviewers: {
            nodes: [
                createGitlabGraphqlReviewer(),
            ],
        },
        approvalsRequired: 0,
        approvalsLeft: 0,
        approvedBy: {
            nodes: [],
        },
        resolvedDiscussionsCount: 1,
        resolvableDiscussionsCount: 2,
        commitCount: 3,
        diffStatsSummary: {
            additions: 10,
            deletions: 4,
            fileCount: 2,
        },
        mergeabilityChecks: [
            {
                identifier: 'CI_MUST_PASS',
                status: 'SUCCESS',
            },
            {
                identifier: 'DISCUSSIONS_NOT_RESOLVED',
                status: 'INACTIVE',
            },
        ],
        ...overrides,
    };
}

/**
 * Builds a GitLab pipeline list entry, copied in structure from a real response with fake values.
 *
 * @category Internal
 */
export function createGitlabPipeline(
    overrides: Partial<typeof gitlabPipelineShape.runtimeType> = {},
): typeof gitlabPipelineShape.runtimeType {
    return {
        id: 700,
        status: 'success',
        ref: 'main',
        sha: 'abc123',
        name: 'Release checks',
        web_url: 'https://gitlab.example.com/example-owner/example-repo/-/pipelines/700',
        created_at: '2026-10-31T12:00:00.000Z',
        ...overrides,
    };
}
