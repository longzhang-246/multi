export function normalizedEnvironmentReport(body:any) {
  const facts:any={};
  for(const name of ['schemaVersion','collectedAt','machine','executionIdentity','operatingSystem','network',
    'defender','visibleDrives','secureBootRegistryDword','firewall'])facts[name]=body.facts[name];
  return {sourceHead:body.sourceHead,packageManifestSha256:body.packageManifestSha256,
    inspectionToolSha256:body.inspectionToolSha256,facts,
    provenance:'REGISTERED_NODE_REPORTED_WINDOWS_API_FACTS',fileIsolation:'UNPROVEN',networkIsolation:'UNPROVEN',
    executionAuthorization:'NOT_GRANTED'};
}
