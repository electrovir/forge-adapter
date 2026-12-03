import {HttpMethod} from '@augment-vir/common';
import {defineShape} from 'object-shape-tester';
import {ForgeCapability} from '../../data/forge-capability.js';
import {ForgeType} from '../../data/forge-type.js';
import {
    type AddAssigneesParams,
    type CiRunIdParams,
    type GitForgeParams,
    type ListCiRunsParams,
    type ListPullRequestsParams,
    type ReplyToThreadParams,
} from '../../forge/git-forge.js';
import {repoPaths} from '../../http/repo-paths.js';
import {
    GiteaBaseForge,
    giteaCapabilityVersions,
    type GiteaCapabilityVersions,
    type GiteaForge,
} from '../gitea/gitea-forge.js';
import {mapGiteaThreadComment, parseGiteaThreadId} from '../gitea/gitea-review-thread.js';
import {giteaReviewCommentShape} from '../gitea/gitea-review.js';
import {
    forgejoCiJobShape,
    forgejoCiRunPageShape,
    mapForgejoCiJob,
    mapForgejoCiRun,
} from './forgejo-ci.js';

/**
 * `GitForge` for Forgejo, such as codeberg.org or a self-hosted server. Same as {@link GiteaForge},
 * with the same gaps, since Forgejo kept Gitea's API. The repo host defaults to codeberg.org, and
 * CLI auth reads the login saved by `fj auth login`.
 *
 * @category Main
 */
export class ForgejoForge extends GiteaBaseForge {
    protected override readonly isThreadPerReview = true;
    /**
     * Forgejo numbers its versions separately from Gitea, from 7.0 on. The `+gitea-x.y` suffix in
     * its `/version` is a compatibility claim that doesn't cover Gitea's newer routes.
     */
    protected override readonly capabilityVersions: GiteaCapabilityVersions = {
        ...giteaCapabilityVersions,
        /** `implementReplyToThread` posts to a review's comments, which Forgejo added in 7.0. */
        [ForgeCapability.ReplyToThread]: {
            major: 7,
            minor: 0,
        },
        /** Forgejo 7.0 is based on Gitea 1.22, which added the `fast-forward-only` merge style. */
        [ForgeCapability.FastForwardMerge]: {
            major: 7,
            minor: 0,
        },
        /** Forgejo's main branch has the resolve routes, but no release up to 17 does. */
        [ForgeCapability.SetThreadResolved]: {
            major: 18,
            minor: 0,
        },
        /**
         * `GET /repos/{owner}/{repo}/actions/runs` is older, from 12.0, but the routes for a run's
         * jobs, deleting a run, and job logs all arrived in 16.0.
         */
        [ForgeCapability.CiRuns]: {
            major: 16,
            minor: 0,
        },
        /** `DELETE /repos/{owner}/{repo}/actions/runs/{run_id}` */
        [ForgeCapability.DeleteCiRun]: {
            major: 16,
            minor: 0,
        },
        /** Forgejo can rerun a whole run or one job, but has no route for rerunning failed jobs. */
        [ForgeCapability.RerunFailedJobs]: false,
        /** `GET /repos/{owner}/{repo}/actions/jobs/{job_id}/logs` */
        [ForgeCapability.CiJobLogs]: {
            major: 16,
            minor: 0,
        },
    };

    constructor(params: Readonly<GitForgeParams>) {
        super(params, ForgeType.Forgejo);
    }

    /**
     * Forgejo has no route for adding assignees, only for replacing them all, so an assignee added
     * by someone else between the read and the write here is dropped.
     */
    public override async addAssignees(params: Readonly<AddAssigneesParams>) {
        await this.addAssigneesByReplacing(params);
    }

    /**
     * Codeberg doesn't serve the replies route yet, so the reply is added to the thread's first
     * review at the same file and line, which is how Forgejo's own web UI replies.
     */
    protected override async implementReplyToThread({
        pullRequestNumber,
        threadId,
        body,
    }: Readonly<ReplyToThreadParams>) {
        const {reviewId, commentId} = parseGiteaThreadId(threadId);
        const parent = (await this.fetchReviewComments(pullRequestNumber, reviewId)).find(
            (comment) => String(comment.id) === commentId,
        );

        if (!parent) {
            throw new Error(
                `Review thread '${threadId}' wasn't found on pull request #${pullRequestNumber}.`,
            );
        }

        const comment = await this.rest({
            method: HttpMethod.Post,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'pulls',
                    pullRequestNumber,
                    'reviews',
                    reviewId,
                    'comments',
                ],
            }),
            body: {
                body,
                path: parent.path,
                new_position: parent.position,
                old_position: parent.original_position,
                extra_lines_count: parent.extra_lines_count,
            },
            responseShape: giteaReviewCommentShape,
        });

        return mapGiteaThreadComment({
            comment,
            reactions: [],
        });
    }

    /** Forgejo's runs list has a different shape from Gitea's, and filters by workflow itself. */
    protected override async implementListCiRuns({
        workflow,
        branch,
        maxCount = Infinity,
    }: Readonly<ListCiRunsParams>) {
        return await this.collectRestPages({
            maxCount,
            fetchRawPage: async (pageSearch) => {
                const {headers, body} = await this.request({
                    method: HttpMethod.Get,
                    paths: repoPaths({
                        repo: this.requireRepo(),
                        paths: [
                            'actions',
                            'runs',
                        ],
                    }),
                    search: {
                        ...pageSearch,
                        workflow_id: workflow,
                        ref: branch && `refs/heads/${branch}`,
                    },
                    responseShape: forgejoCiRunPageShape,
                    isRetryable: true,
                });

                return {
                    headers,
                    body: body.workflow_runs || [],
                };
            },
            mapItems(runs) {
                return runs.map(mapForgejoCiRun);
            },
        });
    }

    /** Forgejo answers with every job in a plain array, with no paging. */
    protected override async implementListCiJobs({ciRunId}: Readonly<CiRunIdParams>) {
        const jobs = await this.rest({
            method: HttpMethod.Get,
            paths: repoPaths({
                repo: this.requireRepo(),
                paths: [
                    'actions',
                    'runs',
                    ciRunId,
                    'jobs',
                ],
            }),
            responseShape: defineShape([
                forgejoCiJobShape,
            ]),
            isRetryable: true,
        });

        return jobs.map(mapForgejoCiJob);
    }

    /** Forgejo filters by both branches, where Gitea only filters by the base branch. */
    protected override createBranchFilterSearch({
        baseBranch,
        headBranch,
    }: Readonly<Pick<ListPullRequestsParams, 'baseBranch' | 'headBranch'>>) {
        return {
            base: baseBranch,
            head: headBranch,
        };
    }
}
