#version 300 es
precision highp float;

in vec3 position;
in vec2 refUV;

uniform mat4 modelViewMatrix;
uniform mat4 projectionMatrix;
uniform sampler2D uPosTex;
uniform sampler2D uTargetTex;
uniform float uBaseSize;
uniform float uAudioAmp;
uniform float uPixelRatio;
uniform float uViewportHeight;

out float vEdge;
out float vSeed;

void main() {
  vec4 pos4 = texture(uPosTex, refUV);
  vec4 target4 = texture(uTargetTex, refUV);

  float edgeFactor = target4.w;
  vEdge = edgeFactor;
  vSeed = pos4.w;

  vec4 mvPosition = modelViewMatrix * vec4(pos4.xyz, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  float perspective = 300.0 / max(0.35, -mvPosition.z);
  float edgeBoost = 1.0 + edgeFactor * (0.8 + uAudioAmp * 1.8);

  gl_PointSize = uBaseSize * edgeBoost * perspective * uPixelRatio * (uViewportHeight / 800.0);
  gl_PointSize = clamp(gl_PointSize, 1.0, 10.0);
}

