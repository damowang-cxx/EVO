#version 300 es
precision highp float;

in float vEdge;
in float vSeed;

uniform float uTime;
uniform float uAudioAmp;

out vec4 outColor;

void main() {
  vec3 cyberCyan = vec3(0.0, 0.95, 1.0);
  vec3 cyberMagenta = vec3(1.0, 0.0, 0.24);
  vec3 cyberYellow = vec3(0.99, 0.93, 0.04);

  vec3 baseColor = mix(cyberCyan, cyberMagenta, vEdge);
  if (vSeed > 0.95) {
    baseColor = cyberYellow;
  }

  float pulse = 0.85 + 0.15 * sin(uTime * 4.0 + vSeed * 40.0 + uAudioAmp * 8.0);
  outColor = vec4(baseColor * pulse, 1.0);
}
