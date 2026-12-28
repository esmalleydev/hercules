// Types for harness.js, so the .ts suites typecheck under strict.

export interface SuiteOptions {
  before?: () => void;
}

export interface BenchOptions<T> {
  setup?: () => T;
  per?: number;
}

export function suite(name: string, define: () => void, options?: SuiteOptions): void;

export function bench<T = undefined>(name: string, fn: (fixture: T) => unknown, options?: BenchOptions<T>): void;
