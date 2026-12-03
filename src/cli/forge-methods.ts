import {createUtcFullDate} from 'date-vir';
import {
    assertWrapValidShape,
    checkValidShape,
    defineShape,
    intersectShape,
    pickShape,
    type Shape,
} from 'object-shape-tester';
import {
    addAssigneesParamsShape,
    addPendingReviewCommentsParamsShape,
    ciRunIdParamsShape,
    createIssueCommentParamsShape,
    createPullRequestParamsShape,
    createReleaseParamsShape,
    createReviewParamsShape,
    findPullRequestForCommitParamsShape,
    getFileContentsParamsShape,
    getJobLogParamsShape,
    getPullRequestDetailsParamsShape,
    getPullRequestParamsShape,
    getReleaseByTagParamsShape,
    getReviewParamsShape,
    listAuthoredItemsParamsShape,
    listCiRunsParamsShape,
    listPullRequestItemsParamsShape,
    listPullRequestsParamsShape,
    listReviewCommentsParamsShape,
    listReviewThreadsParamsShape,
    markFilesViewedParamsShape,
    matchPullRequestUrlParamsShape,
    mergePullRequestParamsShape,
    pullRequestNumberParamsShape,
    renderMarkdownParamsShape,
    replyToThreadParamsShape,
    requestReviewersParamsShape,
    searchPullRequestsParamsShape,
    setReactionParamsShape,
    setThreadResolvedParamsShape,
    submitPendingReviewParamsShape,
    updatePullRequestParamsShape,
    updateReleaseParamsShape,
    uploadReleaseAssetParamsShape,
    type GitForge,
} from '../forge/git-forge.js';

/**
 * Every `GitForge` method the CLI's `call` command can run. Each value is the method's name.
 *
 * @category Internal
 */
export enum ForgeMethodName {
    GetCapabilities = 'getCapabilities',
    GetCurrentUser = 'getCurrentUser',
    CheckAuth = 'checkAuth',
    GetRateLimit = 'getRateLimit',
    GetRepo = 'getRepo',
    GetPullRequest = 'getPullRequest',
    ListPullRequests = 'listPullRequests',
    SearchPullRequests = 'searchPullRequests',
    ListReviews = 'listReviews',
    GetReview = 'getReview',
    GetLatestVerdicts = 'getLatestVerdicts',
    GetPendingReview = 'getPendingReview',
    ListReviewComments = 'listReviewComments',
    ListIssueComments = 'listIssueComments',
    CreateReview = 'createReview',
    AddPendingReviewComments = 'addPendingReviewComments',
    SubmitPendingReview = 'submitPendingReview',
    CreateIssueComment = 'createIssueComment',
    UpdatePullRequest = 'updatePullRequest',
    AddAssignees = 'addAssignees',
    RequestReviewers = 'requestReviewers',
    MarkFilesViewed = 'markFilesViewed',
    GetPullRequestDetails = 'getPullRequestDetails',
    ListReviewThreads = 'listReviewThreads',
    ReplyToThread = 'replyToThread',
    SetThreadResolved = 'setThreadResolved',
    SetReaction = 'setReaction',
    MergePullRequest = 'mergePullRequest',
    FindPullRequestForCommit = 'findPullRequestForCommit',
    GetReleaseByTag = 'getReleaseByTag',
    CreateRelease = 'createRelease',
    UpdateRelease = 'updateRelease',
    UploadReleaseAsset = 'uploadReleaseAsset',
    ListCiRuns = 'listCiRuns',
    ListCiJobs = 'listCiJobs',
    DeleteCiRun = 'deleteCiRun',
    RerunFailedJobs = 'rerunFailedJobs',
    GetJobLog = 'getJobLog',
    CreatePullRequest = 'createPullRequest',
    ListChangedFiles = 'listChangedFiles',
    RenderMarkdown = 'renderMarkdown',
    GetFileContents = 'getFileContents',
    MatchPullRequestUrl = 'matchPullRequestUrl',
}

type ForgeMethodCaller = (forge: GitForge, rawParams: unknown) => Promise<unknown>;

const isoCreatedAfterShape = defineShape({
    createdAfter: '',
});

/**
 * Checks `rawParams` against `paramsShape`, rejecting unknown keys so a typo in a param name fails
 * instead of being silently ignored.
 */
function withParams<const ParamsShape extends Shape>(
    paramsShape: ParamsShape,
    call: (forge: GitForge, params: ParamsShape['runtimeType']) => Promise<unknown>,
): ForgeMethodCaller {
    return async (forge, rawParams) => {
        return await call(
            forge,
            assertWrapValidShape(rawParams, paramsShape, {
                preventExtraKeys: true,
            }),
        );
    };
}

