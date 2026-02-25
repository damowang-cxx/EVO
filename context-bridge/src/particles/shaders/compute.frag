#version 300 es
precision highp float;

in vec2 vUv;

layout(location = 0) out vec4 outPos;
layout(location = 1) out vec4 outVel;

uniform sampler2D uPosTex;
uniform sampler2D uVelTex;
uniform sampler2D uTargetTex;

uniform float uTime;
uniform float uDt;
uniform float uAudioAmp;

uniform float uKAttract;
uniform float uKSwirl;
uniform float uKBreath;
uniform float uKJitter;
uniform float uDamping;
uniform float uMaxSpeed;

vec3 hash33(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.xxy + p.yzz) * p.zyx);
}

void main() {
  vec4 pos4 = texture(uPosTex, vUv);
  vec4 vel4 = texture(uVelTex, vUv);
  vec4 tgt4 = texture(uTargetTex, vUv);

  vec3 pos = pos4.xyz;
  vec3 vel = vel4.xyz;
  float seed = pos4.w;

  vec3 target = tgt4.xyz;
  float edgeFactor = tgt4.w;

  vec3 F_attract = (target - pos) * uKAttract;

  vec3 dir = normalize(pos + vec3(1e-6));
  vec3 axis = vec3(0.0, 1.0, 0.0);
  vec3 tangent = cross(dir, axis);
  if (length(tangent) < 1e-5) {
    tangent = cross(dir, vec3(1.0, 0.0, 0.0));
  }
  tangent = normalize(tangent + vec3(1e-6));
  vec3 F_swirl = tangent * uKSwirl;

  vec3 n0 = hash33(vec3(vUv, uTime * 0.07) + seed);
  vec3 breathDir = normalize(n0 - 0.5);
  vec3 F_breath = breathDir * uKBreath * (0.35 + 0.65 * edgeFactor);

  float edgeMask = step(0.70, seed);
  vec3 n1 = hash33(vec3(vUv, uTime * 0.13) + seed * 17.0);
  vec3 jitterDir = normalize(n1 - 0.5);
  float jitterAmp = uAudioAmp * uKJitter * edgeFactor * mix(0.45, 1.0, edgeMask);
  vec3 F_jitter = jitterDir * jitterAmp;

  vec3 acc = F_attract + F_swirl + F_breath + F_jitter;
  vel = vel * uDamping + acc * uDt;

  float sp = length(vel);
  if (sp > uMaxSpeed) {
    vel *= (uMaxSpeed / sp);
  }

  pos += vel * uDt;

  outPos = vec4(pos, seed);
  outVel = vec4(vel, 0.0);
}

