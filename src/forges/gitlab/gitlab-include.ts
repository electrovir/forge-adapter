// cspell:words iids

import {getObjectTypedValues, removeDuplicates} from '@augment-vir/common';
import {createUtcFullDate, toTimestamp} from 'date-vir';
import {defineShape, nullableShape} from 'object-shape-tester';
import {rollUpCheckState, type Check} from '../../data/check-summary.js';
import {
    PullRequestInclude,
    type PullRequestIncludeSelection,
} from '../../data/pull-request-include.js';
import {createReviewGate} from '../../data/review-gate.js';
import {GitlabGraphqlError} from '../../errors/gitlab-graphql.error.js';
import {GitlabDetailedMergeStatus, mapGitlabCiOutcome} from './gitlab-merge-request.js';
import {
    gitlabGraphqlReviewerShape,
    gitlabGraphqlUserShape,
    type gitlabApprovalsShape,
    type gitlabSystemNoteShape,
} from './gitlab-review.js';

/**
 * A group of fields in the GraphQL query that fetches {@link PullRequestInclude} fields for many
 * merge requests at once.
 *
 * @category Internal
 */
export enum GitlabIncludePart {
    /** The head pipeline's status. */
    Pipeline = 'pipeline',
    /** The head pipeline's jobs. */
    Jobs = 'jobs',
    Reviewers = 'reviewers',
    Approvals = 'approvals',
    Threads = 'threads',
    DiffStats = 'diff-stats',
    Mergeability = 'mergeability',
}

const includeParts: Readonly<Record<PullRequestInclude, ReadonlyArray<GitlabIncludePart>>> = {
    [PullRequestInclude.Checks]: [
        GitlabIncludePart.Pipeline,
        GitlabIncludePart.Jobs,
    ],
    /** A change request only blocks merging when its mergeability check fails. */
    [PullRequestInclude.Reviews]: [
        GitlabIncludePart.Reviewers,
        GitlabIncludePart.Approvals,
        GitlabIncludePart.Mergeability,
    ],
    [PullRequestInclude.Threads]: [
        GitlabIncludePart.Threads,
    ],
    [PullRequestInclude.DiffStats]: [
        GitlabIncludePart.DiffStats,
    ],
    /** The pipeline tells a failed pipeline from a running one, which one check reports alike. */
    [PullRequestInclude.MergeStatus]: [
        GitlabIncludePart.Pipeline,
        GitlabIncludePart.Mergeability,
    ],
    /** Comes from REST notes instead. */
    [PullRequestInclude.ReadyAt]: [],
    /** Resolved from each author's project membership after the page. */
    [PullRequestInclude.AuthorRoles]: [],
};

const partFields: Readonly<
    Record<
        GitlabIncludePart,
        {
            fields: string;
            isOnPipeline: boolean;
        }
    >
> = {
    [GitlabIncludePart.Pipeline]: {
        fields: '',
        isOnPipeline: true,
    },
    [GitlabIncludePart.Jobs]: {
        /** REST's pipeline jobs list also leaves out retried jobs and trigger jobs. */
        fields: 'jobs(retried: false, jobKind: BUILD, first: 100) { pageInfo { hasNextPage } nodes { name status allowFailure webPath startedAt } }',
        isOnPipeline: true,
    },
    [GitlabIncludePart.Reviewers]: {
        fields: 'reviewers { nodes { username name avatarUrl webUrl bot mergeRequestInteraction { reviewState approvedAt updatedAt } } }',
        isOnPipeline: false,
    },
    [GitlabIncludePart.Approvals]: {
        fields: 'approvalsRequired approvalsLeft approvedBy { nodes { username name avatarUrl webUrl bot } }',
        isOnPipeline: false,
    },
    [GitlabIncludePart.Threads]: {
        fields: 'resolvedDiscussionsCount resolvableDiscussionsCount',
        isOnPipeline: false,
    },
    [GitlabIncludePart.DiffStats]: {
        fields: 'commitCount diffStatsSummary { additions deletions fileCount }',
        isOnPipeline: false,
    },
    [GitlabIncludePart.Mergeability]: {
        fields: 'mergeabilityChecks { identifier status }',
        isOnPipeline: false,
    },
};

/**
 * The {@link GitlabIncludePart}s that `selection` needs, plus {@link GitlabIncludePart.Reviewers}
 * when `needsReviewers` is set.
 *
 * @category Internal
 */
