#version 300 es
precision highp float;

in vec2 vUv;

out vec4 outPos;

uniform sampler2D uPosTex;
uniform sampler2D uNextVelTex;
uniform float uDt;

void main() {
  vec4 pos4 = texture(uPosTex, vUv);
  vec3 vel = texture(uNextVelTex, vUv).xyz;
  vec3 pos = pos4.xyz + vel * uDt;
  outPos = vec4(pos, pos4.w);
}

