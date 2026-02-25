#version 300 es
precision highp float;

in float vEdge;
in float vSeed;

uniform float uTime;
uniform float uAudioAmp;

out vec4 outColor;

void main() {
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) {
    discard;
  }

  float core = exp(-r2 * 8.0);
  float halo = exp(-r2 * 2.2);

  float flicker = 0.55 + 0.45 * sin(vSeed * 47.0 + uTime * 5.5 + uAudioAmp * 9.0);
  float edgeIntensity = mix(0.65, 1.55, vEdge);
  float audioBoost = 0.75 + uAudioAmp * 1.1;

  float alpha = (core * 1.25 + halo * 0.40) * edgeIntensity * flicker * audioBoost;

  vec3 inner = vec3(0.12, 0.56, 1.0);
  vec3 outer = vec3(0.70, 0.95, 1.0);
  vec3 color = mix(inner, outer, vEdge);

  outColor = vec4(color * alpha, alpha);
}

