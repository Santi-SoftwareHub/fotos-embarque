// Fotos do Embarque: tira a foto da caixa na balanca e envia para o Google Drive pela ponte.
// A foto fica so no banco interno do aplicativo (nunca na galeria) e e apagada quando a ponte
// devolve o mesmo sha256, ou seja, quando chegou inteira. Codigo oficial: fotos\app, no projeto.
'use strict';
const VERSAO = '1.4';   // aumentar a cada publicacao: e por ela que o celular sabe que ha versao nova
const $ = id => document.getElementById(id);
const ENDERECO = /^https:\/\/script\.google\.com\/macros\/s\/([A-Za-z0-9_-]{20,120})\/exec$/;
const LADO_MAX = 2600;      // a foto vai com ate 2600 pontos no lado maior
let leitor = null, camera = null, trilha = null, luz = false, telaAtual = '';
let visto = { awb: '', em: 0 };   // ultima etiqueta lida ao vivo
let foto = null;                  // foto em revisao: { blob, url, tela, quando, awb, po }
let enviando = false;

// ------------------------------------------------------------ telas
function mostrar(t) {
  telaAtual = t;
  for (const s of document.querySelectorAll('.tela')) s.hidden = s.id !== 't-' + t;
  if (t === 'camera') ligarCamera(); else desligarCamera();
  if (t === 'fila') desenharFila();
}
function dizer(id, texto, classe) { const e = $(id); e.textContent = texto; e.className = classe || ''; }

// ------------------------------------------------------------ conexao com a ponte
function conexao() {
  try { return JSON.parse(localStorage.getItem('conexao')); } catch (x) { return null; }
}
function lerCampos() {
  const url = $('c-url').value.trim(), k = $('c-chave').value.trim(), m = ENDERECO.exec(url);
  if (!m && !(LOCAL && url === 'http://localhost/teste')) throw new Error('O endereço não parece ser o da ponte. Ele começa com https://script.google.com e termina em /exec.');
  if (!/^[A-Za-z0-9]{32,80}$/.test(k)) throw new Error('A chave não parece completa. Copie de novo, sem espaços.');
  return { d: m ? m[1] : 'teste', k };
}
async function conectar(c) {
  dizer('conectar-msg', 'Conferindo a conexão…');
  try {
    await ponte({ acao: 'teste_fotos' }, 30000, c);
  } catch (x) { dizer('conectar-msg', 'Não conectou: ' + x.message + '.', 'erro'); return false; }
  localStorage.setItem('conexao', JSON.stringify(c));
  await gravarDado('conexao', c);
  $('c-chave').value = '';
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist();
  mostrarInicio(); enviarFila();
  return true;
}
$('f-conectar').addEventListener('submit', e => {
  e.preventDefault();
  try { conectar(lerCampos()); } catch (x) { dizer('conectar-msg', x.message, 'erro'); }
});
$('b-qr').addEventListener('click', async () => {
  let c;
  try { c = lerCampos(); } catch (x) { dizer('conectar-msg', x.message, 'erro'); return; }
  dizer('conectar-msg', 'Conferindo a conexão…');
  try { await ponte({ acao: 'teste_fotos' }, 30000, c); } catch (x) { dizer('conectar-msg', 'Não conectou: ' + x.message + '.', 'erro'); return; }
  const m = gerarQr(location.origin + location.pathname + '#d=' + c.d + '&k=' + c.k), q = $('qr'), n = m.length + 8, z = 6;
  q.width = q.height = n * z;
  const g = q.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, q.width, q.height); g.fillStyle = '#000';
  m.forEach((l, y) => l.forEach((v, x) => { if (v) g.fillRect((x + 4) * z, (y + 4) * z, z, z); }));
  q.hidden = false; $('c-chave').value = '';
  dizer('conectar-msg', 'Aponte a câmera do celular para o código e abra o endereço no Chrome. Depois feche esta página: o código vale como a chave.', 'bom');
  q.scrollIntoView();
});