export function findGitlabIncludeParts({
    selection,
    needsReviewers,
}: Readonly<{
    selection: Readonly<PullRequestIncludeSelection> | undefined;
    needsReviewers: boolean;
}>) {
    return removeDuplicates([
        ...getObjectTypedValues(PullRequestInclude).flatMap((include) => {
            return selection?.[include] ? includeParts[include] : [];
        }),
        ...(needsReviewers
            ? [
                  GitlabIncludePart.Reviewers,
              ]
            : []),
    ]);
}

/**
 * Shape definition for one merge request in the include query's response. Fields of parts that
 * weren't queried are missing.
 *
 * @category Internal
 */
export const gitlabIncludeNodeShape = defineShape({
    iid: '',
    /** `null` without a pipeline. */
    headPipeline: nullableShape({
        id: '',
        /** A REST job status in uppercase. */
        status: '',
        /** The fork's project for a fork's merge request. */
        project: {
            fullPath: '',
        },
        /** `null` when the current user can't read jobs. */
        jobs: nullableShape({
            pageInfo: {
                hasNextPage: false,
            },
            nodes: [
                {
                    name: nullableShape(''),
                    status: nullableShape(''),
                    allowFailure: false,
                    webPath: nullableShape(''),
                    startedAt: nullableShape(''),
                },
            ],
        }),
    }),
    reviewers: nullableShape({
        nodes: [
            gitlabGraphqlReviewerShape,
        ],
    }),
    /** Missing on GitLab Community Edition. */
    approvalsRequired: nullableShape(0),
    approvalsLeft: nullableShape(0),
    approvedBy: nullableShape({
        nodes: [
            gitlabGraphqlUserShape,
        ],
    }),
    resolvedDiscussionsCount: nullableShape(0),
    resolvableDiscussionsCount: nullableShape(0),
    commitCount: nullableShape(0),
    /** `null` while GitLab hasn't computed the diff. */
    diffStatsSummary: nullableShape({
        additions: 0,
        deletions: 0,
        fileCount: 0,
    }),
    mergeabilityChecks: nullableShape([
        {
            /** A {@link GitlabDetailedMergeStatus} in uppercase. */
            identifier: '',
            /** Such as `SUCCESS`, `FAILED`, or `INACTIVE`. */
            status: '',
        },
    ]),
});

/**
 * One merge request from the include query.
 *
 * @category Internal
 */
export type GitlabIncludeNode = typeof gitlabIncludeNodeShape.runtimeType;

/**
 * Shape definition for one project alias in the include query's response.
 *
 * @category Internal
 */
export const gitlabIncludeProjectShape = defineShape(
    nullableShape({
        mergeRequests: {
            nodes: [
                gitlabIncludeNodeShape,
            ],
        },
    }),
);

/**
 * GitLab rejects queries over a complexity limit, and a merge request connection's complexity grows
 * with its `first` argument, not with how many merge requests it returns. These weights, in
 * twentieths of one merge request's fields, follow how GitLab scores a project alias and each merge
 * request in it when every part is queried, measured with `queryComplexity`.
 */
const aliasWeight = 20;
const mergeRequestWeight = 1;
const maxBatchWeight = 60;

/**
 * The most merge requests from one project that fit in one include query.
 *
 * @category Internal
 */
export const gitlabIncludeBatchSize = (maxBatchWeight - aliasWeight) / mergeRequestWeight;

/**
 * Splits `mergeRequests`, in order, into batches that each fit in one include query.
 *
 * @category Internal
 */
export function packGitlabIncludeBatches<
    const MergeRequest extends Readonly<{
        projectPath: string;
    }>,
>(mergeRequests: ReadonlyArray<MergeRequest>) {
    return mergeRequests
        .reduce<
            {
                mergeRequests: MergeRequest[];
                weight: number;
            }[]
        >((batches, mergeRequest) => {
            const lastBatch = batches.at(-1);
            const addedWeight =
                mergeRequestWeight +
                (lastBatch?.mergeRequests.some((other) => {
                    return other.projectPath === mergeRequest.projectPath;
                })
                    ? 0
                    : aliasWeight);

            return lastBatch && lastBatch.weight + addedWeight <= maxBatchWeight
                ? [
                      ...batches.slice(0, -1),
                      {
                          mergeRequests: [
                              ...lastBatch.mergeRequests,
                              mergeRequest,
                          ],
                          weight: lastBatch.weight + addedWeight,
                      },
                  ]
                : [
                      ...batches,
                      {
                          mergeRequests: [
                              mergeRequest,
                          ],
                          weight: aliasWeight + mergeRequestWeight,
                      },
                  ];
        }, [])
        .map((batch) => batch.mergeRequests);
}

