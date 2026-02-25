#version 300 es
precision highp float;

in vec2 vUv;

layout(location = 0) out vec4 outPos;
layout(location = 1) out vec4 outVel;

uniform sampler2D uTargetTex;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec4 tgt4 = texture(uTargetTex, vUv);
  float seed = hash12(vUv);
  outPos = vec4(tgt4.xyz, seed);
  outVel = vec4(0.0);
}