// ------------------------------------------------------------ icone no celular
// O navegador so deixa criar o icone com um toque da pessoa; o convite dele chega neste evento.
let convite = null;
const peloIcone = () => matchMedia('(display-mode: standalone)').matches;
function mostrarInicio() {
  if (peloIcone() || localStorage.getItem('icone')) { mostrar('camera'); return; }
  mostrar('instalar');
  setTimeout(() => { if (!convite) $('inst-manual').hidden = false; }, 6000);
}
addEventListener('beforeinstallprompt', e => { e.preventDefault(); convite = e; $('inst-manual').hidden = true; });
addEventListener('appinstalled', () => {
  localStorage.setItem('icone', '1');
  dizer('inst-msg', 'Pronto! Feche esta página e abra pelo ícone Fotos, na tela do celular.', 'bom');
  $('b-instalar').hidden = $('inst-manual').hidden = true; $('b-inst-depois').textContent = 'Usar agora por aqui';
});
$('b-instalar').addEventListener('click', async () => {
  if (!convite) { $('inst-manual').hidden = false; return; }
  const c = convite; convite = null;   // cada convite so vale uma vez
  try {
    await c.prompt();
    if ((await c.userChoice).outcome === 'accepted') dizer('inst-msg', 'Criando o ícone… pode levar alguns segundos.');
    else $('inst-manual').hidden = false;
  } catch (x) { $('inst-manual').hidden = false; }
});
$('b-inst-depois').addEventListener('click', () => mostrar('camera'));

// ------------------------------------------------------------ camera
async function ligarCamera() {
  dizer('cam-awb', 'Abrindo a câmera…');
  visto = { awb: '', em: 0 };
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
    if (telaAtual !== 'camera' || camera) { s.getTracks().forEach(t => t.stop()); return; }
    camera = s; trilha = s.getVideoTracks()[0];
    $('video').srcObject = s;
    await $('video').play().catch(() => {});
    luz = false; $('b-luz').disabled = !(trilha.getCapabilities && trilha.getCapabilities().torch);
    trilha.addEventListener('ended', () => { if (telaAtual === 'camera') { desligarCamera(); ligarCamera(); } });
    dizer('cam-awb', 'Aponte para a etiqueta');
    olhar(s);
  } catch (x) {
    dizer('cam-awb', x.name === 'NotAllowedError' ? 'A câmera está bloqueada. Libere em: cadeado do Chrome > Permissões > Câmera.' : 'Não consegui abrir a câmera. Feche outros aplicativos que a usam e abra de novo.', 'erro');
  }
}
function desligarCamera() {
  if (camera) camera.getTracks().forEach(t => t.stop());
  camera = trilha = null; $('video').srcObject = null;
}
async function olhar(s) {
  let vez = false;
  while (camera === s) {
    if (leitor && $('video').readyState >= 2) {
      const v = $('video');
      vez = !vez;   // uma vez o quadro inteiro, outra so o meio, ampliado
      let a = [];
      if (vez) a = await lerEtiquetas(v);
      else { const m = document.createElement('canvas'); m.width = v.videoWidth * 1.5; m.height = v.videoHeight * .9; m.getContext('2d').drawImage(v, 0, v.videoHeight * .2, v.videoWidth, v.videoHeight * .6, 0, 0, m.width, m.height); a = await lerEtiquetas(m); }
      if (camera !== s) return;
      if (a.length === 1) visto = { awb: a[0], em: Date.now() };
      const vale = Date.now() - visto.em < 2500;
      dizer('cam-awb', a.length > 1 ? 'Mais de uma etiqueta: enquadre só uma caixa' : vale ? 'Etiqueta ' + bonito(visto.awb) : 'Aponte para a etiqueta', a.length > 1 ? 'aviso' : vale ? 'bom' : '');
    }
    await new Promise(r => setTimeout(r, 350));
  }
}
$('b-luz').addEventListener('click', async () => {
  try { await trilha.applyConstraints({ advanced: [{ torch: !luz }] }); luz = !luz; } catch (x) { $('b-luz').disabled = true; }
});

