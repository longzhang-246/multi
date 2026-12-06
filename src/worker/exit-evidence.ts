import type { ObservedNodeExit } from './observed-agent';

/** Only bounded process facts and hashes may leave the guest; never paths, logs, configuration or credentials. */
export function nodeExitEvidence(receipt:ObservedNodeExit) {
  return {
    receiptId:receipt.receiptId,observerPid:receipt.observerPid,childPid:receipt.childPid,
    childStartFileTime:receipt.childStartFileTime,nodePid:receipt.nodePid,nodeStartFileTime:receipt.nodeStartFileTime,
    startedAt:receipt.startedAt,endedAt:receipt.endedAt,exitCode:receipt.exitCode,signal:receipt.signal,
    processCloseObserved:receipt.processCloseObserved,authorizationDenialObserved:receipt.authorizationDenialObserved,
    jobObjectId:receipt.jobObjectId,jobClosedAndEmpty:receipt.jobClosedAndEmpty,nodeExitVerified:receipt.nodeExitVerified,
    stdoutSha256:receipt.stdoutSha256,stderrSha256:receipt.stderrSha256,
    packageManifestSha256:receipt.packageManifestSha256,sourceHead:receipt.sourceHead,
  };
}
