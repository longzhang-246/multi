import { HOST_EXECUTION_DENIED } from './external-execution-policy';

export interface WorkBuddyQuota {
  ok: boolean;
  credits?: number;
  packages?: Array<{ name: string; remaining: number; total: number }>;
  checkedIn?: boolean;
  claimed?: boolean;
  dailyCredit?: number;
  streakDays?: number;
  error?: string;
  fetchedAt?: string;
}

export async function readWorkBuddyQuota(): Promise<WorkBuddyQuota> {
  return {ok:false,error:HOST_EXECUTION_DENIED};
}
