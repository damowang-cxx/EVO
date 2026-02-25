export function makeTargetSphereTexData(S: number, R: number): Float32Array {
  const N = S * S;
  const out = new Float32Array(N * 4);

  const rand = (): number => Math.random();

  const sampleDir = (): { x: number; y: number; z: number } => {
    let x1 = 0;
    let x2 = 0;
    let s = 2;

    while (s >= 1 || s === 0) {
      x1 = rand() * 2 - 1;
      x2 = rand() * 2 - 1;
      s = x1 * x1 + x2 * x2;
    }

    const f = Math.sqrt(1 - s);
    return {
      x: 2 * x1 * f,
      y: 1 - 2 * s,
      z: 2 * x2 * f
    };
  };

  const innerRatio = 0.8;
  const rInnerMin = 0.1 * R;
  const rInnerMax = 0.85 * R;
  const rShellMin = 0.85 * R;
  const rShellMax = 1.0 * R;

  const edgeStart = 0.72 * R;
  const edgeEnd = 1.0 * R;

  const smoothstep = (a: number, b: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  for (let i = 0; i < N; i += 1) {
    const dir = sampleDir();
    const seed = rand();

    let r: number;
    if (seed < innerRatio) {
      const u = rand();
      const t = Math.cbrt(u);
      r = rInnerMin + (rInnerMax - rInnerMin) * t;
    } else {
      const u = rand();
      r = rShellMin + (rShellMax - rShellMin) * u;
    }

    const x = dir.x * r;
    const y = dir.y * r;
    const z = dir.z * r;
    const edgeFactor = smoothstep(edgeStart, edgeEnd, r);

    out[i * 4 + 0] = x;
    out[i * 4 + 1] = y;
    out[i * 4 + 2] = z;
    out[i * 4 + 3] = edgeFactor;
  }

  return out;
}