/**
 * Builds the include query for one batch from {@link packGitlabIncludeBatches}, with one `p<index>`
 * alias per project.
 *
 * @category Internal
 */
export function createGitlabIncludeQuery({
    mergeRequests,
    parts,
}: Readonly<{
    mergeRequests: ReadonlyArray<
        Readonly<{
            projectPath: string;
            iid: number;
        }>
    >;
    parts: ReadonlyArray<GitlabIncludePart>;
}>) {
    const projectPaths = removeDuplicates(
        mergeRequests.map((mergeRequest) => mergeRequest.projectPath),
    );
    const pipelineFields = parts
        .filter((part) => partFields[part].isOnPipeline)
        .map((part) => partFields[part].fields);
    const fields = [
        ...parts
            .filter((part) => !partFields[part].isOnPipeline)
            .map((part) => partFields[part].fields),
        ...(pipelineFields.length
            ? [
                  `headPipeline { id status project { fullPath } ${pipelineFields.join(' ')} }`,
              ]
            : []),
    ].join(' ');
    const aliases = projectPaths.map((projectPath, index) => {
        const iids = mergeRequests
            .filter((mergeRequest) => mergeRequest.projectPath === projectPath)
            .map((mergeRequest) => String(mergeRequest.iid));

        return {
            alias: `p${index}`,
            projectPath,
            iids,
        };
    });

    return {
        query: [
            [
                'query (',
                aliases.map(({alias}) => `$${alias}: ID!, $${alias}Iids: [String!]`).join(', '),
                ') {',
            ].join(''),
            ...aliases.map(({alias, iids}) => {
                return `${alias}: project(fullPath: $${alias}) { mergeRequests(iids: $${alias}Iids, first: ${iids.length}) { nodes { iid ${fields} } } }`;
            }),
            '}',
        ].join('\n'),
        variables: aliases.reduce<Record<string, string | string[]>>(
            (variables, {alias, projectPath, iids}) => {
                return {
                    ...variables,
                    [alias]: projectPath,
                    [`${alias}Iids`]: iids,
                };
            },
            {},
        ),
        aliases,
    };
}

/**
 * The number at the end of a GraphQL global id like `gid://gitlab/Ci::Pipeline/123`, which is the
 * REST id.
 *
 * @category Internal
 */
export function parseGitlabGlobalId(globalId: string) {
    return Number(globalId.slice(globalId.lastIndexOf('/') + 1));
}

/**
 * Converts the include query's head pipeline jobs to {@link Check}s. Resolves to `undefined` when
 * the pipeline has more jobs than one query returns, so the caller can fetch them all.
 *
 * @category Internal
 */
export function mapGitlabIncludeJobs({
    pipeline,
    origin,
}: Readonly<{
    pipeline: Readonly<GitlabIncludeNode['headPipeline']>;
    origin: string;
}>) {
    if (!pipeline?.jobs) {
        return [];
    } else if (pipeline.jobs.pageInfo.hasNextPage) {
        return undefined;
    } else {
        const ciRunId = String(parseGitlabGlobalId(pipeline.id));

        return pipeline.jobs.nodes.map((job): Check => {
            const outcome = mapGitlabCiOutcome({
                status: job.status?.toLowerCase() || '',
                allow_failure: job.allowFailure,
            });

            return {
                name: job.name || '',
                workflowName: undefined,
                isRequired: false,
                state: rollUpCheckState(outcome),
                ...outcome,
                description: '',
                url: job.webPath ? new URL(job.webPath, origin).href : '',
                startedAt: job.startedAt ? createUtcFullDate(job.startedAt) : undefined,
                ciRunId,
            };
        });
    }
}

enum GitlabMergeabilityStatus {
    Failed = 'FAILED',
}

/**
 * The lowercase identifiers of the merge request's failed mergeability checks.
 *
 * @category Internal
 */
export function findGitlabFailedChecks(
    node: Readonly<Pick<GitlabIncludeNode, 'mergeabilityChecks'>>,
) {
    return (node.mergeabilityChecks || [])
        .filter((mergeabilityCheck) => mergeabilityCheck.status === GitlabMergeabilityStatus.Failed)
        .map((mergeabilityCheck) => mergeabilityCheck.identifier.toLowerCase());
}

