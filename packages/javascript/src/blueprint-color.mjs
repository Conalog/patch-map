import chroma from 'chroma-js';
import {isImageTint} from './color-palette.mjs';
import {
  compareConversionDecimals, maxConversionDecimal, multiplyConversionDecimals, roundConversionRatio,
} from './conversion-precision.mjs';

export function blueprintImageTint(value) {
  if (typeof value === 'number' ? !isImageTint(value) : typeof value !== 'string' || !chroma.valid(value)) return undefined;
  const color = chroma(value);
  return color.alpha() === 1 ? color.hex('rgb') : undefined;
}
export function blueprintRectangleFill(fill, tint) {
  const base = chroma(fill).rgb();
  const multiplier = chroma(tint).rgb();
  return chroma(base.map((channel, index) => (channel * multiplier[index]) / 255)).hex();
}

function fillOpacity(fill) {
  const css = fill.trim();
  // Chroma validates colors before this boundary. Read authored alpha when its
  // grammar is explicit, particularly hex bytes that Chroma rounds on parse.
  const hex = /^#?([\da-f]{4}|[\da-f]{8})$/i.exec(css)?.[1];
  if (hex) {
    const byte = hex.length === 4 ? hex[3].repeat(2) : hex.slice(-2);
    return [Number.parseInt(byte,16),255];
  }
  const token = /\/\s*(-?(?:\d+(?:\.\d*)?|\.\d+)%?)\s*\)$/.exec(css)?.[1] ??
    /^(?:rgba|hsla)\([^,]+,[^,]+,[^,]+,\s*(-?(?:\d+(?:\.\d*)?|\.\d+)%?)\s*\)$/i.exec(css)?.[1];
  if (token === undefined) return [chroma(css).alpha(),1];
  return token.endsWith('%') ? [token.slice(0,-1),100] : [token,1];
}

export function blueprintRectangleOpacity(alpha, fill) {
  const [numerator,denominator] = fillOpacity(fill);
  if (typeof numerator === 'number' && !Number.isFinite(numerator)) return {alpha:numerator,translucent:true};
  const positive = maxConversionDecimal(0,numerator);
  const translucent = compareConversionDecimals(positive,denominator) < 0;
  const factor = translucent ? positive : denominator;
  return {alpha: roundConversionRatio(multiplyConversionDecimals(alpha,factor),denominator), translucent,
    transparent: compareConversionDecimals(positive,0) === 0};
}
