/**
 * Operations that only some forges support. Check `GitForge.getCapabilities()` before calling the
 * matching method: forges without the capability throw `UnsupportedForgeOperationError`.
 *
 * @category Internal
 */
export enum ForgeCapability {
    /** `GitForge.addPendingReviewComments` */
    AddPendingReviewComments = 'add-pending-review-comments',
    /** `GitForge.markFilesViewed` */
    MarkFilesViewed = 'mark-files-viewed',
    /** `GitForge.replyToThread` */
    ReplyToThread = 'reply-to-thread',
    /** `GitForge.setThreadResolved` */
    SetThreadResolved = 'set-thread-resolved',
    /** `GitForge.setReaction` */
    SetReaction = 'set-reaction',
    /**
     * Review comments without a `line`, in `GitForge.createReview` and
     * `GitForge.addPendingReviewComments`. `false` on Gitea and Forgejo.
     */
    FileReviewComments = 'file-review-comments',
    /** `MergeMethod.FastForward` in `GitForge.mergePullRequest`. `false` on GitHub. */
    FastForwardMerge = 'fast-forward-merge',
    /** `MergeMethod.Rebase` in `GitForge.mergePullRequest`. `false` on GitLab. */
    RebaseMerge = 'rebase-merge',
    /** `teamSlugs` in `GitForge.requestReviewers`. `false` on GitLab. */
    TeamReviewRequests = 'team-review-requests',
    /**
     * `isDraft` and `isPrerelease` in `GitForge.createRelease` and `GitForge.updateRelease`.
     * `false` on GitLab.
     */
    ReleaseDraftsAndPrereleases = 'release-drafts-and-prereleases',
    /** `isLatest` in `GitForge.createRelease` and `GitForge.updateRelease`. `true` on GitHub only. */
    SetReleaseLatest = 'set-release-latest',
    /** `GitForge.uploadReleaseAsset`. `false` on GitLab, which only links to files. */
    ReleaseAssets = 'release-assets',
    /** `GitForge.listCiRuns` and `GitForge.listCiJobs`. */
    CiRuns = 'ci-runs',
    /** `GitForge.deleteCiRun` */
    DeleteCiRun = 'delete-ci-run',
    /** `GitForge.rerunFailedJobs` */
    RerunFailedJobs = 'rerun-failed-jobs',
    /** `GitForge.getJobLog` */
    CiJobLogs = 'ci-job-logs',
}