// ------------------------------------------------------------ etiqueta
/** A AWB esta em dois codigos: o de barras comprido (34 numeros, os 12 ultimos) e o quadriculado grande
 *  (12 numeros + 4 do formulario, logo antes de FDE). Basta um deles. */
async function lerEtiquetas(imagem) {
  if (!leitor) return [];
  try {
    const l = await leitor.detect(imagem);
    return [...new Set(l.map(c => {
      if (c.format === 'pdf417') return (/\x1d(\d{12})\d{4}\x1dFDE\x1d/.exec(c.rawValue) || [])[1] || '';
      const d = c.rawValue.replace(/\D/g, '');
      return d.length === 34 ? d.slice(-12) : '';
    }).filter(awbCerta))];
  } catch (x) { return []; }
}
/** Pedaco da imagem (y0 a y1, de 0 a 1), ampliado ou reduzido, com mais contraste se pedido. */
function pedaco(im, y0, y1, escala, contraste) {
  const c = document.createElement('canvas'), h = im.height * (y1 - y0);
  c.width = Math.round(im.width * escala); c.height = Math.round(h * escala);
  const g = c.getContext('2d');
  if (contraste) g.filter = 'grayscale(1) contrast(1.6)';
  g.drawImage(im, 0, im.height * y0, im.width, h, 0, 0, c.width, c.height);
  return c;
}
/** Insiste na foto tirada: inteira, em outros tamanhos, em faixas e com mais contraste. Em cada rodada junta tudo o que
 *  achou, para perceber quando ha duas etiquetas. */
async function lerNaFoto(im) {
  const maior = Math.max(im.width, im.height), dobro = Math.min(2, 4000 / maior), F = [[0, .5], [.25, .75], [.5, 1]];
  const rodadas = [
    () => [im], () => [pedaco(im, 0, 1, 1600 / maior)], () => [pedaco(im, 0, 1, dobro)],
    () => F.map(f => pedaco(im, f[0], f[1], 1)), () => F.map(f => pedaco(im, f[0], f[1], dobro, true))
  ];
  const limite = Date.now() + 8000;
  for (const r of rodadas) {
    const achadas = new Set();
    for (const p of r()) for (const a of await lerEtiquetas(p)) achadas.add(a);
    if (achadas.size) return [...achadas];
    if (Date.now() > limite) break;
  }
  return [];
}
/** O ultimo numero da AWB confere os outros 11: pega erro de digitacao. */
function awbCerta(a) {
  if (!/^\d{12}$/.test(a)) return false;
  let s = 0;
  for (let i = 0; i < 11; i++) s += a[i] * [3, 1, 7][i % 3];
  return s % 11 % 10 === +a[11];
}
const bonito = a => a.replace(/(\d{4})(?=\d)/g, '$1 ');

