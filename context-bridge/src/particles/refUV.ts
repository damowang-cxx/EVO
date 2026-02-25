export function makeRefUVAttribute(S: number): Float32Array {
  const N = S * S;
  const uv = new Float32Array(N * 2);
  let p = 0;

  for (let y = 0; y < S; y += 1) {
    for (let x = 0; x < S; x += 1) {
      uv[p] = (x + 0.5) / S;
      uv[p + 1] = (y + 0.5) / S;
      p += 2;
    }
  }

  return uv;
}
