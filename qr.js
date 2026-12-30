// Gera um QR code (versao 10, correcao L, ate 271 letras simples) sem depender de nenhum site.
// Devolve uma matriz 57x57 de true/false.
'use strict';
function gerarQr(texto) {
  const N = 57, dados = [...new TextEncoder().encode(texto)];
  if (dados.length > 271) throw new Error('texto grande demais para o QR');
  // bits: modo byte, tamanho, dados, enchimento
  const bits = [];
  const poe = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push((v >> i) & 1); };
  poe(4, 4); poe(dados.length, 16); dados.forEach(b => poe(b, 8));
  for (let i = 0; i < 4 && bits.length < 274 * 8; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const cw = [];
  for (let i = 0; i < bits.length; i += 8) cw.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  for (let i = 0; cw.length < 274; i++) cw.push(i % 2 ? 0x11 : 0xEC);
  // Reed-Solomon, 18 palavras de correcao por bloco
  const mul = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = (a << 1) ^ (a & 128 ? 0x11D : 0); } return r; };
  let ger = [1], raiz = 1;
  for (let i = 0; i < 18; i++) {
    const g = new Array(ger.length + 1).fill(0);
    ger.forEach((c, j) => { g[j] ^= c; g[j + 1] ^= mul(c, raiz); });
    ger = g; raiz = mul(raiz, 2);
  }
  const blocos = []; let p = 0;
  for (const t of [68, 68, 69, 69]) {
    const d = cw.slice(p, p += t), r = d.concat(new Array(18).fill(0));
    for (let i = 0; i < t; i++) { const f = r[i]; if (f) ger.forEach((c, j) => { r[i + j] ^= mul(c, f); }); }
    blocos.push({ d, e: r.slice(t) });
  }
  const fim = [];
  for (let i = 0; i < 69; i++) blocos.forEach(b => { if (i < b.d.length) fim.push(b.d[i]); });
  for (let i = 0; i < 18; i++) blocos.forEach(b => fim.push(b.e[i]));
  // desenho
  const m = Array.from({ length: N }, () => new Array(N).fill(null));
  const olho = (l, c) => {
    for (let y = -1; y < 8; y++) for (let x = -1; x < 8; x++) {
      if (l + y < 0 || c + x < 0 || l + y >= N || c + x >= N) continue;
      const d = Math.max(Math.abs(y - 3), Math.abs(x - 3));
      m[l + y][c + x] = d !== 2 && d < 4;
    }
  };
  olho(0, 0); olho(0, N - 7); olho(N - 7, 0);
  const al = [6, 28, 50];
  for (const l of al) for (const c of al) {
    if ((l === 6 && c === 6) || (l === 6 && c === 50) || (l === 50 && c === 6)) continue;
    for (let y = -2; y < 3; y++) for (let x = -2; x < 3; x++) m[l + y][c + x] = Math.max(Math.abs(y), Math.abs(x)) !== 1;
  }
  for (let i = 8; i < N - 8; i++) { m[6][i] = i % 2 === 0; m[i][6] = i % 2 === 0; }
  const fmt = 0b111011111000100, ver = 0x0A4D3, bit = (v, i) => ((v >> i) & 1) === 1;
  for (let i = 0; i < 15; i++) {
    const v = bit(fmt, i);
    if (i < 6) m[i][8] = v; else if (i < 8) m[i + 1][8] = v; else m[N - 15 + i][8] = v;
    if (i < 8) m[8][N - 1 - i] = v; else if (i < 9) m[8][15 - i] = v; else m[8][14 - i] = v;
  }
  m[N - 8][8] = true;
  for (let i = 0; i < 18; i++) {
    const a = Math.floor(i / 3), b = i % 3 + N - 11;
    m[a][b] = m[b][a] = bit(ver, i);
  }
  let k = 0, sobe = true;
  for (let c = N - 1; c > 0; c -= 2) {
    if (c === 6) c--;
    for (let i = 0; i < N; i++) {
      const l = sobe ? N - 1 - i : i;
      for (const x of [c, c - 1]) {
        if (m[l][x] !== null) continue;
        const v = k < fim.length * 8 && ((fim[k >> 3] >> (7 - (k & 7))) & 1) === 1;
        k++;
        m[l][x] = v !== ((l + x) % 2 === 0);
      }
    }
    sobe = !sobe;
  }
  return m;
}
