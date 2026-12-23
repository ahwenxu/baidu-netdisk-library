export type ConvertTaskState = "idle" | "running" | "paused" | "cancelled";

export interface ConvertProgressInfo {
  /** 0 to 100 */
  percent: number;
  stage: string;
  detail?: string;
  indeterminate?: boolean;
}

export class ConvertCancelledError extends Error {
  constructor(message = "已取消转换") {
    super(message);
    this.name = "ConvertCancelledError";
  }
}

/**
 * Cooperative pause / resume / cancel controller shared by PDF & Word conversions.
 * Allows immediate cancellation during slow network downloads via `raceCancel()`
 * and clean mid-conversion pause/resume between pages or paragraphs via `checkpoint()`.
 */
export class ConvertTaskController {
  private state: ConvertTaskState = "running";
  private resumeWaiters: Array<() => void> = [];
  private cancelListeners: Array<() => void> = [];
  private stateListeners: Array<(state: ConvertTaskState) => void> = [];

  getState(): ConvertTaskState {
    return this.state;
  }

  isPaused(): boolean {
    return this.state === "paused";
  }

  isCancelled(): boolean {
    return this.state === "cancelled";
  }

  onStateChange(listener: (state: ConvertTaskState) => void): () => void {
    this.stateListeners.push(listener);
    return () => {
      this.stateListeners = this.stateListeners.filter((l) => l !== listener);
    };
  }

  private emitState(): void {
    for (const listener of this.stateListeners) {
      try {
        listener(this.state);
      } catch {
        // Ignore UI listener errors
      }
    }
  }

  pause(): void {
    if (this.state !== "running") return;
    this.state = "paused";
    this.emitState();
  }

  resume(): void {
    if (this.state !== "paused") return;
    this.state = "running";
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const wake of waiters) wake();
    this.emitState();
  }

  cancel(): void {
    if (this.state === "cancelled") return;
    this.state = "cancelled";
    const waiters = this.resumeWaiters;
    this.resumeWaiters = [];
    for (const wake of waiters) wake();
    const listeners = this.cancelListeners;
    this.cancelListeners = [];
    for (const fn of listeners) {
      try {
        fn();
      } catch {
        // Ignore cleanup errors
      }
    }
    this.emitState();
  }

  async checkpoint(): Promise<void> {
    if (this.state === "cancelled") {
      throw new ConvertCancelledError();
    }
    if (this.state === "paused") {
      await new Promise<void>((resolve) => {
        if (this.state !== "paused") {
          resolve();
          return;
        }
        this.resumeWaiters.push(resolve);
      });
      if (this.state === "cancelled") {
        throw new ConvertCancelledError();
      }
    }
  }

  /**
   * Race an un-cancellable async step (such as Obsidian `requestUrl`) against user cancel.
   * Rejects immediately with `ConvertCancelledError` when `cancel()` is invoked.
   */
  raceCancel<T>(promise: Promise<T>): Promise<T> {
    if (this.state === "cancelled") {
      promise.catch(() => {});
      return Promise.reject(new ConvertCancelledError());
    }
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onCancel = () => {
        if (settled) return;
        settled = true;
        reject(new ConvertCancelledError());
      };
      this.cancelListeners.push(onCancel);

      promise.then(
        (val) => {
          if (settled) return;
          settled = true;
          this.cancelListeners = this.cancelListeners.filter((f) => f !== onCancel);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          this.cancelListeners = this.cancelListeners.filter((f) => f !== onCancel);
          reject(err);
        }
      );
    });
  }
}
