import {assert} from '@augment-vir/assert';
import {getObjectTypedEntries, mapEnumToObject} from '@augment-vir/common';
import {describe, it} from '@augment-vir/test';
import {createUtcFullDate} from 'date-vir';
import {MergeMethod} from '../data/merge-method.js';
import {PullRequestInclude} from '../data/pull-request-include.js';
import {PullRequestState} from '../data/pull-request.js';
import {Reaction} from '../data/reaction.js';
import {ReviewVerdict} from '../data/review.js';
import {type GitForge} from '../forge/git-forge.js';
import {callForgeMethod, ForgeMethodName} from './forge-methods.js';

/** `forRepo` needs a repo object, which JSON params can't build into a usable call. */
type GitForgeMethodName = Exclude<
    {
        [Key in keyof GitForge]: GitForge[Key] extends (...args: any[]) => unknown ? Key : never;
    }[keyof GitForge],
    'forRepo'
>;

/** Answers every method call with the method's name and params, instead of calling a forge. */
function createEchoForge() {
    return mapEnumToObject(ForgeMethodName, (methodName) => {
        /** `any` lets the echo stand in for every method's return type, even a synchronous one. */
        return (params?: unknown): any => {
            return Promise.resolve({
                methodName,
                params,
            });
        };
    }) satisfies Pick<GitForge, GitForgeMethodName> as GitForge;
}

const comments = [
    {
        path: 'src/index.ts',
        line: 3,
        body: 'Rename this.',
    },
];

const validParams: Readonly<Record<ForgeMethodName, unknown>> = {
    [ForgeMethodName.GetCapabilities]: undefined,
    [ForgeMethodName.GetCurrentUser]: undefined,
    [ForgeMethodName.CheckAuth]: undefined,
    [ForgeMethodName.GetRateLimit]: undefined,
    [ForgeMethodName.GetRepo]: undefined,
    [ForgeMethodName.GetPullRequest]: {
        headBranch: 'feature',
    },
    [ForgeMethodName.ListPullRequests]: {
        state: PullRequestState.Open,
        include: {
            [PullRequestInclude.Checks]: true,
        },
    },
    [ForgeMethodName.SearchPullRequests]: {
        isInvolved: true,
        include: {
            [PullRequestInclude.Reviews]: true,
            [PullRequestInclude.MergeStatus]: true,
        },
    },
    [ForgeMethodName.ListReviews]: {
        pullRequestNumber: 5,
        maxCount: 2,
    },
    [ForgeMethodName.GetReview]: {
        pullRequestNumber: 5,
        reviewId: '20',
    },
    [ForgeMethodName.GetLatestVerdicts]: {
        pullRequestNumber: 5,
    },
    [ForgeMethodName.GetPendingReview]: {
        pullRequestNumber: 5,
    },
    [ForgeMethodName.ListReviewComments]: {
        pullRequestNumber: 5,
        reviewId: '20',
    },
    [ForgeMethodName.ListIssueComments]: {
        pullRequestNumber: 5,
    },
    [ForgeMethodName.CreateReview]: {
        pullRequestNumber: 5,
        commitSha: 'head-commit',
        verdict: ReviewVerdict.Comment,
        comments,
    },
    [ForgeMethodName.AddPendingReviewComments]: {
        pullRequestNumber: 5,
        reviewId: '20',
        comments,
    },
    [ForgeMethodName.SubmitPendingReview]: {
        pullRequestNumber: 5,
        reviewId: '20',
        verdict: ReviewVerdict.Approve,
    },
    [ForgeMethodName.CreateIssueComment]: {
        pullRequestNumber: 5,
        body: 'Thanks!',
    },
    [ForgeMethodName.UpdatePullRequest]: {
        pullRequestNumber: 5,
        title: 'New title',
    },
    [ForgeMethodName.AddAssignees]: {
        pullRequestNumber: 5,
        usernames: [
            'example-user',
        ],
    },
    [ForgeMethodName.RequestReviewers]: {
        pullRequestNumber: 5,
        teamSlugs: [
            'reviewers',
        ],
    },
    [ForgeMethodName.MarkFilesViewed]: {
        pullRequestNumber: 5,
        paths: [
            'src/index.ts',
        ],
    },
    [ForgeMethodName.GetPullRequestDetails]: {
        pullRequestNumber: 5,
    },
    [ForgeMethodName.ListReviewThreads]: {
        pullRequestNumber: 5,
    },
    [ForgeMethodName.ReplyToThread]: {
        pullRequestNumber: 5,
        threadId: 'thread-1',
        body: 'Done.',
    },
    [ForgeMethodName.SetThreadResolved]: {
        pullRequestNumber: 5,
        threadId: 'thread-1',
        isResolved: true,
    },
    [ForgeMethodName.SetReaction]: {
        pullRequestNumber: 5,
        commentId: 'comment-1',
        reaction: Reaction.Rocket,
        hasReacted: true,
    },
    [ForgeMethodName.MergePullRequest]: {
        pullRequestNumber: 5,
        method: MergeMethod.Squash,
        expectedHeadSha: 'head-commit',
    },
    [ForgeMethodName.FindPullRequestForCommit]: {
        commitSha: 'head-commit',
    },
    [ForgeMethodName.GetReleaseByTag]: {
        tagName: 'v1.0.0',
    },
    [ForgeMethodName.CreateRelease]: {
        tagName: 'v1.0.0',
        isDraft: true,
    },
    [ForgeMethodName.UpdateRelease]: {
        releaseId: '7',
        body: 'Notes.',
    },
    [ForgeMethodName.CreatePullRequest]: {
        title: 'Add thing',
        baseBranch: 'main',
        headBranch: 'feature',
        isDraft: true,
    },
    [ForgeMethodName.ListChangedFiles]: {
        pullRequestNumber: 5,
    },
    [ForgeMethodName.RenderMarkdown]: {
        text: 'Fixes #3',
    },
    [ForgeMethodName.ListCiRuns]: {
        workflow: 'tests.yml',
        branch: 'main',
    },
    [ForgeMethodName.ListCiJobs]: {
        ciRunId: '7',
    },
    [ForgeMethodName.DeleteCiRun]: {
        ciRunId: '7',
    },
    [ForgeMethodName.RerunFailedJobs]: {
        ciRunId: '7',
    },
    [ForgeMethodName.GetJobLog]: {
        jobId: '8',
    },
    [ForgeMethodName.UploadReleaseAsset]: {
        releaseId: '3',
        name: 'hi.txt',
        base64: 'aGk=',
    },
    [ForgeMethodName.GetFileContents]: {
        ref: 'main',
        path: 'README.md',
    },
    [ForgeMethodName.MatchPullRequestUrl]: {
        url: 'https://github.com/octo/repo/pull/5',
    },
};

