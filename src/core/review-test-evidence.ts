import { createHash } from 'node:crypto';
import { ReviewEvidencePacket } from './review-evidence-types';

export interface TestEvidenceAssessment {
  executed: boolean;
  passed: boolean;
  coversChangedFiles: boolean;
  canDetectPlantedDefect: 'PASS' | 'FAIL' | 'UNKNOWN';
  testCommand: string;
  exitCode: number | null;
  outputHash: string;
  changedFiles: string[];
  coveredFiles: string[];
  details: string[];
}

export interface PlantedDefectProbe {
  /** A deliberately broken variant must make the same test command fail. */
  executed: boolean;
  exitCode: number | null;
  output: string;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function assessTestEvidence(
  packet: ReviewEvidencePacket,
  plantedDefectProbe?: PlantedDefectProbe,
): TestEvidenceAssessment {
  const testOutput = packet.evidence.find((record) => record.kind === 'test_output');
  const testContent = packet.evidence
    .filter((record) => (record.kind === 'test_file' || record.kind === 'code_slice') && record.path && packet.testFiles.includes(record.path))
    .map((record) => record.content || '')
    .join('\n');
  const changedSourceFiles = packet.changedFiles.filter((file) => !packet.testFiles.includes(file));
  const coveredFiles = changedSourceFiles.filter((file) => {
    const base = file.split('/').pop() || file;
    const stem = base.replace(/\.[^.]+$/, '');
    return testContent.includes(file) || testContent.includes(base) || (stem.length >= 3 && testContent.includes(stem));
  });
  const coversChangedFiles = changedSourceFiles.length > 0 ? coveredFiles.length === changedSourceFiles.length : packet.testFiles.length > 0;
  const executed = Boolean(testOutput) && Boolean(packet.testCommand);
  const passed = executed && packet.testExitCode === 0;
  let canDetectPlantedDefect: TestEvidenceAssessment['canDetectPlantedDefect'] = 'UNKNOWN';
  if (plantedDefectProbe) {
    canDetectPlantedDefect = plantedDefectProbe.executed && plantedDefectProbe.exitCode !== 0 ? 'PASS' : 'FAIL';
  }
  const details: string[] = [];
  if (!executed) details.push('test command did not execute or test output evidence is missing');
  if (executed && !passed) details.push(`test command exited ${packet.testExitCode}`);
  if (!coversChangedFiles) details.push('test files do not reference every changed source file');
  if (!plantedDefectProbe) details.push('no planted-defect probe executed; cannot claim mutation detection');
  return {
    executed,
    passed,
    coversChangedFiles,
    canDetectPlantedDefect,
    testCommand: packet.testCommand,
    exitCode: packet.testExitCode,
    outputHash: sha256(packet.testOutput),
    changedFiles: changedSourceFiles,
    coveredFiles,
    details,
  };
}
