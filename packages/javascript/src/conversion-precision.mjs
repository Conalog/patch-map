// Conversion is the precision boundary. Runtime updates retain caller precision.
class ConversionDecimal {
  constructor(units, power) {
    this.units = units;
    this.power = power;
  }
}

function decimal(value) {
  if (value instanceof ConversionDecimal) return value;
  const [coefficient, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  return new ConversionDecimal(BigInt(whole + fraction), Number(exponent) - fraction.length);
}

export function conversionDecimalText(value) { return decimal(value); }
export function isConversionNumber(value) { return typeof value === 'number' || value instanceof ConversionDecimal; }

function atPower({units, power}, nextPower) {
  return units * 10n ** BigInt(power - nextPower);
}

function decimalNumber(units, power) {
  return Number(`${units}e${power}`) || 0;
}

function divideAndRound(dividend, divisor) {
  const negative = (dividend < 0n) !== (divisor < 0n);
  const magnitude = dividend < 0n ? -dividend : dividend;
  const denominator = divisor < 0n ? -divisor : divisor;
  const rounded = (magnitude + denominator / 2n) / denominator;
  return negative ? -rounded : rounded;
}

function roundedHundredths(value) {
  const {units, power} = decimal(value);
  if (power >= -2) return atPower({units, power}, -2);
  return divideAndRound(units,10n ** BigInt(-2 - power));
}

function invalidNumber(value) { return typeof value === 'number' && !Number.isFinite(value); }

export function roundConversionNumber(value) {
  if (typeof value === 'number' && (!Number.isFinite(value) || Number.isInteger(value))) return value === 0 ? 0 : value;
  return decimalNumber(roundedHundredths(value), -2);
}

export function roundConversionPercentage(value) {
  const hundredths = roundedHundredths(value);
  const negative = hundredths < 0n;
  const digits = (negative ? -hundredths : hundredths).toString().padStart(3, '0');
  const fraction = digits.slice(-2).replace(/0+$/, '');
  return `${negative ? '-' : ''}${digits.slice(0, -2)}${fraction ? '.' + fraction : ''}%`;
}

export function addConversionDecimals(parent, local) {
  if (invalidNumber(parent) || invalidNumber(local)) return NaN;
  if (parent === 0) return local;
  if (local === 0) return parent;
  const a = decimal(parent), b = decimal(local);
  const power = Math.min(a.power, b.power);
  return new ConversionDecimal(atPower(a, power) + atPower(b, power), power);
}

export function multiplyConversionDecimals(left, right) {
  if (invalidNumber(left) || invalidNumber(right)) return NaN;
  if (left === 0 || right === 0) return 0;
  if (left === 1 && isConversionNumber(right)) return right;
  if (right === 1 && isConversionNumber(left)) return left;
  const a = decimal(left), b = decimal(right);
  return new ConversionDecimal(a.units * b.units, a.power + b.power);
}

export function compareConversionDecimals(left, right) {
  if (invalidNumber(left) || invalidNumber(right)) return NaN;
  if (typeof left === 'number' && typeof right === 'number') return Math.sign(left - right);
  const a = decimal(left), b = decimal(right);
  const power = Math.min(a.power, b.power);
  const difference = atPower(a, power) - atPower(b, power);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

export function maxConversionDecimal(left, right) {
  const comparison = compareConversionDecimals(left,right);
  return Number.isNaN(comparison) ? NaN : comparison >= 0 ? left : right;
}

export function roundConversionRatio(numerator, denominator) {
  if (invalidNumber(numerator) || invalidNumber(denominator)) return NaN;
  const scaled = multiplyConversionDecimals(numerator, 100);
  const a = decimal(scaled), b = decimal(denominator);
  if (b.units === 0n) return 0;
  const power = Math.min(a.power, b.power);
  return decimalNumber(divideAndRound(atPower(a, power), atPower(b, power)), -2);
}

function normalizeDecimalAngle(value) {
  const angle = decimal(value);
  const power = Math.min(angle.power, 0);
  const turn = atPower({units: 360n, power: 0}, power);
  const half = turn / 2n;
  let units = atPower(angle, power) % turn;
  if (units > half) units -= turn;
  if (units < -half) units += turn;
  return new ConversionDecimal(units, power);
}

export function normalizedConversionAngle(value) {
  if (value === 0) return 0;
  if (invalidNumber(value)) return NaN;
  const {units, power} = normalizeDecimalAngle(value);
  return decimalNumber(units, power);
}

export function roundConversionAngle(value) {
  if (value === 0) return 0;
  if (invalidNumber(value)) return NaN;
  return decimalNumber(roundedHundredths(normalizeDecimalAngle(value)), -2);
}

export function roundConversionNumbers(value, cache = new WeakMap()) {
  if (typeof value === 'number') return roundConversionNumber(value);
  if (value !== null && typeof value === 'object') {
    if (cache.has(value)) return cache.get(value);
    const prototype = Object.getPrototypeOf(value);
    const array = Array.isArray(value);
    // Keep the same serialized fields on class instances and detach their data.
    const branded = value instanceof Date || value instanceof RegExp || value instanceof Map ||
      value instanceof Set || value instanceof ArrayBuffer || ArrayBuffer.isView(value);
    const result = array ? new Array(value.length) : branded ? structuredClone(value) :
      Object.create(prototype === null ? null : Object.prototype);
    cache.set(value, result);
    for (const [key, child] of Object.entries(value))
      Object.defineProperty(result,key,{value:roundConversionNumbers(child,cache),enumerable:true,writable:true,configurable:true});
    return result;
  }
  return value;
}
