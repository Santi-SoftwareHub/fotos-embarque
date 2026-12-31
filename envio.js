// Guardar e enviar as fotos. Usado pela tela (app.js) e pelo envio em segundo plano (sw.js), que continua
// depois de o aplicativo ser fechado. Nada aqui pode mexer na tela.
'use strict';
const LOCAL = location.hostname === 'localhost';   // so para testar no computador, com a ponte de mentira
const canal = new BroadcastChannel('fotos');
/** Avisa a tela, se ela estiver aberta, que a fila mudou. */
const mudou = nome => canal.postMessage(nome || '');

function banco() {
  return new Promise((ok, nao) => {
    const r = indexedDB.open('fotos', 2);
    r.onupgradeneeded = e => {
      if (e.oldVersion < 1) r.result.createObjectStore('fila', { keyPath: 'nome' });
      if (e.oldVersion < 2) r.result.createObjectStore('dados');
    };
    r.onsuccess = () => ok(r.result); r.onerror = () => nao(r.error);
  });
}
async function noBanco(modo, f, loja = 'fila') {
  const b = await banco();
  try {
    return await new Promise((ok, nao) => {
      // strict: so da por gravado quando esta mesmo no armazenamento do celular
      const t = b.transaction(loja, modo, { durability: 'strict' }), r = f(t.objectStore(loja));
      t.oncomplete = () => ok(r.result); t.onerror = t.onabort = () => nao(t.error);
    });
  } finally { b.close(); }
}
const fila = () => noBanco('readonly', s => s.getAll());
const PO_CERTO = /^[A-Za-z0-9][A-Za-z0-9-]{2,24}$/;
/** A conexao e as ultimas enviadas ficam tambem aqui, porque o segundo plano nao le o localStorage. */
const lerDado = c => noBanco('readonly', s => s.get(c), 'dados');
const gravarDado = (c, v) => noBanco('readwrite', s => s.put(v, c), 'dados');

async function ponte(pedido, ms, con) {
  const c = con || await lerDado('conexao');
  if (!c) throw new Error('aplicativo sem conexão com a ponte');
  const url = LOCAL && c.d === 'teste' ? '/ponte' : 'https://script.google.com/macros/s/' + c.d + '/exec';
  let r;
  try {
    // texto simples: o Google nao aceita a pergunta previa que o navegador faz com JSON
    r = await fetch(url, { method: 'POST', body: JSON.stringify({ ...pedido, chave: c.k }), signal: AbortSignal.timeout(ms || 20000), credentials: 'omit' });
  } catch (x) { throw Object.assign(new Error('sem resposta da internet'), { rede: true }); }
  let j;
  try { j = await r.json(); } catch (x) { throw Object.assign(new Error('resposta estranha da ponte'), { rede: true }); }
  if (!j.ok) throw new Error(j.erro === 'acao desconhecida' ? 'a ponte ainda está na versão antiga' : (j.erro || 'erro na ponte'));
  return j;
}
async function base64(blob) {
  return new Promise((ok, nao) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = () => nao(r.error); r.readAsDataURL(blob); });
}
/** Um envio por vez, na tela ou no segundo plano. */
async function enviarTodas() {
  const tentadas = new Set();
  for (;;) {
    // olha a fila de novo a cada foto: pega tambem as tiradas durante o envio
    const i = (await fila()).find(f => !tentadas.has(f.nome));
    if (!i) return;
    let nome = i.nome; tentadas.add(nome);
    mudou(nome);
    try {
      if (i.awb && !i.po && !i.consultado) {
        // o pedido nao chegou a tempo na tela: procura uma vez, antes do 1o envio. Depois o nome nao muda mais,
        // para uma nova tentativa nunca virar foto repetida no Drive
        let po = '';
        try { po = (await ponte({ acao: 'conferir_awb', awb: i.awb }, 20000)).po; } catch (x) { if (x.rede) throw x; }
        const novo = PO_CERTO.test(po) ? nome.replace(/\.jpg$/, '_PO-' + po + '.jpg') : nome, velho = nome;
        i.consultado = true; i.erro = ''; if (novo !== nome) { i.po = po; i.nome = novo; }
        await noBanco('readwrite', s => { if (novo !== velho) s.delete(velho); return s.put(i); });
        nome = novo; tentadas.add(nome);
      }
      const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', await i.dados.arrayBuffer()))].map(b => b.toString(16).padStart(2, '0')).join('');
      const mandar = async n => ponte({ acao: 'salvar_foto', nome: n, sha256: sha, base64: await base64(i.dados) }, 120000);
      let r;
      try { r = await mandar(nome); } catch (x) {
        // a ponte 1.5 nao aceita SEM-AWB com o pedido no nome: melhor a foto chegar sem ele do que ficar presa
        if (!/_SEM-AWB_PO-/.test(nome) || !/fora do padrao/.test(x.message)) throw x;
        r = await mandar(nome.replace(/_PO-.*\.jpg$/, '.jpg'));
      }
      if (r.sha256 !== sha) throw new Error('o Drive não confirmou a foto inteira');
      const h = await lerDado('enviadas') || []; h.unshift({ nome: r.nome, awb: i.awb, po: i.po, em: Date.now() });
      await gravarDado('enviadas', h.slice(0, 30));
      await noBanco('readwrite', s => s.delete(nome));
    } catch (x) {
      const ainda = await noBanco('readonly', s => s.get(nome));
      if (ainda) { ainda.erro = x.message || 'erro'; await noBanco('readwrite', s => s.put(ainda)); }
      if (x.rede) return;   // sem internet: nao adianta tentar as outras agora
    }
    mudou();
  }
}
