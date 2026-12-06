import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  CollectorIdentity,
  EvidenceManifest,
  ReviewEvidencePacket,
  ReviewEvidenceRecord,
} from './review-evidence-types';

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, stable((value as Record<string, unknown>)[key])]));
  }
  return value;
}

function hash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
}

function hmac(value: string, key: string): string {
  return createHmac('sha256', key).update(value).digest('hex');
}

function packetPayload(packet: ReviewEvidencePacket): Omit<ReviewEvidencePacket, 'manifest' | 'manifestSignature'> {
  const { manifest, manifestSignature, ...payload } = packet;
  return payload;
}

function evidenceHash(record: ReviewEvidenceRecord): string {
  return hash(record);
}

export function createEvidenceManifest(
  packet: ReviewEvidencePacket,
  signingKey: string,
  previousManifestHash?: string,
): { manifest: EvidenceManifest; signature: string } {
  if (!signingKey || signingKey.length < 16) throw new Error('manifest signing key must be at least 16 chars');
  if (!packet.collector) throw new Error('packet.collector identity is required');
  const evidenceHashes = packet.evidence.map((record) => ({ evidenceId: record.evidenceId, sha256: evidenceHash(record) }));
  const manifestWithoutHash: Omit<EvidenceManifest, 'manifestHash'> = {
    schemaVersion: 1,
    taskId: packet.taskId,
    repositoryId: packet.repositoryId,
    reviewId: packet.reviewId,
    commitHash: packet.commitHash,
    createdAt: packet.createdAt,
    collector: packet.collector,
    evidenceIds: packet.evidence.map((record) => record.evidenceId),
    evidenceHashes,
    packetHash: hash(packetPayload(packet)),
    ...(previousManifestHash ? { previousManifestHash } : {}),
  };
  const manifest: EvidenceManifest = { ...manifestWithoutHash, manifestHash: hash(manifestWithoutHash) };
  return { manifest, signature: hmac(manifest.manifestHash, signingKey) };
}

export function attachEvidenceManifest(packet: ReviewEvidencePacket, signingKey: string, previousManifestHash?: string): EvidenceManifest {
  const { manifest, signature } = createEvidenceManifest(packet, signingKey, previousManifestHash);
  packet.manifest = manifest;
  packet.manifestSignature = signature;
  return manifest;
}

export interface ManifestVerification {
  valid: boolean;
  errors: string[];
}

export function verifyEvidenceManifest(
  packet: ReviewEvidencePacket,
  signingKey: string,
  previousManifest?: EvidenceManifest,
): ManifestVerification {
  const errors: string[] = [];
  const manifest = packet.manifest;
  if (!manifest) return { valid: false, errors: ['manifest missing'] };
  if (!packet.manifestSignature) errors.push('manifest signature missing');
  if (!packet.collector) errors.push('collector identity missing');
  if (manifest.taskId !== packet.taskId) errors.push('manifest taskId mismatch');
  if (manifest.repositoryId !== packet.repositoryId) errors.push('manifest repositoryId mismatch');
  if (manifest.reviewId !== packet.reviewId) errors.push('manifest reviewId mismatch');
  if (manifest.commitHash !== packet.commitHash) errors.push('manifest commitHash mismatch');
  if (manifest.createdAt !== packet.createdAt) errors.push('manifest createdAt mismatch');
  if (JSON.stringify(manifest.collector) !== JSON.stringify(packet.collector)) errors.push('manifest collector identity mismatch');
  const packetHash = hash(packetPayload(packet));
  if (manifest.packetHash !== packetHash) errors.push('packet hash mismatch');
  const ids = packet.evidence.map((record) => record.evidenceId);
  if (JSON.stringify(manifest.evidenceIds) !== JSON.stringify(ids)) errors.push('evidence id list mismatch');
  if (manifest.evidenceHashes.length !== packet.evidence.length) errors.push('evidence hash count mismatch');
  for (let index = 0; index < Math.min(manifest.evidenceHashes.length, packet.evidence.length); index += 1) {
    const expected = manifest.evidenceHashes[index];
    const record = packet.evidence[index];
    if (expected.evidenceId !== record.evidenceId || expected.sha256 !== evidenceHash(record)) errors.push(`evidence hash mismatch: ${record.evidenceId}`);
  }
  const { manifestHash, ...withoutHash } = manifest;
  if (manifestHash !== hash(withoutHash)) errors.push('manifest hash mismatch');
  if (packet.manifestSignature) {
    const expected = hmac(manifestHash, signingKey);
    const left = Buffer.from(expected, 'hex');
    const right = Buffer.from(packet.manifestSignature, 'hex');
    if (left.length !== right.length || !timingSafeEqual(left, right)) errors.push('manifest signature invalid');
  }
  if (previousManifest) {
    if (manifest.previousManifestHash !== previousManifest.manifestHash) errors.push('manifest chain previous hash mismatch');
  }
  return { valid: errors.length === 0, errors };
}
