/**
 * Deterministic seeded pseudo-random number generator (Mulberry32).
 * Provides reproducible uniform, integer, Bernoulli, and Gaussian draws
 * with zero reliance on Math.random().
 */

import type { SeededRandomGenerator } from './contracts.ts';

export class DeterministicPRNG implements SeededRandomGenerator {
  private readonly initialSeed: number;
  private state: number;
  private spareGaussian: number | null = null;

  constructor(seed: number) {
    if (!Number.isInteger(seed) || seed < 1 || seed > 2147483647) {
      throw new RangeError('PRNG seed must be an integer between 1 and 2,147,483,647.');
    }
    this.initialSeed = seed;
    this.state = seed >>> 0;
  }

  get seed(): number {
    return this.initialSeed;
  }

  reset(seed?: number): void {
    const targetSeed = seed ?? this.initialSeed;
    if (!Number.isInteger(targetSeed) || targetSeed < 1 || targetSeed > 2147483647) {
      throw new RangeError('PRNG seed must be an integer between 1 and 2,147,483,647.');
    }
    this.state = targetSeed >>> 0;
    this.spareGaussian = null;
  }

  /**
   * Returns a uniform float in [0, 1).
   */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /**
   * Returns a uniform integer in [min, max] inclusive.
   */
  nextInt(min: number, max: number): number {
    const low = Math.ceil(min);
    const high = Math.floor(max);
    if (high < low) {
      throw new RangeError(`Invalid integer range [${min}, ${max}].`);
    }
    return low + Math.floor(this.next() * (high - low + 1));
  }

  /**
   * Returns a standard or scaled normal draw via Box-Muller transform.
   */
  nextGaussian(mean = 0, stdDev = 1): number {
    if (this.spareGaussian !== null) {
      const val = this.spareGaussian;
      this.spareGaussian = null;
      return mean + val * stdDev;
    }

    let u1 = 0;
    let u2 = 0;
    // Avoid log(0)
    while (u1 <= 1e-12) {
      u1 = this.next();
    }
    u2 = this.next();

    const mag = Math.sqrt(-2.0 * Math.log(u1));
    const z0 = mag * Math.cos(2.0 * Math.PI * u2);
    const z1 = mag * Math.sin(2.0 * Math.PI * u2);
    this.spareGaussian = z1;
    return mean + z0 * stdDev;
  }

  /**
   * Returns a Poisson-distributed non-negative integer count for order arrivals.
   */
  nextPoisson(lambda: number): number {
    if (lambda <= 0) return 0;
    const L = Math.exp(-lambda);
    let k = 0;
    let p = 1.0;
    do {
      k += 1;
      p *= this.next();
    } while (p > L && k < 50);
    return k - 1;
  }
}