/**
 * Whether `error` is GitLab rejecting the include query because the server has no approval fields,
 * as GitLab Community Edition's GraphQL schema has none. GraphQL names the missing field and type
 * in its validation message.
 *
 * @category Internal
 */
export function isGitlabMissingApprovalFieldsError(error: unknown) {
    return (
        error instanceof GitlabGraphqlError &&
        error.errors.some((entry) => {
            return /Field '(?:approvalsRequired|approvalsLeft|approvedBy)' doesn't exist on type 'MergeRequest'/.test(
                entry.message,
            );
        })
    );
}

/**
 * Converts a REST approvals response to the approval fields of the include query's node, for
 * servers whose GraphQL doesn't have them.
 *
 * @category Internal
 */
export function mapGitlabRestApprovalFields(
    approvals: Readonly<typeof gitlabApprovalsShape.runtimeType>,
) {
    return {
        approvalsRequired: approvals.approvals_required,
        approvalsLeft: approvals.approvals_left,
        approvedBy: {
            nodes: approvals.approved_by.map(({user}) => {
                return {
                    username: user.username,
                    name: user.name,
                    avatarUrl: user.avatar_url,
                    webUrl: user.web_url,
                    bot: !!user.bot,
                };
            }),
        },
    } satisfies Pick<GitlabIncludeNode, 'approvalsRequired' | 'approvalsLeft' | 'approvedBy'>;
}

/**
 * Builds the merge request's review gate. GitLab Community Edition reports no approval counts, so
 * they're `undefined` there. A change request blocks merging only when the project turns that on,
 * which needs GitLab Premium, and its mergeability check fails only then.
 *
 * @category Internal
 */
export function mapGitlabReviewGate(
    node: Readonly<
        Pick<GitlabIncludeNode, 'approvalsRequired' | 'approvalsLeft' | 'mergeabilityChecks'>
    >,
) {
    return createReviewGate({
        approvalsRequired: node.approvalsRequired ?? undefined,
        approvalCount:
            node.approvalsRequired == undefined || node.approvalsLeft == undefined
                ? undefined
                : node.approvalsRequired - node.approvalsLeft,
        isBlockedByChangeRequest: findGitlabFailedChecks(node).includes(
            GitlabDetailedMergeStatus.RequestedChanges,
        ),
    });
}

/**
 * The body of the system note GitLab posts when a merge request is marked ready, as written in
 * `gitlab-org/gitlab` `app/services/system_notes/merge_requests_service.rb`. GitLab itself finds
 * these notes by this text.
 */
const readyNoteBody = 'marked this merge request as **ready**';

/**
 * Whether a note is the system note for marking the merge request ready.
 *
 * @category Internal
 */
export function isGitlabReadyNote(note: Readonly<typeof gitlabSystemNoteShape.runtimeType>) {
    return note.system && note.body === readyNoteBody;
}

/**
 * When the merge request was last marked ready, from its notes in any order.
 *
 * @category Internal
 */
export function findGitlabMarkedReadyAt(
    notes: ReadonlyArray<Readonly<typeof gitlabSystemNoteShape.runtimeType>>,
) {
    return notes
        .filter(isGitlabReadyNote)
        .map((note) => createUtcFullDate(note.created_at))
        .toSorted((first, second) => toTimestamp(first) - toTimestamp(second))
        .at(-1);
}

/**
 * The merge request's thread counts. GitLab counts resolvable discussions, which include threads
 * that aren't on a file.
 *
 * @category Internal
 */
export function mapGitlabThreadCounts(
    node: Readonly<
        Pick<GitlabIncludeNode, 'resolvedDiscussionsCount' | 'resolvableDiscussionsCount'>
    >,
) {
    return {
        resolved: node.resolvedDiscussionsCount ?? 0,
        total: node.resolvableDiscussionsCount ?? 0,
    };
}

/**
 * The merge request's {@link PullRequestInclude.DiffStats} fields.
 *
 * @category Internal
 */
export function mapGitlabDiffStats(
    node: Readonly<Pick<GitlabIncludeNode, 'diffStatsSummary' | 'commitCount'>>,
) {
    return {
        diffStats: node.diffStatsSummary
            ? {
                  additions: node.diffStatsSummary.additions,
                  deletions: node.diffStatsSummary.deletions,
                  changedFiles: node.diffStatsSummary.fileCount,
              }
            : undefined,
        commitCount: node.commitCount ?? undefined,
    };
}
