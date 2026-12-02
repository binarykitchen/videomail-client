/*
 * Two to the power of the rounded exponent gives the value back for powers of two
 * only. Replaces the is-power-of-two package from 2015.
 */
function isPowerOfTwo(value: number) {
  return 2 ** Math.round(Math.log2(value)) === value;
}

export default isPowerOfTwo;
