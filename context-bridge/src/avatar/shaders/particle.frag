precision highp float;

uniform vec3 uPaletteLeft[3];
uniform vec3 uPaletteRight[3];
uniform int uPaletteIndexCurrent;
uniform int uPaletteIndexNext;
uniform float uPaletteMix;
uniform float uTime;
uniform float uAudioAmp;
uniform float uConverge;
uniform float uBaseOpacity;

varying float vGradientX;
varying float vSeed;
varying float vBand;
varying float vPulse;
varying float vRadiusNorm;

vec3 getLeftColor(int idx) {
  if (idx == 0) {
    return uPaletteLeft[0];
  }
  if (idx == 1) {
    return uPaletteLeft[1];
  }
  return uPaletteLeft[2];
}

vec3 getRightColor(int idx) {
  if (idx == 0) {
    return uPaletteRight[0];
  }
  if (idx == 1) {
    return uPaletteRight[1];
  }
  return uPaletteRight[2];
}

void main() {
  vec2 uv = gl_PointCoord - vec2(0.5);
  float dist = length(uv);
  if (dist > 0.5) {
    discard;
  }

  float coreMask = 1.0 - smoothstep(0.12, 0.5, dist);
  float ringOuter = 1.0 - smoothstep(0.22, 0.5, dist);
  float ringInner = 1.0 - smoothstep(0.06, 0.24, dist);
  float ringMask = clamp(ringOuter - ringInner, 0.0, 1.0);

  vec3 leftCurrent = getLeftColor(uPaletteIndexCurrent);
  vec3 leftNext = getLeftColor(uPaletteIndexNext);
  vec3 rightCurrent = getRightColor(uPaletteIndexCurrent);
  vec3 rightNext = getRightColor(uPaletteIndexNext);

  // Calculate length vectors for a spherical interpolation approach 
  // Custom RGB curve approximation to avoid passing through white/grey
  vec3 leftColor = normalize(mix(leftCurrent, leftNext, uPaletteMix)) * mix(length(leftCurrent), length(leftNext), uPaletteMix);
  vec3 rightColor = normalize(mix(rightCurrent, rightNext, uPaletteMix)) * mix(length(rightCurrent), length(rightNext), uPaletteMix);
  vec3 baseColor = normalize(mix(leftColor, rightColor, smoothstep(0.0, 1.0, vGradientX))) * mix(length(leftColor), length(rightColor), smoothstep(0.0, 1.0, vGradientX));

  float shimmer = 0.82 + 0.18 * sin(uTime * 7.2 + vSeed * 39.0 + vBand * 4.8);
  float scan = 0.88 + 0.12 * sin(uTime * 3.3 + uv.y * 22.0 + vSeed * 11.0);
  float bandBoost = 1.0 + vBand * 0.12;
  float centerGate = smoothstep(0.24, 0.68, vRadiusNorm);
  float centerThin = 1.0 - centerGate;
  float keep = fract(sin(vSeed * 43758.5453 + vBand * 97.173) * 24634.6345);
  if (keep > (0.28 + centerGate * 0.72)) {
    discard;
  }

  float energy = (0.78 + ringMask * 0.36) * shimmer * scan * bandBoost;
  energy *= 1.0 + uAudioAmp * 0.25 + uConverge * 0.2;
  energy *= mix(0.18, 1.0, centerGate);

  vec3 color = baseColor * energy * (0.9 + vPulse * 0.12);
  color *= mix(0.58, 1.0, centerGate);
  
  // Hard clamp tone mapping to completely eliminate whiteout
  float maxChannel = max(color.r, max(color.g, color.b));
  if (maxChannel > 1.0) {
    // Force the brightest channel to exactly 1.0, proportionally scaling the others
    // This perfectly preserves the exact original hue without any white blending
    color /= maxChannel;
  } else {
    color /= 1.0 + (0.35 + centerThin * 0.6) * dot(color, vec3(0.3333));
  }
  
  float alpha = coreMask * (uBaseOpacity + ringMask * 0.16);
  alpha *= 0.92 + uAudioAmp * 0.08;
  alpha *= mix(0.1, 1.0, centerGate);

  gl_FragColor = vec4(color, alpha);
}
