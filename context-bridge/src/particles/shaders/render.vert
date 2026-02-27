#version 300 es
precision highp float;

in vec3 position;
in vec2 refUV;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform float uBaseSize;
uniform float uAudioAmp;
uniform float uPixelRatio;
uniform float uViewportHeight;

out float vEdge;
out float vSeed;

void main() {
  vec3 finalPos = position;
  float radius = length(finalPos);
  float edgeFactor = smoothstep(0.45, 1.05, radius);
  vEdge = edgeFactor;
  vSeed = fract(refUV.x * 157.73 + refUV.y * 113.91);

  vec4 mvPosition = modelViewMatrix * vec4(finalPos, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float perspective = 340.0 / max(0.35, -mvPosition.z);
  float edgeBoost = 1.0 + edgeFactor * (0.8 + uAudioAmp * 1.8);

  gl_PointSize = uBaseSize * edgeBoost * perspective * uPixelRatio * (uViewportHeight / 800.0);
  gl_PointSize = clamp(gl_PointSize, 4.0, 32.0);
}
