precision highp float;

attribute vec3 position;
attribute float aSeed;
attribute float aSideBias;
attribute float aBand;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uPointSize;
uniform float uPixelRatio;
uniform float uAudioAmp;
uniform float uConverge;
uniform float uTime;

varying float vGradientX;
varying float vSeed;
varying float vBand;
varying float vPulse;
varying float vRadiusNorm;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float depthScale = 290.0 / max(0.45, -mvPosition.z);
  float breathe = 0.92 + 0.08 * sin(uTime * 2.0 + aSeed * 20.0);
  float bandBoost = 1.0 + aBand * 0.13;
  float speakBoost = 1.0 + uAudioAmp * (0.35 + aBand * 0.11);
  float convergeBoost = 1.0 + uConverge * 0.24;
  float radiusNorm = clamp(length(position) / 3.2, 0.0, 1.0);
  float centerSizeGate = mix(0.5, 1.0, smoothstep(0.14, 0.66, radiusNorm));

  gl_PointSize =
    uPointSize *
    depthScale *
    uPixelRatio *
    breathe *
    bandBoost *
    speakBoost *
    convergeBoost *
    centerSizeGate;
  gl_PointSize = clamp(gl_PointSize, 2.0, 30.0);

  float sidePhase = sin(uTime * 1.35 + aSideBias * 3.14159265);
  vGradientX = clamp(
    0.5 +
      position.x * 0.16 +
      sidePhase * 0.06 +
      sin(uTime * 0.35 + aSeed * 6.2831853) * 0.08,
    0.0,
    1.0
  );
  vSeed = aSeed;
  vBand = aBand;
  vPulse = breathe;
  vRadiusNorm = radiusNorm;
}