// ------------------------------------------------------------ tirar e revisar
async function tirar() {
  if ('ImageCapture' in window) {
    try {
      const b = await Promise.race([new ImageCapture(trilha).takePhoto({ fillLightMode: 'off' }), new Promise((_, n) => setTimeout(n, 5000))]);
      if (b && b.size) return await createImageBitmap(b);
    } catch (x) { /* usa a imagem do video */ }
  }
  return createImageBitmap($('video'));
}
$('disparar').addEventListener('click', async () => {
  if (!trilha || $('video').readyState < 2 || $('disparar').disabled) return;
  $('ok').hidden = true;
  $('disparar').disabled = true; dizer('cam-awb', 'Tirando a foto… segure firme');
  const quando = new Date(), aoVivo = Date.now() - visto.em < 2500 ? visto.awb : '';
  try {
    const cru = await tirar(), f = Math.min(1, LADO_MAX / Math.max(cru.width, cru.height));
    const t = document.createElement('canvas');
    t.width = Math.round(cru.width * f); t.height = Math.round(cru.height * f);
    t.getContext('2d').drawImage(cru, 0, 0, t.width, t.height);
    const blob = await new Promise(r => t.toBlob(r, 'image/jpeg', 0.88));
    if (!blob) throw new Error('foto vazia');
    foto = { blob, url: URL.createObjectURL(blob), tela: t, quando, awb: '', po: '', aoVivo };
    const nova = foto;
    // a foto ja aparece; a leitura segue por tras
    foto.lendo = lerNaFoto(cru).then(l => { cru.close(); nova.varias = l.length > 1; nova.awb = nova.varias ? '' : l[0] || nova.aoVivo; nova.lido = true; });
    revisar();
  } catch (x) {
    dizer('cam-awb', 'A foto não saiu. Tente de novo.', 'erro');
  } finally { $('disparar').disabled = false; }
});
function revisar() {
  $('foto').src = foto.url; mostrar('revisar');
  const [x, y] = acharVisor(foto.tela);
  ampliar(x, y);
  mostrarAwb();
}
async function mostrarAwb() {
  const f = foto;
  if (!f.lido) { dizer('rev-awb', 'Lendo a etiqueta…'); dizer('rev-dica', '', 'fraco'); await f.lendo; }
  if (foto !== f) return;
  if (f.varias) { alert('Aparece mais de uma etiqueta na foto. Enquadre só uma caixa.'); outra(); return; }
  if (!f.awb) { dizer('rev-awb', 'Etiqueta não lida', 'aviso'); dizer('rev-dica', 'Tire outra mais de perto e sem reflexo.', 'fraco'); return; }
  dizer('rev-awb', 'Etiqueta ' + bonito(f.awb), 'bom'); dizer('rev-dica', 'Procurando o pedido…', 'fraco');
  try {
    const r = await ponte({ acao: 'conferir_awb', awb: f.awb }, 15000);
    if (foto !== f) return;
    f.po = r.po;
    if (r.po) dizer('rev-dica', 'Pedido ' + r.po, 'bom');
    else dizer('rev-dica', 'Não achei esta etiqueta no registro da FedEx. Confira se ela não foi trocada. Pode enviar assim mesmo.', 'aviso');
  } catch (x) { if (foto === f) dizer('rev-dica', 'Não deu para procurar o pedido agora (' + x.message + '). Pode enviar.', 'fraco'); }
}
/** Procura o maior ponto verde aceso (o visor da balanca). Nao achou: parte de baixo da foto. */
function acharVisor(t) {
  const L = 120, A = Math.max(1, Math.round(L * t.height / t.width)), c = document.createElement('canvas');
  c.width = L; c.height = A;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(t, 0, 0, L, A);
  const d = g.getImageData(0, 0, L, A).data, v = new Uint8Array(L * A);
  for (let i = 0; i < v.length; i++) { const r = d[i * 4], e = d[i * 4 + 1], b = d[i * 4 + 2]; v[i] = e > 70 && e > r * 1.6 && e > b * 1.15 ? 1 : 0; }
  let melhor = null;
  for (let i = 0; i < v.length; i++) {
    if (!v[i]) continue;
    const p = [i]; v[i] = 0; let n = 0, x0 = L, x1 = 0, y0 = A, y1 = 0;
    while (p.length) {
      const k = p.pop(), x = k % L, y = (k - x) / L;
      n++; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
      for (const [q, ok] of [[k - 1, x > 0], [k + 1, x < L - 1], [k - L, y > 0], [k + L, y < A - 1]]) if (ok && v[q]) { v[q] = 0; p.push(q); }
    }
    // o visor do peso e o da esquerda: entre os grandes, fica o mais a esquerda
    if (n >= 12 && (!melhor || n > melhor.n * 1.8 || (n > melhor.n * 0.55 && x0 < melhor.x0))) melhor = { n, x0, x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
  }
  return melhor ? [melhor.x / L, melhor.y / A] : [0.4, 0.8];
}
function ampliar(px, py) {
  const z = $('zoom'), t = foto.tela;
  z.width = z.clientWidth * (window.devicePixelRatio || 1); z.height = z.clientHeight * (window.devicePixelRatio || 1);
  const w = t.width * 0.42, h = w * z.height / z.width;
  const x = Math.min(Math.max(px * t.width - w / 2, 0), t.width - w), y = Math.min(Math.max(py * t.height - h / 2, 0), Math.max(0, t.height - h));
  z.getContext('2d').drawImage(t, x, y, w, h, 0, 0, z.width, z.height);
}
$('foto').addEventListener('click', e => {
  const r = $('foto').getBoundingClientRect(), t = foto.tela, f = Math.min(r.width / t.width, r.height / t.height);
  const x = (e.clientX - r.left - (r.width - t.width * f) / 2) / (t.width * f), y = (e.clientY - r.top - (r.height - t.height * f) / 2) / (t.height * f);
  if (x >= 0 && x <= 1 && y >= 0 && y <= 1) ampliar(x, y);
});
function descartar() { if (foto) { URL.revokeObjectURL(foto.url); $('foto').removeAttribute('src'); foto = null; } }
function outra() { descartar(); mostrar('camera'); }
$('b-outra').addEventListener('click', outra);
$('b-dig-outra').addEventListener('click', outra);
$('b-enviar').addEventListener('click', async () => {
  const f = foto;
  if (!f) return;
  $('b-enviar').disabled = true;
  await f.lendo; $('b-enviar').disabled = false;
  if (foto !== f || telaAtual !== 'revisar' || f.varias) return;
  if (f.awb) guardar(); else { $('d-po').value = ''; dizer('d-erro', '', 'erro'); poAvisado = ''; mostrar('digitar'); }
});
// Caso excepcional: etiqueta nao lida mesmo insistindo. Pede o numero do pedido (nunca o da etiqueta).
let poAvisado = '';
$('f-po').addEventListener('submit', async e => {
  e.preventDefault();
  const f = foto, po = $('d-po').value.trim();
  if (!/^\d{3,12}$/.test(po)) { dizer('d-erro', 'Digite só os números do pedido.', 'erro'); return; }
  if (poAvisado !== po) {
    $('b-usar').disabled = true; dizer('d-erro', 'Conferindo…', 'fraco');
    let achou = true;
    try { achou = (await ponte({ acao: 'conferir_po', po }, 6000)).achou; } catch (x) { /* sem internet ou ponte antiga: segue sem conferir */ }
    $('b-usar').disabled = false;
    if (foto !== f || telaAtual !== 'digitar') return;
    if (!achou) { poAvisado = po; dizer('d-erro', 'Não achei o pedido ' + po + ' no registro da FedEx. Confira o número. Se estiver certo, toque de novo.', 'aviso'); return; }
  }
  dizer('d-erro', '', 'erro'); f.po = po; guardar();
});

// ------------------------------------------------------------ fila de envio
function nomeDaFoto(f) {
  const d = f.quando, n = v => String(v).padStart(2, '0');
  return 'Foto_' + d.getFullYear() + '-' + n(d.getMonth() + 1) + '-' + n(d.getDate()) + '_' + n(d.getHours()) + '-' + n(d.getMinutes()) + '-' + n(d.getSeconds())
    + (f.awb ? '_AWB-' + f.awb : '_SEM-AWB') + (PO_CERTO.test(f.po) ? '_PO-' + f.po : '') + '.jpg';
}
async function guardar() {
  if (!foto) return;
  const f = foto;
  $('b-enviar').disabled = $('b-usar').disabled = true;
  try {
    await noBanco('readwrite', s => s.add({ nome: nomeDaFoto(f), awb: f.awb, po: f.po, dados: f.blob, erro: '' }));
    descartar(); mostrar('camera'); avisarGuardada(); atualizarFila(); enviarFila(); segundoPlano();   // nao espera o envio: ja pode fotografar a proxima
  } catch (x) {
    alert('Não consegui guardar a foto no celular (' + (x && x.name) + '). Ela continua na tela: tente enviar de novo.');
  } finally { $('b-enviar').disabled = $('b-usar').disabled = false; }
}
let fimDoAviso = 0;
/** So e chamado com a foto ja gravada no celular. O aviso nao bloqueia: a camera abre por baixo. */
function avisarGuardada() {
  $('ok').hidden = false;
  if (navigator.vibrate) navigator.vibrate(80);
  clearTimeout(fimDoAviso);
  fimDoAviso = setTimeout(() => { $('ok').hidden = true; }, 1600);
}
async function enviarFila() {
  if (enviando || !conexao()) return;
  enviando = true;
  try {
    await (navigator.locks ? navigator.locks.request('envio', { ifAvailable: true }, async t => { if (t) await enviarTodas(); }) : enviarTodas());
  } finally { enviando = false; atualizarFila(); }
}
async function atualizarFila(nome) {
  const n = (await fila()).length;
  $('b-fila').textContent = n ? 'Fotos (' + n + ')' : 'Fotos';
  $('naofeche').hidden = !n;
  $('naofeche').textContent = 'Enviando ' + (n > 1 ? n + ' fotos' : '1 foto') + '. Não feche o aplicativo ainda.';
  if (telaAtual === 'esperar') {
    if (n) $('esp-msg').textContent = (n > 1 ? 'Faltam ' + n + ' fotos' : 'Falta 1 foto') + ' para enviar.';
    else encerrar();
  }
  if (telaAtual === 'fila') desenharFila(nome);
}
async function desenharFila(nome) {
  const espera = await fila(), feitas = await lerDado('enviadas') || [], l = $('fila-lista');
  const quem = i => (i.po ? 'Pedido ' + i.po + ' · ' : '') + (i.awb ? bonito(i.awb) : 'sem número da etiqueta');
  l.textContent = '';
  const linha = (t, c) => { const e = document.createElement('li'); e.textContent = t; if (c) e.className = c; l.append(e); };
  for (const i of espera) linha((i.nome === nome ? '⏳ Enviando: ' : i.erro ? '⚠ Ainda não foi (' + i.erro + '): ' : '⏳ Esperando: ') + quem(i), i.erro && i.nome !== nome ? 'aviso' : '');
  for (const i of feitas) linha('✔ No Drive ' + new Date(i.em).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' · ' + quem(i));
  dizer('fila-msg', espera.length ? espera.length + (espera.length > 1 ? ' fotos ainda não chegaram' : ' foto ainda não chegou') + ' ao Drive. Pode continuar fotografando; não feche o aplicativo até a lista zerar.' : feitas.length ? 'Tudo chegou ao Drive. Nada ocupando o celular.' : 'Nenhuma foto enviada ainda.', espera.length ? 'aviso' : 'bom');
}
$('b-fila').addEventListener('click', () => { mostrar('fila'); enviarFila(); });
$('b-voltar').addEventListener('click', () => mostrar('camera'));
$('b-ligar-outro').addEventListener('click', () => mostrar('conectar'));

// ------------------------------------------------------------ fechar
/** Pede ao Android para continuar o envio mesmo com o aplicativo fechado, assim que houver internet. */
let temSegundoPlano = false;
async function segundoPlano() {
  try { await (await navigator.serviceWorker.ready).sync.register('fotos'); temSegundoPlano = true; } catch (x) { temSegundoPlano = false; }
}
// O botao voltar do celular passa por aqui. Inicio e arrastar para o lado o Android nao deixa interceptar.
const segurarVoltar = () => { if (!history.state || !history.state.segura) history.pushState({ segura: 1 }, ''); };
addEventListener('popstate', async () => {
  if (telaAtual === 'revisar' || telaAtual === 'digitar') { segurarVoltar(); outra(); return; }
  if (telaAtual === 'fila') { segurarVoltar(); mostrar('camera'); return; }
  if (telaAtual === 'camera' && (await fila()).length) {
    $('esp-extra').textContent = temSegundoPlano ? 'Se precisar mesmo sair, toque em voltar de novo: o celular tenta terminar o envio sozinho.' : 'Se sair agora, as fotos ficam guardadas e seguem quando você abrir de novo.';
    mostrar('esperar'); atualizarFila();
  }
});
$('b-esperar').addEventListener('click', () => { segurarVoltar(); mostrar('camera'); });
/** Tudo enviado e ninguem usando: desliga a camera e tenta fechar. Se o Android nao deixar, fica parado nesta tela. */
function encerrar() { mostrar('parado'); window.close(); }
let ultimoToque = Date.now();
addEventListener('pointerdown', () => { ultimoToque = Date.now(); if (telaAtual === 'camera') segurarVoltar(); }, true);
$('b-continuar').addEventListener('click', () => { segurarVoltar(); mostrar('camera'); });
const PARADO_MS = 3 * 60000;
async function verParado() {
  if (Date.now() - ultimoToque > PARADO_MS && ['camera', 'fila'].includes(telaAtual) && !enviando && !(await fila()).length) encerrar();
}
setInterval(verParado, 15000);

// ------------------------------------------------------------ comeco
new BroadcastChannel('fotos').onmessage = e => atualizarFila(e.data);
/** Aplicativo que ficou aberto: ao voltar para ele, ve se ha versao nova e recarrega. Nunca no meio de uma foto ou envio.
 *  No maximo uma recarga a cada 10 minutos, para nunca ficar recarregando sem parar. */
async function verVersao() {
  if (Date.now() - (+sessionStorage.getItem('recarga') || 0) < 600000) return;
  try {
    const m = /const VERSAO = '([^']+)'/.exec(await (await fetch('app.js', { cache: 'no-cache', signal: AbortSignal.timeout(8000) })).text());
    if (!m || m[1] === VERSAO || foto || enviando || $('disparar').disabled || !['camera', 'fila'].includes(telaAtual)) return;
    sessionStorage.setItem('recarga', Date.now());
    location.reload();
  } catch (x) { /* sem internet: fica com a versao que tem */ }
}
addEventListener('online', enviarFila);
addEventListener('hashchange', () => { if (location.hash) location.reload(); });   // codigo novo lido com o aplicativo aberto
setInterval(async () => { if ((await fila()).length) enviarFila(); }, 20000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { desligarCamera(); fila().then(f => { if (f.length) segundoPlano(); }); }
  else { ultimoToque = Date.now(); if (telaAtual === 'parado') mostrar('camera'); else if (telaAtual === 'camera') ligarCamera(); enviarFila(); verVersao(); }
});
async function comecar() {
  $('versao').textContent = 'Versão ' + VERSAO + '. Atualiza sozinho ao abrir com internet.';
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  try {
    if ('BarcodeDetector' in window && (await BarcodeDetector.getSupportedFormats()).includes('code_128'))
      leitor = new BarcodeDetector({ formats: (await BarcodeDetector.getSupportedFormats()).filter(f => f === 'code_128' || f === 'pdf417') });
  } catch (x) { /* sem leitor: a pessoa digita o pedido */ }
  if (!leitor) $('cam-dica').textContent = 'Este aparelho não lê código de barras: o número do pedido será digitado';
  if (conexao()) await gravarDado('conexao', conexao());
  if ((await fila()).length) segundoPlano();
  atualizarFila();
  const h = new URLSearchParams(location.hash.slice(1)), d = h.get('d'), k = h.get('k');
  if (location.hash) history.replaceState(null, '', location.pathname);   // a chave nao fica no endereco nem no historico
  if (d && k && (/^[A-Za-z0-9_-]{20,120}$/.test(d) || (LOCAL && d === 'teste')) && /^[A-Za-z0-9]{32,80}$/.test(k)) {
    mostrar('conectar');
    if (await conectar({ d, k })) return;
  }
  if (conexao()) mostrarInicio(); else mostrar('conectar');
  if (conexao()) enviarFila();
}
comecar();