describe(callForgeMethod.name, () => {
    it('has a ForgeMethodName for exactly every GitForge method', () => {
        assert.tsType<`${ForgeMethodName}`>().equals<GitForgeMethodName>();
    });
    it('passes valid params through to every method', async () => {
        const forge = createEchoForge();
        const entries = getObjectTypedEntries(validParams).filter(([methodName]) => {
            return (
                methodName !== ForgeMethodName.GetFileContents &&
                methodName !== ForgeMethodName.UploadReleaseAsset
            );
        });

        assert.deepEquals(
            await Promise.all(
                entries.map(
                    async ([
                        methodName,
                        rawParams,
                    ]) => {
                        return await callForgeMethod({
                            forge,
                            methodName,
                            rawParams,
                        });
                    },
                ),
            ),
            entries.map(
                ([
                    methodName,
                    rawParams,
                ]) => {
                    return {
                        methodName,
                        params: rawParams,
                    };
                },
            ),
        );
    });
    it('sends file contents as base64', async () => {
        assert.deepEquals(
            await callForgeMethod({
                forge: {
                    async getFileContents() {
                        return await Promise.resolve({
                            bytes: Uint8Array.from([
                                104,
                                105,
                            ]),
                            text: 'hi',
                        });
                    },
                } as unknown as GitForge,
                methodName: ForgeMethodName.GetFileContents,
                rawParams: validParams[ForgeMethodName.GetFileContents],
            }),
            {
                byteLength: 2,
                text: 'hi',
                base64: 'aGk=',
            },
        );
    });
    it('decodes release asset contents from base64', async () => {
        assert.deepEquals(
            await callForgeMethod({
                forge: createEchoForge(),
                methodName: ForgeMethodName.UploadReleaseAsset,
                rawParams: validParams[ForgeMethodName.UploadReleaseAsset],
            }),
            {
                methodName: ForgeMethodName.UploadReleaseAsset,
                params: {
                    releaseId: '3',
                    name: 'hi.txt',
                    contents: Uint8Array.from([
                        104,
                        105,
                    ]),
                },
            },
        );
    });
    it('rejects release asset contents that are not base64', async () => {
        await assert.throws(
            callForgeMethod({
                forge: createEchoForge(),
                methodName: ForgeMethodName.UploadReleaseAsset,
                rawParams: {
                    releaseId: '3',
                    name: 'hi.txt',
                    base64: '!!!not-base64@@',
                },
            }),
            {
                matchMessage: 'not valid base64',
            },
        );
    });
    it('sends nothing for a missing file', async () => {
        assert.isUndefined(
            await callForgeMethod({
                forge: {
                    async getFileContents() {
                        return await Promise.resolve(undefined);
                    },
                } as unknown as GitForge,
                methodName: ForgeMethodName.GetFileContents,
                rawParams: validParams[ForgeMethodName.GetFileContents],
            }),
        );
    });
    it('converts createdAfter from an ISO string', async () => {
        assert.deepEquals(
            await callForgeMethod({
                forge: createEchoForge(),
                methodName: ForgeMethodName.SearchPullRequests,
                rawParams: {
                    createdAfter: '2026-10-01T00:00:00.000Z',
                },
            }),
            {
                methodName: ForgeMethodName.SearchPullRequests,
                params: {
                    createdAfter: createUtcFullDate('2026-10-01T00:00:00.000Z'),
                },
            },
        );
    });
    it('rejects unknown, missing, and non-integer params', async () => {
        await Promise.all(
            [
                {
                    rawParams: {
                        pullRequestNumber: 5,
                        maxCont: 2,
                    },
                    matchMessage: '/maxCont: Unexpected property',
                },
                {
                    rawParams: {},
                    matchMessage: '/pullRequestNumber: Expected required property',
                },
                {
                    rawParams: {
                        pullRequestNumber: 5.5,
                    },
                    matchMessage: "/pullRequestNumber: Expected kind 'PositiveInteger'",
                },
                {
                    rawParams: {
                        pullRequestNumber: 5,
                        maxCount: -1,
                    },
                    matchMessage: "/maxCount: Expected kind 'MaxCount'",
                },
            ].map(async ({rawParams, matchMessage}) => {
                await assert.throws(
                    callForgeMethod({
                        forge: createEchoForge(),
                        methodName: ForgeMethodName.ListReviews,
                        rawParams,
                    }),
                    {
                        matchMessage,
                    },
                );
            }),
        );
    });
});
