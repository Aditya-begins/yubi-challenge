import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DeterministicPRNG } from '../src/engine/prng.ts';

describe('DeterministicPRNG', () => {
  it('produces bit-exact identical sequences for identical seeds', () => {
    const a = new DeterministicPRNG(12345);
    const b = new DeterministicPRNG(12345);

    for (let i = 0; i < 100; i++) {
      assert.equal(a.next(), b.next());
    }
    for (let i = 0; i < 50; i++) {
      assert.equal(a.nextGaussian(0, 1), b.nextGaussian(0, 1));
    }
  });

  it('reproduces identical sequence after reset()', () => {
    const rng = new DeterministicPRNG(998877);
    const firstRun = Array.from({ length: 40 }, () => rng.next());

    rng.reset();
    const secondRun = Array.from({ length: 40 }, () => rng.next());

    assert.deepEqual(firstRun, secondRun);
  });

  it('produces distinct sequences for different seeds', () => {
    const a = new DeterministicPRNG(100);
    const b = new DeterministicPRNG(101);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());

    assert.notDeepEqual(seqA, seqB);
  });

  it('respects range invariants for uniform, int, gaussian, and poisson draws', () => {
    const rng = new DeterministicPRNG(42019);
    for (let i = 0; i < 500; i++) {
      const u = rng.next();
      assert.ok(u >= 0 && u < 1, `Uniform draw out of [0, 1): ${u}`);

      const k = rng.nextInt(3, 12);
      assert.ok(Number.isInteger(k) && k >= 3 && k <= 12);

      const g = rng.nextGaussian(5, 2);
      assert.ok(Number.isFinite(g));

      const p = rng.nextPoisson(2.5);
      assert.ok(Number.isInteger(p) && p >= 0);
    }
  });

  it('rejects invalid seeds', () => {
    assert.throws(() => new DeterministicPRNG(0), RangeError);
    assert.throws(() => new DeterministicPRNG(-5), RangeError);
    assert.throws(() => new DeterministicPRNG(1.5), RangeError);
  });
});
