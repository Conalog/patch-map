// WGS84 geodesics. Vincenty's series converge quickly within the 5 km
// contract. Bounded iterations prevent bad inputs from hanging a reader.
const radians = Math.PI / 180;
const a = 6378137;
const f = 1 / 298.257223563;
const b = a * (1 - f);
const maxRadius = 5000;
const epsilon = 1e-14;

function checkPosition(position) {
  if (!Array.isArray(position) || position.length !== 2 ||
      !Number.isFinite(position[0]) || !Number.isFinite(position[1]) || Math.abs(position[0]) > 180 || Math.abs(position[1]) > 85) {
    throw new RangeError('UNSUPPORTED_GEOGRAPHIC_POSITION');
  }
}

export function validateGeoreference(value) {
  if (value == null) return;
  if (typeof value !== 'object' || Array.isArray(value) || !Number.isFinite(value.bearing) || Object.keys(value).some(k => k !== 'origin' && k !== 'bearing')) {
    throw new TypeError('INVALID_GEOREFERENCE');
  }
  if (Object.hasOwn(value, 'origin')) checkPosition(value.origin);
}

function reduced(latitude) {
  return Math.atan((1 - f) * Math.tan(latitude * radians));
}

function coefficientA(u) {
  return 1 + u / 16384 * (4096 + u * (-768 + u * (320 - 175 * u)));
}

function coefficientB(u) {
  return u / 1024 * (256 + u * (-128 + u * (74 - 47 * u)));
}

function correction(B, sin, cos, m) {
  return B * sin * (m + B / 4 * (cos * (2 * m * m - 1) -
    B / 6 * m * (4 * sin * sin - 3) * (4 * m * m - 3)));
}

function longitudeShift(cos2Alpha, sinAlpha, sigma, sin, cos, m) {
  const C = f / 16 * cos2Alpha * (4 + f * (4 - 3 * cos2Alpha));
  return (1 - C) * f * sinAlpha * (sigma + C * sin * (m + C * cos * (2 * m * m - 1)));
}

export function projection(registration) {
  if (registration == null) throw new Error('MISSING_GEOREFERENCE');
  validateGeoreference(registration);
  if (!registration.origin) throw new Error('MISSING_GEOREFERENCE');
  const {origin:[lon, lat], bearing} = registration;
  const U = reduced(lat);
  const S = Math.sin(U), C = Math.cos(U);
  const angle = (bearing % 360) * radians;

  function direct(x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw new TypeError('INVALID_LOCAL_POSITION');
    const distance = Math.hypot(x, y);
    if (distance > maxRadius + 1e-7) throw new RangeError('UNSUPPORTED_SPATIAL_EXTENT');
    if (distance === 0) return [lon, lat];
    const heading = angle + Math.atan2(x, -y);
    const sinHeading = Math.sin(heading), cosHeading = Math.cos(heading);
    const sinAlpha = C * sinHeading;
    const cos2Alpha = 1 - sinAlpha * sinAlpha;
    const u = cos2Alpha * (a * a - b * b) / (b * b);
    const B = coefficientB(u);
    const base = distance / (b * coefficientA(u));
    const sigma1 = Math.atan2(S, C * cosHeading);
    let sigma = base;
    for (let i = 0; i < 12; i++) {
      const m = Math.cos(2 * sigma1 + sigma);
      const sin = Math.sin(sigma), cos = Math.cos(sigma);
      const next = base + correction(B, sin, cos, m);
      if (Math.abs(next - sigma) < epsilon) {
        const lambda = Math.atan2(sin * sinHeading, C * cos - S * sin * cosHeading);
        const lng = lon + (lambda - longitudeShift(cos2Alpha, sinAlpha, sigma, sin, cos, m)) / radians;
        if (Math.abs(lng) > 180) throw new RangeError('ANTIMERIDIAN_CROSSING');
        const tmp = S * sin - C * cos * cosHeading;
        const latitude = Math.atan2(S * cos + C * sin * cosHeading,
          (1 - f) * Math.sqrt(sinAlpha * sinAlpha + tmp * tmp)) / radians;
        const position = [lng, latitude];
        checkPosition(position);
        return position;
      }
      sigma = next;
    }
    throw new RangeError('UNSUPPORTED_SPATIAL_EXTENT');
  }

  function inverse(position) {
    checkPosition(position);
    if (Math.abs(position[0] - lon) > 180) throw new RangeError('ANTIMERIDIAN_CROSSING');
    const delta = (position[0] - lon) * radians;
    if (!delta && position[1] === lat) return {x:0,y:0};
    const V = reduced(position[1]);
    const s = Math.sin(V), c = Math.cos(V);
    let lambda = delta;
    for (let i = 0; i < 12; i++) {
      const east = c * Math.sin(lambda);
      const north = C * s - S * c * Math.cos(lambda);
      const sin = Math.hypot(east, north);
      const cos = S * s + C * c * Math.cos(lambda);
      const sigma = Math.atan2(sin, cos);
      const sinAlpha = C * east / sin;
      const cos2Alpha = 1 - sinAlpha * sinAlpha;
      const m = cos2Alpha > 1e-15 ? cos - 2 * S * s / cos2Alpha : 0;
      const next = delta + longitudeShift(cos2Alpha, sinAlpha, sigma, sin, cos, m);
      if (Math.abs(next - lambda) < epsilon) {
        const u = cos2Alpha * (a * a - b * b) / (b * b);
        const distance = b * coefficientA(u) * (sigma - correction(coefficientB(u), sin, cos, m));
        // Allow sub-micrometre solver noise at the closed boundary.
        if (distance > maxRadius + 1e-7) throw new RangeError('UNSUPPORTED_SPATIAL_EXTENT');
        const direction = Math.atan2(east, north) - angle;
        return {x:distance * Math.sin(direction), y:-distance * Math.cos(direction)};
      }
      lambda = next;
    }
    throw new RangeError('UNSUPPORTED_SPATIAL_EXTENT');
  }
  return {direct, inverse};
}
