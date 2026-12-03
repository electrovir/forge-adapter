import {describe, itCases} from '@augment-vir/test';
import {createReviewGate, ReviewGateState} from './review-gate.js';

describe(createReviewGate.name, () => {
    itCases(createReviewGate, [
        {
            it: 'needs more approvals',
            input: {
                approvalsRequired: 2,
                approvalCount: 1,
                isBlockedByChangeRequest: false,
            },
            expect: {
                state: ReviewGateState.ReviewRequired,
                approvalsRequired: 2,
                approvalsLeft: 1,
            },
        },
        {
            it: 'approves once enough approvals count',
            input: {
                approvalsRequired: 1,
                approvalCount: 3,
                isBlockedByChangeRequest: false,
            },
            expect: {
                state: ReviewGateState.Approved,
                approvalsRequired: 1,
                approvalsLeft: 0,
            },
        },
        {
            it: 'puts a blocking change request first',
            input: {
                approvalsRequired: 1,
                approvalCount: 1,
                isBlockedByChangeRequest: true,
            },
            expect: {
                state: ReviewGateState.ChangesRequested,
                approvalsRequired: 1,
                approvalsLeft: 0,
            },
        },
        {
            it: 'requires nothing when no approvals are required',
            input: {
                approvalsRequired: 0,
                approvalCount: undefined,
                isBlockedByChangeRequest: false,
            },
            expect: {
                state: ReviewGateState.NotRequired,
                approvalsRequired: 0,
                approvalsLeft: 0,
            },
        },
        {
            it: "won't guess when a change request's effect is hidden",
            input: {
                approvalsRequired: 0,
                approvalCount: 0,
                isBlockedByChangeRequest: undefined,
            },
            expect: {
                state: undefined,
                approvalsRequired: 0,
                approvalsLeft: 0,
            },
        },
        {
            it: "won't guess when the approval count is unknown",
            input: {
                approvalsRequired: 2,
                approvalCount: undefined,
                isBlockedByChangeRequest: false,
            },
            expect: {
                state: undefined,
                approvalsRequired: 2,
                approvalsLeft: undefined,
            },
        },
    ]);
});
