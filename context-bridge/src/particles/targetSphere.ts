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

  const smoothstep = (a: number, b: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };

  for (let i = 0; i < N; i += 1) {
    let dir = sampleDir();
    const seed = rand();
    let r: number;

    if (seed < 0.5) {
      const u = rand();
      r = 0.1 * R + 0.4 * R * Math.cbrt(u);
    } else if (seed < 0.8) {
      const u = rand();
      r = 0.5 * R + 0.3 * R * u;
    } else {
      const u = rand();
      r = 0.85 * R + 0.15 * R * u;
      dir.y *= 0.15;

      const len = Math.sqrt(dir.x * dir.x + dir.y * dir.y + dir.z * dir.z) || 1;
      dir.x /= len;
      dir.y /= len;
      dir.z /= len;
    }

    const x = dir.x * r;
    const y = dir.y * r;
    const z = dir.z * r;
    const edgeFactor = smoothstep(0.6 * R, 1.0 * R, r);

    out[i * 4 + 0] = x;
    out[i * 4 + 1] = y;
    out[i * 4 + 2] = z;
    out[i * 4 + 3] = edgeFactor;
  }

  return out;
}