const forgeMethodCallers: Readonly<Record<ForgeMethodName, ForgeMethodCaller>> = {
    async [ForgeMethodName.GetCapabilities](forge) {
        return await forge.getCapabilities();
    },
    async [ForgeMethodName.GetCurrentUser](forge) {
        return await forge.getCurrentUser();
    },
    async [ForgeMethodName.CheckAuth](forge) {
        return await forge.checkAuth();
    },
    async [ForgeMethodName.GetRateLimit](forge) {
        return await forge.getRateLimit();
    },
    async [ForgeMethodName.GetRepo](forge) {
        return await forge.getRepo();
    },
    [ForgeMethodName.GetPullRequest]: withParams(
        getPullRequestParamsShape,
        async (forge, params) => await forge.getPullRequest(params),
    ),
    [ForgeMethodName.ListPullRequests]: withParams(
        listPullRequestsParamsShape,
        async (forge, params) => await forge.listPullRequests(params),
    ),
    async [ForgeMethodName.SearchPullRequests](forge, rawParams) {
        return await forge.searchPullRequests(
            assertWrapValidShape(
                /** JSON can't hold a `FullDate`, so `createdAfter` arrives as an ISO 8601 string. */
                checkValidShape(rawParams, isoCreatedAfterShape)
                    ? {
                          ...rawParams,
                          createdAfter: createUtcFullDate(rawParams.createdAfter),
                      }
                    : rawParams,
                searchPullRequestsParamsShape,
                {
                    preventExtraKeys: true,
                },
            ),
        );
    },
    [ForgeMethodName.ListReviews]: withParams(
        listAuthoredItemsParamsShape,
        async (forge, params) => await forge.listReviews(params),
    ),
    [ForgeMethodName.GetReview]: withParams(
        getReviewParamsShape,
        async (forge, params) => await forge.getReview(params),
    ),
    [ForgeMethodName.GetLatestVerdicts]: withParams(
        pullRequestNumberParamsShape,
        async (forge, params) => await forge.getLatestVerdicts(params),
    ),
    [ForgeMethodName.GetPendingReview]: withParams(
        pullRequestNumberParamsShape,
        async (forge, params) => await forge.getPendingReview(params),
    ),
    [ForgeMethodName.ListReviewComments]: withParams(
        listReviewCommentsParamsShape,
        async (forge, params) => await forge.listReviewComments(params),
    ),
    [ForgeMethodName.ListIssueComments]: withParams(
        listAuthoredItemsParamsShape,
        async (forge, params) => await forge.listIssueComments(params),
    ),
    [ForgeMethodName.CreateReview]: withParams(
        createReviewParamsShape,
        async (forge, params) => await forge.createReview(params),
    ),
    [ForgeMethodName.AddPendingReviewComments]: withParams(
        addPendingReviewCommentsParamsShape,
        async (forge, params) => await forge.addPendingReviewComments(params),
    ),
    [ForgeMethodName.SubmitPendingReview]: withParams(
        submitPendingReviewParamsShape,
        async (forge, params) => await forge.submitPendingReview(params),
    ),
    [ForgeMethodName.CreateIssueComment]: withParams(
        createIssueCommentParamsShape,
        async (forge, params) => await forge.createIssueComment(params),
    ),
    [ForgeMethodName.UpdatePullRequest]: withParams(
        updatePullRequestParamsShape,
        async (forge, params) => await forge.updatePullRequest(params),
    ),
    [ForgeMethodName.AddAssignees]: withParams(
        addAssigneesParamsShape,
        async (forge, params) => await forge.addAssignees(params),
    ),
    [ForgeMethodName.RequestReviewers]: withParams(
        requestReviewersParamsShape,
        async (forge, params) => await forge.requestReviewers(params),
    ),
    [ForgeMethodName.MarkFilesViewed]: withParams(
        markFilesViewedParamsShape,
        async (forge, params) => await forge.markFilesViewed(params),
    ),
    [ForgeMethodName.GetPullRequestDetails]: withParams(
        getPullRequestDetailsParamsShape,
        async (forge, params) => await forge.getPullRequestDetails(params),
    ),
    [ForgeMethodName.ListReviewThreads]: withParams(
        listReviewThreadsParamsShape,
        async (forge, params) => await forge.listReviewThreads(params),
    ),
    [ForgeMethodName.ReplyToThread]: withParams(
        replyToThreadParamsShape,
        async (forge, params) => await forge.replyToThread(params),
    ),
    [ForgeMethodName.SetThreadResolved]: withParams(
        setThreadResolvedParamsShape,
        async (forge, params) => await forge.setThreadResolved(params),
    ),
    [ForgeMethodName.SetReaction]: withParams(
        setReactionParamsShape,
        async (forge, params) => await forge.setReaction(params),
    ),
    [ForgeMethodName.MergePullRequest]: withParams(
        mergePullRequestParamsShape,
        async (forge, params) => await forge.mergePullRequest(params),
    ),
    [ForgeMethodName.FindPullRequestForCommit]: withParams(
        findPullRequestForCommitParamsShape,
        async (forge, params) => await forge.findPullRequestForCommit(params),
    ),
    [ForgeMethodName.GetReleaseByTag]: withParams(
        getReleaseByTagParamsShape,
        async (forge, params) => await forge.getReleaseByTag(params),
    ),
    [ForgeMethodName.CreateRelease]: withParams(
        createReleaseParamsShape,
        async (forge, params) => await forge.createRelease(params),
    ),
    [ForgeMethodName.UpdateRelease]: withParams(
        updateReleaseParamsShape,
        async (forge, params) => await forge.updateRelease(params),
    ),
    /** `Uint8Array` isn't JSON, so the bytes arrive as base64. */
    async [ForgeMethodName.UploadReleaseAsset](forge, rawParams) {
        const {base64, ...params} = assertWrapValidShape(
            rawParams,
            intersectShape(
                pickShape(uploadReleaseAssetParamsShape, {
                    releaseId: true,
                    name: true,
                    contentType: true,
                }),
                defineShape({
                    base64: '',
                }),
            ),
            {
                preventExtraKeys: true,
            },
        );
        if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
            throw new Error('uploadReleaseAsset base64 is not valid base64.');
        }
        return await forge.uploadReleaseAsset({
            ...params,
            contents: Uint8Array.from(Buffer.from(base64, 'base64')),
        });
    },
    [ForgeMethodName.ListCiRuns]: withParams(
        listCiRunsParamsShape,
        async (forge, params) => await forge.listCiRuns(params),
    ),
    [ForgeMethodName.ListCiJobs]: withParams(
        ciRunIdParamsShape,
        async (forge, params) => await forge.listCiJobs(params),
    ),
    [ForgeMethodName.DeleteCiRun]: withParams(
        ciRunIdParamsShape,
        async (forge, params) => await forge.deleteCiRun(params),
    ),
    [ForgeMethodName.RerunFailedJobs]: withParams(
        ciRunIdParamsShape,
        async (forge, params) => await forge.rerunFailedJobs(params),
    ),
    [ForgeMethodName.GetJobLog]: withParams(
        getJobLogParamsShape,
        async (forge, params) => await forge.getJobLog(params),
    ),
    [ForgeMethodName.CreatePullRequest]: withParams(
        createPullRequestParamsShape,
        async (forge, params) => await forge.createPullRequest(params),
    ),
    [ForgeMethodName.ListChangedFiles]: withParams(
        listPullRequestItemsParamsShape,
        async (forge, params) => await forge.listChangedFiles(params),
    ),
    [ForgeMethodName.RenderMarkdown]: withParams(
        renderMarkdownParamsShape,
        async (forge, params) => await forge.renderMarkdown(params),
    ),
    /** `Uint8Array` isn't JSON, so the bytes are sent as base64. */
    [ForgeMethodName.GetFileContents]: withParams(
        getFileContentsParamsShape,
        async (forge, params) => {
            const contents = await forge.getFileContents(params);

            return contents
                ? {
                      byteLength: contents.bytes.byteLength,
                      text: contents.text,
                      base64: Buffer.from(contents.bytes).toString('base64'),
                  }
                : undefined;
        },
    ),
    [ForgeMethodName.MatchPullRequestUrl]: withParams(
        matchPullRequestUrlParamsShape,
        async (forge, params) => await Promise.resolve(forge.matchPullRequestUrl(params)),
    ),
};

/**
 * Runs one `GitForge` method with params parsed from JSON.
 *
 * @category Internal
 * @throws `Error` When `rawParams` doesn't match the method's params.
 */
export async function callForgeMethod({
    forge,
    methodName,
    rawParams,
}: Readonly<{
    forge: GitForge;
    methodName: ForgeMethodName;
    /** Parsed JSON. Ignored by methods that take no params. */
    rawParams: unknown;
}>) {
    return await forgeMethodCallers[methodName](forge, rawParams);
}
