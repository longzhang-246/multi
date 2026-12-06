import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { InputDevice, InputLease } from './types';

export class InputLeaseError extends Error {
  constructor(
    message: string,
    public readonly code: 'busy' | 'expired' | 'not_owner' | 'invalid' = 'busy',
  ) {
    super(message);
    this.name = 'InputLeaseError';
  }
}

const ALL_DEVICES: InputDevice[] = ['keyboard', 'mouse', 'clipboard'];

/**
 * 单进程内的原子输入租约。C2 共享桌面必须一次性获取键鼠/剪贴板；
 * C1 终端输入不经过这里，因此不会争抢物理输入。
 */
export class InputBroker extends EventEmitter {
  private lease: InputLease | null = null;
  private timer: NodeJS.Timeout | null = null;
  private readonly defaultTtlMs: number;

  constructor(defaultTtlMs = 30000) {
    super();
    this.defaultTtlMs = defaultTtlMs;
  }

  current(): InputLease | null {
    this.expireIfNeeded();
    return this.lease;
  }

  private expireIfNeeded(): void {
    if (this.lease && new Date(this.lease.expiresAt).getTime() <= Date.now()) {
      const expired = this.lease;
      this.lease = null;
      if (this.timer) clearTimeout(this.timer);
      this.timer = null;
      this.emit('released', expired);
    }
  }

  tryAcquire(
    sessionId: string,
    agentId: string,
    devices: InputDevice[] = ALL_DEVICES,
    ttlMs = this.defaultTtlMs,
    force = false,
  ): InputLease | null {
    this.expireIfNeeded();
    const wanted = [...new Set(devices)];
    if (!wanted.length || wanted.some((device) => !ALL_DEVICES.includes(device))) {
      throw new InputLeaseError('输入设备参数无效', 'invalid');
    }
    if (this.lease) {
      if (this.lease.ownerSessionId === sessionId) return this.renew(this.lease.id, ttlMs);
      if (!force) return null;
      this.release(this.lease.id, 'forced');
    }
    const acquiredAt = new Date();
    const lease: InputLease = {
      id: `lease_${randomUUID().slice(0, 12)}`,
      ownerAgentId: agentId,
      ownerSessionId: sessionId,
      devices: wanted,
      acquiredAt: acquiredAt.toISOString(),
      expiresAt: new Date(acquiredAt.getTime() + Math.max(1000, ttlMs)).toISOString(),
    };
    this.lease = lease;
    this.timer = setTimeout(() => {
      this.expireIfNeeded();
    }, Math.max(1000, ttlMs));
    this.timer.unref();
    this.emit('acquired', lease);
    return lease;
  }

  acquire(
    sessionId: string,
    agentId: string,
    devices: InputDevice[] = ALL_DEVICES,
    ttlMs = this.defaultTtlMs,
    force = false,
  ): InputLease {
    const lease = this.tryAcquire(sessionId, agentId, devices, ttlMs, force);
    if (!lease) throw new InputLeaseError('桌面输入设备正被其他 Agent 持有', 'busy');
    return lease;
  }

  renew(leaseId: string, ttlMs = this.defaultTtlMs): InputLease {
    this.expireIfNeeded();
    if (!this.lease || this.lease.id !== leaseId) {
      throw new InputLeaseError('租约不存在或已不属于当前会话', 'not_owner');
    }
    const expiresAt = new Date(Date.now() + Math.max(1000, ttlMs)).toISOString();
    this.lease = { ...this.lease, expiresAt };
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => this.expireIfNeeded(), Math.max(1000, ttlMs));
    this.timer.unref();
    return this.lease;
  }

  release(leaseId: string, reason = 'released'): void {
    this.expireIfNeeded();
    if (!this.lease || this.lease.id !== leaseId) return;
    const released = this.lease;
    this.lease = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.emit('released', { ...released, reason });
  }

  /** 仅人工接管使用：释放当前租约并立即取得新租约（调用方必须先暂停 Agent）。 */
  forceTakeover(sessionId: string, agentId: string): InputLease {
    return this.acquire(sessionId, agentId, ALL_DEVICES, this.defaultTtlMs, true);
  }

  releaseAll(): void {
    if (this.lease) this.release(this.lease.id, 'shutdown');
  }
}
