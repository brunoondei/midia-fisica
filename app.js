import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const CFG = window.MF;
const sb = createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);
const IMG = 'https://image.tmdb.org/t/p/';
const $app = document.getElementById('app');

// ---------- estado ----------
const S = {
  user: null,
  titulos: [], copias: [], boxes: [],
  byId: new Map(), boxById: new Map(), copiasPor: new Map(), copiasBox: new Map(),
  filtros: { formato: 'todos', decada: '', pais: '', genero: '', onde: 'todas', upgrade: false, confirmar: false, multi: false, pessoa: '', ordem: 'titulo' },
  busca: '',
  limite: 120,
  statsCat: 'todas',
  tamanho: localStorage.getItem('mf_tam') || 'grande',
  omdbKey: localStorage.getItem('mf_omdb') || CFG.OMDB_KEY || '',
  imdbRodando: false,
  nomePt: localStorage.getItem('mf_nome') !== 'original',
  enriquecendo: false, enrFeitos: 0, enrTotal: 0,
};
const CATS = { filmes: 'filme', series: 'serie', musicais: 'musical' };
const CAT_LABEL = { filme: 'Filme', serie: 'Série', musical: 'Musical' };

// ---------- utilidades ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const uid = () => crypto.randomUUID();
const decada = a => a ? Math.floor(a / 10) * 10 : null;
const regiao = (() => { try { return new Intl.DisplayNames(['pt-BR'], { type: 'region' }); } catch { return null; } })();
const nomePais = iso => { try { return regiao ? regiao.of(iso) : iso; } catch { return iso; } };
const fmtOrdem = { 'DVD': 1, 'Blu-ray': 2, '4K': 3 };
const fmtClasse = f => f === '4K' ? 'uhd' : f === 'Blu-ray' ? 'bd' : '';
const fmtCurto = f => f === 'Blu-ray' ? 'BD' : f;
function toast(msg) {
  document.querySelectorAll('.toast').forEach(x => x.remove());
  const d = document.createElement('div'); d.className = 'toast'; d.textContent = msg;
  document.body.appendChild(d); setTimeout(() => d.remove(), 2600);
}
function nomeDe(t) {
  if (S.nomePt) return t.titulo_br || t.titulo;
  return t.titulo_original || t.titulo;
}
function subNome(t) {
  const principal = nomeDe(t);
  const outro = S.nomePt ? (t.titulo_original || t.titulo) : (t.titulo_br || t.titulo);
  return outro && norm(outro) !== norm(principal) ? outro : '';
}
function chave(t) { return norm(nomeDe(t)).replace(/^(the|a|an|o|os|as|um|uma|le|la|les|il|el|der|die|das)\s+/, ''); }

// ---------- dados ----------
async function carregaTudo() {
  const pega = async tabela => {
    let out = [], de = 0;
    while (true) {
      const { data, error } = await sb.from(tabela).select('*').range(de, de + 999);
      if (error) throw error;
      out = out.concat(data);
      if (data.length < 1000) break;
      de += 1000;
    }
    return out;
  };
  const [t, c, b] = await Promise.all([pega('titulos'), pega('copias'), pega('boxes')]);
  S.titulos = t; S.copias = c; S.boxes = b;
  reindexa();
}
function reindexa() {
  S.byId = new Map(S.titulos.map(t => [t.id, t]));
  S.boxById = new Map(S.boxes.map(b => [b.id, b]));
  S.copiasPor = new Map(); S.copiasBox = new Map();
  for (const c of S.copias) {
    if (!S.copiasPor.has(c.titulo_id)) S.copiasPor.set(c.titulo_id, []);
    S.copiasPor.get(c.titulo_id).push(c);
    if (c.box_id) {
      if (!S.copiasBox.has(c.box_id)) S.copiasBox.set(c.box_id, []);
      S.copiasBox.get(c.box_id).push(c);
    }
  }
  for (const l of S.copiasPor.values()) l.sort((a, b) => (fmtOrdem[a.formato] || 0) - (fmtOrdem[b.formato] || 0) || String(a.versao || '').localeCompare(String(b.versao || '')));
}
async function salva(tabela, id, patch) {
  const { error } = await sb.from(tabela).update(patch).eq('id', id);
  if (error) { toast('Erro ao salvar: ' + error.message); throw error; }
  const lista = tabela === 'titulos' ? S.titulos : tabela === 'copias' ? S.copias : S.boxes;
  const item = lista.find(x => x.id === id);
  if (item) Object.assign(item, patch);
  reindexa();
}
async function insere(tabela, rows) {
  const { error } = await sb.from(tabela).insert(rows);
  if (error) { toast('Erro ao salvar: ' + error.message); throw error; }
  const lista = tabela === 'titulos' ? S.titulos : tabela === 'copias' ? S.copias : S.boxes;
  lista.push(...rows);
  reindexa();
}
async function apaga(tabela, id) {
  const { error } = await sb.from(tabela).delete().eq('id', id);
  if (error) { toast('Erro ao apagar: ' + error.message); throw error; }
  if (tabela === 'titulos') { S.titulos = S.titulos.filter(x => x.id !== id); S.copias = S.copias.filter(c => c.titulo_id !== id); }
  if (tabela === 'copias') S.copias = S.copias.filter(x => x.id !== id);
  if (tabela === 'boxes') { S.boxes = S.boxes.filter(x => x.id !== id); S.copias.forEach(c => { if (c.box_id === id) c.box_id = null; }); }
  reindexa();
}

// ---------- TMDb ----------
async function tmdb(caminho, params = {}) {
  const u = new URL('https://api.themoviedb.org/3' + caminho);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v);
  for (let tent = 0; tent < 4; tent++) {
    const r = await fetch(u, { headers: { Authorization: 'Bearer ' + CFG.TMDB_TOKEN, accept: 'application/json' } });
    if (r.status === 429) { await new Promise(s => setTimeout(s, 1500 * (tent + 1))); continue; }
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('TMDb ' + r.status);
    return r.json();
  }
  throw new Error('TMDb ocupado');
}
async function detalhesTmdb(id, tipo) {
  const d = await tmdb(`/${tipo}/${id}`, { language: 'pt-BR', append_to_response: 'credits' });
  if (!d) return null;
  const crew = d.credits?.crew || [];
  let diretores = tipo === 'movie'
    ? crew.filter(p => p.job === 'Director')
    : (d.created_by || []);
  diretores = diretores.map(p => ({ id: p.id, nome: p.name, genero: p.gender ?? 0, foto: p.profile_path || null }));
  const elenco = (d.credits?.cast || []).slice(0, 15).map(p => ({ id: p.id, nome: p.name, genero: p.gender ?? 0, personagem: p.character || '', foto: p.profile_path || null }));
  const paisesIso = tipo === 'movie' ? (d.production_countries || []).map(c => c.iso_3166_1) : (d.origin_country || []);
  const data = tipo === 'movie' ? d.release_date : d.first_air_date;
  const patch = {
    tmdb_id: d.id, tmdb_tipo: tipo,
    titulo_br: (tipo === 'movie' ? d.title : d.name) || null,
    titulo_original: (tipo === 'movie' ? d.original_title : d.original_name) || null,
    sinopse: d.overview || null,
    poster_url: d.poster_path ? IMG + 'w500' + d.poster_path : null,
    generos: (d.genres || []).map(g => g.name),
    paises: paisesIso.map(nomePais),
    diretores, elenco,
  };
  const dur = tipo === 'movie' ? d.runtime : (d.episode_run_time || [])[0];
  if (dur) patch.duracao = dur;
  if (data && data.length >= 4) patch.ano_tmdb = parseInt(data.slice(0, 4));
  return patch;
}
async function achaTmdb(t) {
  if (t.imdb_id) {
    const f = await tmdb(`/find/${t.imdb_id}`, { external_source: 'imdb_id' });
    if (f) {
      if (f.movie_results?.length) return { id: f.movie_results[0].id, tipo: 'movie', certo: true };
      if (f.tv_results?.length) return { id: f.tv_results[0].id, tipo: 'tv', certo: true };
      if (f.tv_season_results?.length) return { id: f.tv_season_results[0].show_id, tipo: 'tv', certo: true };
    }
  }
  const tipo = t.categoria === 'serie' ? 'tv' : 'movie';
  const r = await tmdb(`/search/${tipo}`, { query: t.titulo, year: tipo === 'movie' ? t.ano : undefined, first_air_date_year: tipo === 'tv' ? t.ano : undefined, language: 'pt-BR' });
  const res = r?.results || [];
  if (!res.length) return null;
  const alvo = norm(t.titulo);
  const igual = res.find(x => norm(x.title || x.name) === alvo || norm(x.original_title || x.original_name) === alvo);
  return { id: (igual || res[0]).id, tipo, certo: !!igual };
}
function aplicaPatchTmdb(t, p, manterAno = true) {
  const patch = { ...p };
  const anoT = patch.ano_tmdb; delete patch.ano_tmdb;
  if (!manterAno || !t.ano) patch.ano = anoT || t.ano;
  if (!patch.poster_url) delete patch.poster_url;
  if (!patch.sinopse) delete patch.sinopse;
  if (!patch.paises?.length) delete patch.paises;
  if (!patch.generos?.length) delete patch.generos;
  if (!patch.diretores?.length && t.diretores?.length) delete patch.diretores;
  return patch;
}
async function enriquece(t) {
  try {
    const hit = await achaTmdb(t);
    if (!hit) { await salva('titulos', t.id, { tmdb_id: -1, a_confirmar: true }); return; }
    const p = await detalhesTmdb(hit.id, hit.tipo);
    if (!p) { await salva('titulos', t.id, { tmdb_id: -1, a_confirmar: true }); return; }
    const patch = aplicaPatchTmdb(t, p);
    if (!hit.certo) patch.a_confirmar = true;
    await salva('titulos', t.id, patch);
  } catch (e) {
    console.warn('TMDb falhou para', t.titulo, e);
  }
}
async function rodaEnriquecimento() {
  if (S.enriquecendo) return;
  const fila = S.titulos.filter(t => t.tmdb_id == null);
  if (!fila.length) return;
  S.enriquecendo = true; S.enrFeitos = 0; S.enrTotal = fila.length;
  atualizaBanner();
  let i = 0;
  const trabalhador = async () => {
    while (i < fila.length && S.enriquecendo) {
      const t = fila[i++];
      await enriquece(t);
      S.enrFeitos++;
      if (S.enrFeitos % 10 === 0 || S.enrFeitos === S.enrTotal) atualizaBanner();
    }
  };
  await Promise.all(Array.from({ length: 6 }, trabalhador));
  S.enriquecendo = false;
  atualizaBanner();
  render();
}
function atualizaBanner() {
  const el = document.getElementById('enrbanner');
  if (!el) return;
  const pend = S.titulos.filter(t => t.tmdb_id == null).length;
  if (S.enriquecendo) {
    const pct = Math.round(100 * S.enrFeitos / Math.max(1, S.enrTotal));
    el.className = 'banner';
    el.innerHTML = `<span>Buscando pôsteres, elenco e diretores no TMDb: ${S.enrFeitos} de ${S.enrTotal}</span><div class="progress"><div style="width:${pct}%"></div></div><button class="btn" data-act="pausaenr">Pausar</button>`;
  } else if (pend) {
    el.className = 'banner';
    el.innerHTML = `<span>${pend} títulos ainda sem dados do TMDb.</span><button class="btn primary" data-act="enr">Continuar busca</button>`;
  } else { el.className = 'hidden'; el.innerHTML = ''; }
}

// ---------- notas do IMDb (OMDb) ----------
function formOmdb() {
  const pend = S.titulos.filter(t => t.imdb_id && t.nota_imdb == null).length;
  modal(`<h2>Notas do IMDb</h2><p style="color:var(--tx2);line-height:1.5">As notas do IMDb vêm do OMDb, um serviço gratuito que libera 1.000 consultas por dia. Cole aqui a chave que chegou no seu e-mail. O app vai buscando as notas aos poucos e continua no dia seguinte se passar do limite.</p>
    <form id="fo"><div class="field"><label>Chave do OMDb</label><input name="k" value="${esc(S.omdbKey)}" placeholder="ex.: a1b2c3d4" autocomplete="off"></div>
    <div class="note">${pend} títulos ainda sem nota do IMDb.</div>
    <div class="sheetactions"><div class="r"><button type="button" class="btn" id="cancel">Fechar</button><button class="btn primary">Salvar e buscar</button></div></div></form>`, m => {
    m.querySelector('#cancel').onclick = fechaModal;
    m.querySelector('#fo').onsubmit = e => {
      e.preventDefault();
      S.omdbKey = new FormData(e.target).get('k').trim();
      localStorage.setItem('mf_omdb', S.omdbKey); localStorage.removeItem('mf_omdb_esgotado');
      fechaModal(); toast('Buscando notas do IMDb...'); rodaImdb();
    };
  });
}
async function rodaImdb() {
  if (!S.omdbKey || S.imdbRodando) return;
  const hoje = new Date().toISOString().slice(0, 10);
  if (localStorage.getItem('mf_omdb_esgotado') === hoje) return;
  const fila = S.titulos.filter(t => t.imdb_id && t.nota_imdb == null);
  if (!fila.length) return;
  S.imdbRodando = true;
  let i = 0, feitos = 0, parar = false;
  const trab = async () => {
    while (i < fila.length && !parar) {
      const t = fila[i++];
      try {
        const r = await fetch(`https://www.omdbapi.com/?apikey=${encodeURIComponent(S.omdbKey)}&i=${t.imdb_id}`);
        const d = await r.json();
        if (d.Response === 'False') {
          if (/limit/i.test(d.Error || '')) { parar = true; localStorage.setItem('mf_omdb_esgotado', hoje); break; }
          if (/invalid api key/i.test(d.Error || '')) { parar = true; toast('A chave do OMDb não foi aceita. Confira no menu ⋯'); break; }
          await salva('titulos', t.id, { nota_imdb: 0 }); continue;
        }
        const n = parseFloat(d.imdbRating);
        await salva('titulos', t.id, { nota_imdb: isNaN(n) ? 0 : n });
        feitos++;
      } catch (e) { console.warn('OMDb', e); parar = true; }
    }
  };
  await Promise.all([trab(), trab(), trab()]);
  S.imdbRodando = false;
  if (feitos) { toast(`${feitos} notas do IMDb atualizadas`); render(); }
}

// ---------- importação ----------
async function importa(onProg, arquivo) {
  let d;
  if (arquivo) d = JSON.parse(await arquivo.text());
  else { const r = await fetch('migracao.json'); if (!r.ok) throw new Error('SEM_ARQUIVO'); d = await r.json(); }
  const boxId = new Map();
  const boxes = d.boxes.map(b => { const id = uid(); boxId.set(b.nome, id); return { id, nome: b.nome, a_confirmar: !!b.a_confirmar }; });
  const titulos = [], copias = [];
  for (const t of d.titulos) {
    const id = uid();
    titulos.push({
      id, categoria: t.categoria, titulo: t.titulo, titulo_original: t.titulo_original || null, ano: t.ano, duracao: t.duracao,
      sinopse: t.sinopse || null, poster_url: t.poster_clz || null, paises: t.paises || [], generos: t.generos || [],
      diretores: t.diretores || [], imdb_id: t.imdb_id, nota_pessoal: t.nota_pessoal, a_confirmar: !!t.a_confirmar,
    });
    for (const c of t.copias) copias.push({
      id: uid(), titulo_id: id, box_id: c.box ? boxId.get(c.box) : null, formato: c.formato, versao: c.versao, selo: c.selo,
      distribuidora: c.distribuidora, regiao: c.regiao, na_pasta: c.na_pasta, data_compra: c.data_compra,
      adicionado_em: c.adicionado_em || new Date().toISOString(), codigo_barras: c.codigo_barras, clz_id: c.clz_id,
    });
  }
  const total = boxes.length + titulos.length + copias.length; let feito = 0;
  const lote = async (tabela, rows, n) => {
    for (let i = 0; i < rows.length; i += n) {
      const parte = rows.slice(i, i + n);
      const { error } = await sb.from(tabela).insert(parte);
      if (error) throw error;
      feito += parte.length; onProg(feito / total);
    }
  };
  await lote('boxes', boxes, 200);
  await lote('titulos', titulos, 250);
  await lote('copias', copias, 400);
}

// ---------- roteamento ----------
function rota() {
  const h = location.hash.replace(/^#\/?/, '') || 'filmes';
  const [p, id] = h.split('/');
  return { p, id: id ? decodeURIComponent(id) : null };
}
window.addEventListener('hashchange', () => { S.limite = S.tamanho === 'pequeno' ? 360 : S.tamanho === 'medio' ? 200 : 120; render(); window.scrollTo(0, 0); });

// ---------- telas ----------
function telaLogin(msg = '') {
  $app.innerHTML = `<div class="center"><form class="loginbox" id="login">
    <div class="logo">Mídia <span>Física</span></div><p>Sua coleção, do seu jeito.</p>
    <div class="field"><label>E-mail</label><input type="email" name="email" autocomplete="username" required></div>
    <div class="field"><label>Senha</label><input type="password" name="senha" autocomplete="current-password" required></div>
    <button class="btn primary" style="width:100%;margin-top:6px">Entrar</button>
    <div class="err">${esc(msg)}</div></form></div>`;
  document.getElementById('login').onsubmit = async e => {
    e.preventDefault();
    const f = new FormData(e.target);
    e.target.querySelector('button').disabled = true;
    const { data, error } = await sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('senha') });
    if (error) return telaLogin('E-mail ou senha não conferem.');
    S.user = data.user; inicia();
  };
}
function telaImportar() {
  $app.innerHTML = `<div class="center"><div class="loginbox">
    <div class="logo">Mídia <span>Física</span></div>
    <p>Seu banco está vazio. Vamos trazer a coleção que veio do CLZ: 1.525 discos, organizados em títulos, cópias e boxes.</p>
    <button class="btn primary" id="imp" style="width:100%">Importar minha coleção</button>
    <input type="file" id="arq" accept=".json,application/json" class="hidden">
    <div class="progress hidden" id="pb"><div></div></div><div class="err" id="impmsg" style="color:var(--tx2)"></div></div></div>`;
  const roda = async (btn, arquivo) => {
    btn.disabled = true;
    const pb = document.getElementById('pb'); pb.classList.remove('hidden');
    const msg = document.getElementById('impmsg'); msg.textContent = 'Subindo os discos...';
    try {
      await importa(p => { pb.firstElementChild.style.width = Math.round(p * 100) + '%'; }, arquivo);
      msg.textContent = 'Pronto! Abrindo a coleção...';
      await carregaTudo(); render(); rodaEnriquecimento();
    } catch (err) {
      btn.disabled = false; pb.classList.add('hidden');
      if (err.message === 'SEM_ARQUIVO') {
        msg.style.color = 'var(--tx2)'; msg.textContent = 'O arquivo da coleção não está no site. Escolha o migracao.json no seu computador.';
        btn.textContent = 'Escolher o arquivo migracao.json';
        btn.onclick = () => document.getElementById('arq').click();
        return;
      }
      msg.style.color = '#f08a86'; msg.textContent = 'Deu erro na importação: ' + (err.message || err) + '. Me manda um print disso.';
    }
  };
  const btn = document.getElementById('imp');
  btn.onclick = () => roda(btn);
  document.getElementById('arq').onchange = e => { if (e.target.files[0]) roda(btn, e.target.files[0]); };
}

function shell(conteudo, aba) {
  const n = c => S.titulos.filter(t => t.categoria === c).length;
  const abas = [['filmes', 'Filmes', n('filme')], ['series', 'Séries', n('serie')], ['musicais', 'Musicais', n('musical')], ['boxes', 'Boxes', S.boxes.length], ['numeros', 'Números', ''], ['watchlist', 'Watchlist', S.titulos.filter(t => t.watchlist_em).length]];
  return `<header class="top"><div class="toprow">
    <a class="logo" href="#/filmes">Mídia <span>Física</span></a>
    <div class="search"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
    <input id="busca" type="search" placeholder="Buscar título, diretor, ator, box..." value="${esc(S.busca)}"></div>
    <button class="iconbtn primary" data-act="adicionar">+ <span class="hidesm">Adicionar</span></button>
    <button class="iconbtn" data-act="menu" aria-label="Menu">⋯</button></div>
    <nav class="tabs">${abas.map(([k, l, c]) => `<a href="#/${k}" class="${aba === k ? 'on' : ''}">${l}${c !== '' ? `<small>${c}</small>` : ''}</a>`).join('')}</nav>
  </header><main><div id="enrbanner" class="hidden"></div>${conteudo}</main>`;
}

function render() {
  if (!S.user) return;
  const { p, id } = rota();
  let html;
  if (p === 't' && id) html = shell(fichaTitulo(id), '');
  else if (p === 'box' && id) html = shell(paginaBox(id), 'boxes');
  else if (p === 'boxes') html = shell(listaBoxes(), 'boxes');
  else if (p === 'numeros') html = shell(numeros(), 'numeros');
  else if (p === 'watchlist') html = shell(watchlist(), 'watchlist');
  else html = shell(listaTitulos(CATS[p] || 'filme'), CATS[p] ? p : 'filmes');
  $app.innerHTML = html;
  atualizaBanner();
  const b = document.getElementById('busca');
  b.oninput = () => {
    S.busca = b.value; S.limite = 120;
    const r = rota();
    if (!CATS[r.p] && r.p !== 'boxes') { location.hash = '#/filmes'; return; }
    const pos = b.selectionStart; render();
    const nb = document.getElementById('busca'); nb.focus(); nb.setSelectionRange(pos, pos);
  };
}

// lista de títulos
function filtra(cat) {
  const f = S.filtros, q = norm(S.busca);
  let l = S.titulos.filter(t => t.categoria === cat);
  if (q) l = l.filter(t => {
    if (norm(t.titulo).includes(q) || norm(t.titulo_br).includes(q) || norm(t.titulo_original).includes(q)) return true;
    if ((t.diretores || []).some(p => norm(p.nome).includes(q))) return true;
    if ((t.elenco || []).slice(0, 8).some(p => norm(p.nome).includes(q))) return true;
    return (S.copiasPor.get(t.id) || []).some(c => c.box_id && norm(S.boxById.get(c.box_id)?.nome).includes(q));
  });
  if (f.formato !== 'todos') l = l.filter(t => (S.copiasPor.get(t.id) || []).some(c => c.formato === f.formato));
  if (f.decada) l = l.filter(t => String(decada(t.ano)) === f.decada);
  if (f.pais) l = l.filter(t => (t.paises || []).includes(f.pais));
  if (f.genero) l = l.filter(t => (t.generos || []).includes(f.genero));
  if (f.onde === 'pasta') l = l.filter(t => (S.copiasPor.get(t.id) || []).some(c => c.na_pasta));
  if (f.onde === 'caixa') l = l.filter(t => (S.copiasPor.get(t.id) || []).some(c => !c.na_pasta));
  if (f.upgrade) l = l.filter(t => t.quero_upgrade);
  if (f.confirmar) l = l.filter(t => t.a_confirmar);
  if (f.multi) l = l.filter(t => (S.copiasPor.get(t.id) || []).length > 1);
  if (f.pessoa) l = l.filter(t => (t.diretores || []).some(p => p.nome === f.pessoa) || (t.elenco || []).some(p => p.nome === f.pessoa));
  const ad = t => Math.max(...(S.copiasPor.get(t.id) || []).map(c => Date.parse(c.adicionado_em) || 0), 0);
  const ord = {
    titulo: (a, b) => chave(a).localeCompare(chave(b), 'pt'),
    ano: (a, b) => (a.ano || 9999) - (b.ano || 9999) || chave(a).localeCompare(chave(b), 'pt'),
    anodesc: (a, b) => (b.ano || 0) - (a.ano || 0) || chave(a).localeCompare(chave(b), 'pt'),
    recentes: (a, b) => ad(b) - ad(a),
    duracao: (a, b) => (a.duracao || 9999) - (b.duracao || 9999) || chave(a).localeCompare(chave(b), 'pt'),
    imdb: (a, b) => (b.nota_imdb || -1) - (a.nota_imdb || -1) || chave(a).localeCompare(chave(b), 'pt'),
    watch: (a, b) => (Date.parse(b.watchlist_em) || 0) - (Date.parse(a.watchlist_em) || 0),
    nota: (a, b) => (b.nota_pessoal || 0) - (a.nota_pessoal || 0) || chave(a).localeCompare(chave(b), 'pt'),
  }[f.ordem];
  return l.sort(ord);
}
function opcoes(cat, campo) {
  const cont = new Map();
  for (const t of S.titulos) if (t.categoria === cat) for (const v of (t[campo] || [])) cont.set(v, (cont.get(v) || 0) + 1);
  return [...cont.entries()].sort((a, b) => b[1] - a[1]);
}
function cardTitulo(t) {
  const cs = S.copiasPor.get(t.id) || [];
  const fmts = [...new Set(cs.map(c => c.formato))].sort((a, b) => fmtOrdem[a] - fmtOrdem[b]);
  const n = nomeDe(t);
  return `<a class="card" href="#/t/${t.id}" title="${esc(n)}${t.ano ? ` (${t.ano})` : ''}"><div class="poster">${t.poster_url ? `<img loading="lazy" src="${esc(t.poster_url)}" alt="">` : `<div class="ph">${esc(n)}</div>`}
    <div class="badges">${fmts.map(f => `<span class="fmt ${fmtClasse(f)}">${fmtCurto(f)}</span>`).join('')}</div>
    ${t.quero_upgrade ? '<span class="flag" title="Quero upgrade">⬆</span>' : t.a_confirmar ? '<span class="flag" title="A confirmar">?</span>' : ''}</div>
    ${t.watchlist_em ? '<span class="wl" title="Na watchlist">◉</span>' : ''}
    <div class="t">${esc(n)}</div><div class="y">${t.ano || ''}${S.filtros.ordem === 'duracao' && t.duracao ? ` · ${t.duracao} min` : ''}${S.filtros.ordem === 'imdb' && t.nota_imdb ? ` · IMDb ${String(t.nota_imdb).replace('.', ',')}` : ''}${cs.length > 1 ? ` · ${cs.length} cópias` : ''}</div></a>`;
}
function listaTitulos(cat) {
  const f = S.filtros;
  const lista = filtra(cat);
  const decs = [...new Set(S.titulos.filter(t => t.categoria === cat && t.ano).map(t => decada(t.ano)))].sort();
  const seg = (campo, ops) => `<div class="seg">${ops.map(([v, l]) => `<button data-f="${campo}" data-v="${v}" class="${f[campo] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  const sel = (campo, ph, ops) => `<select class="sel opt" data-fs="${campo}"><option value="">${ph}</option>${ops.map(([v, n]) => `<option value="${esc(v)}" ${f[campo] === String(v) ? 'selected' : ''}>${esc(v)}${n ? ` (${n})` : ''}</option>`).join('')}</select>`;
  const chip = (campo, l) => `<button class="chip opt ${f[campo] ? 'on' : ''}" data-ft="${campo}">${l}</button>`;
  const nAtivos = [f.decada, f.pais, f.genero, f.onde !== 'todas', f.multi, f.upgrade, f.confirmar].filter(Boolean).length;
  return `<div class="filters ${S.filtrosAbertos ? 'aberto' : ''}">
    ${seg('formato', [['todos', 'Todos'], ['DVD', 'DVD'], ['Blu-ray', 'Blu-ray'], ['4K', '4K']])}
    <button class="chip filtbtn ${nAtivos ? 'on' : ''}" data-act="filtros">Filtros${nAtivos ? ` (${nAtivos})` : ''}</button>
    <select class="sel opt" data-fs="decada"><option value="">Década</option>${decs.map(d => `<option value="${d}" ${f.decada === String(d) ? 'selected' : ''}>Anos ${String(d).slice(2)} · ${d}</option>`).join('')}</select>
    ${sel('pais', 'País', opcoes(cat, 'paises'))}
    ${sel('genero', 'Gênero', opcoes(cat, 'generos'))}
    <span class="opt">${seg('onde', [['todas', 'Tudo'], ['pasta', 'Pasta'], ['caixa', 'Caixa']])}</span>
    ${chip('multi', 'Várias cópias')}${chip('upgrade', '⬆ Quero upgrade')}${chip('confirmar', '? A confirmar')}
    <select class="sel" data-fs="ordem">${[['titulo', 'A–Z'], ['ano', 'Mais antigos'], ['anodesc', 'Mais novos'], ['recentes', 'Adicionados recentemente'], ['duracao', 'Duração (mais curtos)'], ['imdb', 'Nota IMDb (maiores)'], ['nota', 'Minha nota']].map(([v, l]) => `<option value="${v}" ${f.ordem === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    ${f.pessoa ? `<span class="activefilter">${esc(f.pessoa)}<button data-act="limpapessoa">×</button></span>` : ''}
    <div class="seg">${[['grande', 'Grande'], ['medio', 'Médio'], ['pequeno', 'Pequeno']].map(([v, l]) => `<button data-act="tam" data-v="${v}" class="${S.tamanho === v ? 'on' : ''}">${l}</button>`).join('')}</div>
    <span class="count">${lista.length} ${lista.length === 1 ? 'título' : 'títulos'}</span></div>
    ${lista.length ? `<div class="grid ${S.tamanho}">${lista.slice(0, S.limite).map(cardTitulo).join('')}</div>` : '<div class="empty">Nada por aqui com esses filtros.</div>'}
    ${lista.length > S.limite ? `<div class="more"><button class="btn" data-act="mais">Mostrar mais (${lista.length - S.limite})</button></div>` : ''}`;
}

// ficha
function fichaTitulo(id) {
  const t = S.byId.get(id);
  if (!t) return '<div class="empty">Título não encontrado.</div>';
  const cs = S.copiasPor.get(t.id) || [];
  const n = nomeDe(t), sub = subNome(t);
  const aba = Object.entries(CATS).find(([, v]) => v === t.categoria)?.[0] || 'filmes';
  const pessoa = p => `<a class="person" href="#/${aba}" data-pessoa="${esc(p.nome)}"><div class="ph" style="${p.foto ? `background-image:url('${IMG}w185${p.foto}')` : ''}">${p.foto ? '' : esc(p.nome[0] || '?')}</div>${esc(p.nome)}${p.personagem ? `<div class="c">${esc(p.personagem)}</div>` : ''}</a>`;
  const copia = c => {
    const b = c.box_id ? S.boxById.get(c.box_id) : null;
    return `<div class="copy">${b ? `<a href="#/box/${b.id}">${b.capa_url ? `<img class="boxthumb" src="${esc(b.capa_url)}" alt="">` : `<div class="boxthumb" style="display:flex;align-items:center;justify-content:center;font-size:22px">▣</div>`}</a>` : ''}
      <div class="body"><div class="l1"><span class="fmt ${fmtClasse(c.formato)}">${esc(c.formato)}</span>${c.versao ? `<b>${esc(c.versao)}</b>` : '<span style="color:var(--tx2)">Edição simples</span>'}<span class="where ${c.na_pasta ? 'pasta' : ''}">${c.na_pasta ? 'Na pasta' : 'Na caixa'}</span></div>
      <div class="l2">${b ? `Box <a href="#/box/${b.id}">${esc(b.nome)}</a><br>` : 'Avulso<br>'}${[c.selo, c.distribuidora, c.regiao].filter(Boolean).map(esc).join(' · ')}${c.data_compra ? `${c.selo || c.distribuidora || c.regiao ? '<br>' : ''}Comprado em ${new Date(c.data_compra + 'T12:00').toLocaleDateString('pt-BR')}` : ''}${c.notas ? `<br><i>${esc(c.notas)}</i>` : ''}</div></div>
      <button class="edit" data-act="editcopia" data-id="${c.id}">✎ Editar</button></div>`;
  };
  const stars = Array.from({ length: 10 }, (_, i) => `<button data-act="nota" data-v="${i + 1}" class="${(t.nota_pessoal || 0) > i ? 'on' : ''}">★</button>`).join('');
  return `<div class="hero">${t.poster_url ? `<div class="bgimg" style="background-image:url('${esc(t.poster_url)}')"></div>` : ''}
    <div class="in"><div class="poster">${t.poster_url ? `<img src="${esc(t.poster_url)}" alt="">` : `<div class="ph">${esc(n)}</div>`}</div>
    <div style="flex:1;min-width:0"><span class="pill">${CAT_LABEL[t.categoria]}</span>
      <h1>${esc(n)}</h1>${sub ? `<div class="orig">${esc(sub)}</div>` : ''}
      <div class="meta">${t.ano ? `<span>${t.ano}</span>` : ''}${t.duracao ? `<span>${t.duracao} min</span>` : ''}${t.nota_imdb ? `<span>IMDb ${String(t.nota_imdb).replace('.', ',')}</span>` : ''}${t.tmdb_tipo === 'movie' && t.tmdb_id > 0 ? `<a href="https://letterboxd.com/tmdb/${t.tmdb_id}" target="_blank" rel="noopener" style="color:var(--acc2)">Letterboxd ↗</a>` : ''}
        ${(t.diretores || []).length ? `<span>${t.tmdb_tipo === 'tv' ? 'Criação' : 'Direção'}: ${t.diretores.map(p => `<a href="#/${aba}" data-pessoa="${esc(p.nome)}" style="color:var(--tx)">${esc(p.nome)}</a>`).join(', ')}</span>` : ''}</div>
      <div class="meta">${(t.paises || []).map(p => `<a class="pill" href="#/${aba}" data-fpais="${esc(p)}">${esc(p)}</a>`).join('')}${(t.generos || []).map(g => `<a class="pill" href="#/${aba}" data-fgenero="${esc(g)}">${esc(g)}</a>`).join('')}</div>
      ${t.sinopse ? `<p class="sinopse">${esc(t.sinopse)}</p>` : ''}
      <div class="meta" style="align-items:center">Minha nota <span class="stars">${stars}</span>${t.nota_pessoal ? `<span>${t.nota_pessoal}/10</span>` : ''}</div>
      <div class="actions">
        <button class="btn ${t.quero_upgrade ? 'primary' : ''}" data-act="upgrade">⬆ ${t.quero_upgrade ? 'Na lista de upgrade' : 'Quero upgrade'}</button>
        <button class="btn ${t.watchlist_em ? 'primary' : ''}" data-act="watch">${t.watchlist_em ? '◉ Na watchlist' : '+ Watchlist'}</button>
        <button class="btn" data-act="novacopia">+ Cópia</button>
        <button class="btn" data-act="edittitulo">Editar</button>
      </div></div></div></div>
    ${t.a_confirmar ? `<div class="warnbox"><span>Este título está marcado como <b>a confirmar</b>: a correspondência no TMDb ou a edição podem estar erradas.</span><button class="btn" data-act="trocatmdb">Trocar correspondência</button><button class="btn" data-act="confirma">Está certo</button></div>` : ''}
    <div class="section"><h2>Na estante · ${cs.length} ${cs.length === 1 ? 'cópia' : 'cópias'}</h2><div class="copies">${cs.map(copia).join('')}</div></div>
    ${(t.elenco || []).length ? `<div class="section"><h2>Elenco</h2><div class="people">${t.elenco.slice(0, 15).map(pessoa).join('')}</div></div>` : ''}
    ${t.notas ? `<div class="section"><h2>Notas</h2><p class="sinopse">${esc(t.notas)}</p></div>` : ''}`;
}

// watchlist
function watchlist() {
  const q = norm(S.busca);
  let l = S.titulos.filter(t => t.watchlist_em && (!q || norm(nomeDe(t)).includes(q) || norm(t.titulo).includes(q)));
  const o = S.filtros.ordemWl || 'watch';
  const ords = { watch: (a, b) => (Date.parse(b.watchlist_em) || 0) - (Date.parse(a.watchlist_em) || 0), titulo: (a, b) => chave(a).localeCompare(chave(b), 'pt'), duracao: (a, b) => (a.duracao || 9999) - (b.duracao || 9999), imdb: (a, b) => (b.nota_imdb || -1) - (a.nota_imdb || -1) };
  l.sort(ords[o]);
  const horas = Math.round(l.reduce((s, t) => s + (t.duracao || 0), 0) / 60);
  return `<div class="filters"><select class="sel" data-fs="ordemWl">${[['watch', 'Adicionados por último'], ['titulo', 'A–Z'], ['duracao', 'Duração (mais curtos)'], ['imdb', 'Nota IMDb (maiores)']].map(([v, n]) => `<option value="${v}" ${o === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <div class="seg">${[['grande', 'Grande'], ['medio', 'Médio'], ['pequeno', 'Pequeno']].map(([v, n]) => `<button data-act="tam" data-v="${v}" class="${S.tamanho === v ? 'on' : ''}">${n}</button>`).join('')}</div>
    <span class="count">${l.length} ${l.length === 1 ? 'título' : 'títulos'}${horas ? ` · cerca de ${horas} horas de filme` : ''}</span></div>
    ${l.length ? `<div class="grid ${S.tamanho}">${l.map(cardTitulo).join('')}</div>` : '<div class="empty">Sua watchlist está vazia. Na ficha de qualquer título, toque em "+ Watchlist".</div>'}`;
}

// boxes
function capaBox(b) {
  if (b.capa_url) return `<img loading="lazy" src="${esc(b.capa_url)}" alt="">`;
  const ps = [...new Set((S.copiasBox.get(b.id) || []).map(c => S.byId.get(c.titulo_id)?.poster_url).filter(Boolean))].slice(0, 4);
  return `<div class="mosaic">${[0, 1, 2, 3].map(i => `<div style="${ps[i] ? `background-image:url('${esc(ps[i])}')` : ''}"></div>`).join('')}</div>`;
}
function listaBoxes() {
  const q = norm(S.busca);
  let l = S.boxes.filter(b => !q || norm(b.nome).includes(q) || (S.copiasBox.get(b.id) || []).some(c => norm(nomeDe(S.byId.get(c.titulo_id) || {})).includes(q)));
  const soConf = S.filtros.boxConf;
  if (soConf) l = l.filter(b => b.a_confirmar);
  l.sort((a, b) => norm(a.nome).localeCompare(norm(b.nome), 'pt'));
  return `<div class="filters"><button class="chip ${soConf ? 'on' : ''}" data-act="boxconf">? A confirmar</button><button class="chip" data-act="novobox">+ Novo box</button><span class="count">${l.length} boxes</span></div>
    <div class="boxgrid">${l.map(b => { const n = new Set((S.copiasBox.get(b.id) || []).map(c => c.titulo_id)).size; return `<a class="boxcard" href="#/box/${b.id}"><div class="cover">${capaBox(b)}${b.a_confirmar ? '<span class="flag">?</span>' : ''}</div><div class="t">${esc(b.nome)}</div><div class="y">${n} ${n === 1 ? 'título' : 'títulos'}</div></a>`; }).join('')}</div>`;
}
function paginaBox(id) {
  const b = S.boxById.get(id);
  if (!b) return '<div class="empty">Box não encontrado.</div>';
  const ids = [...new Set((S.copiasBox.get(b.id) || []).map(c => c.titulo_id))];
  const ts = ids.map(i => S.byId.get(i)).filter(Boolean).sort((a, c) => (a.ano || 0) - (c.ano || 0));
  const fmts = [...new Set((S.copiasBox.get(b.id) || []).map(c => c.formato))];
  return `<div class="boxhero"><div class="cover">${capaBox(b)}</div><div style="flex:1;min-width:240px">
    <span class="pill">Box · ${fmts.join(' / ')}</span><h1>${esc(b.nome)}</h1>
    <div class="meta">${ts.length} ${ts.length === 1 ? 'título' : 'títulos'}${b.link ? ` · <a href="${esc(b.link)}" target="_blank" rel="noopener" style="color:var(--acc2)">Ver página do box ↗</a>` : ''}</div>
    ${b.notas ? `<p class="sinopse">${esc(b.notas)}</p>` : ''}
    <div class="actions"><button class="btn" data-act="editbox" data-id="${b.id}">Editar box</button>${b.a_confirmar ? `<button class="btn primary" data-act="confirmabox" data-id="${b.id}">Confirmar box</button>` : ''}</div></div></div>
    ${b.a_confirmar ? `<div class="warnbox" style="margin:0 0 16px">Box marcado como <b>a confirmar</b>: veja se esses títulos são mesmo deste box e se o nome está certo.</div>` : ''}
    <div class="grid">${ts.map(cardTitulo).join('')}</div>`;
}

// números
function numeros() {
  const cat = S.statsCat;
  const ts = S.titulos.filter(t => cat === 'todas' || t.categoria === cat);
  const ids = new Set(ts.map(t => t.id));
  const cs = S.copias.filter(c => ids.has(c.titulo_id));
  const conta = (lista, fn) => { const m = new Map(); for (const x of lista) for (const k of [].concat(fn(x) || [])) if (k != null && k !== '') m.set(k, (m.get(k) || 0) + 1); return [...m.entries()].sort((a, b) => b[1] - a[1]); };
  const bars = (dados, n, alvo) => { const top = dados.slice(0, n); const max = Math.max(1, ...top.map(d => d[1])); return `<div class="bars">${top.map(([k, v]) => `<div class="bar" data-stat="${alvo}" data-v="${esc(k)}"><span class="lbl">${esc(k)}</span><span class="trk"><span class="fill" style="display:block;width:${100 * v / max}%"></span></span><span class="n">${v}</span></div>`).join('')}</div>`; };
  const porFmt = conta(cs, c => c.formato);
  const decs = conta(ts, t => decada(t.ano)).sort((a, b) => a[0] - b[0]);
  const maxDec = Math.max(1, ...decs.map(d => d[1]));
  const paises = conta(ts, t => t.paises);
  const generos = conta(ts, t => t.generos);
  const dirs = conta(ts, t => (t.diretores || []).map(p => p.nome));
  const diretoras = conta(ts, t => (t.diretores || []).filter(p => p.genero === 1).map(p => p.nome));
  const comDiretora = ts.filter(t => (t.diretores || []).some(p => p.genero === 1)).length;
  const comDirInfo = ts.filter(t => (t.diretores || []).some(p => p.genero === 1 || p.genero === 2 || p.genero === 3)).length;
  const atores = conta(ts, t => (t.elenco || []).slice(0, 10).filter(p => p.genero === 2).map(p => p.nome));
  const atrizes = conta(ts, t => (t.elenco || []).slice(0, 10).filter(p => p.genero === 1).map(p => p.nome));
  const anosCompra = conta(cs, c => (c.adicionado_em || '').slice(0, 4)).sort((a, b) => a[0] - b[0]);
  const maxAno = Math.max(1, ...anosCompra.map(d => d[1]));
  const pasta = cs.filter(c => c.na_pasta).length;
  const emBox = cs.filter(c => c.box_id).length;
  const multi = ts.filter(t => (S.copiasPor.get(t.id) || []).length > 1).length;
  const upg = ts.filter(t => t.quero_upgrade).length;
  const semTmdb = ts.filter(t => (t.tmdb_id ?? -1) < 0).length;
  const seg = `<div class="seg">${[['todas', 'Tudo'], ['filme', 'Filmes'], ['serie', 'Séries'], ['musical', 'Musicais']].map(([v, l]) => `<button data-act="statscat" data-v="${v}" class="${cat === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  return `<div class="filters">${seg}</div>
  <div class="kpis">
    <div class="kpi"><b>${ts.length.toLocaleString('pt-BR')}</b><span>títulos</span></div>
    <div class="kpi"><b>${cs.length.toLocaleString('pt-BR')}</b><span>discos</span></div>
    ${porFmt.sort((a, b) => fmtOrdem[a[0]] - fmtOrdem[b[0]]).map(([f, n]) => `<div class="kpi"><b>${n.toLocaleString('pt-BR')}</b><span>${f}</span></div>`).join('')}
    <div class="kpi"><b>${pasta}</b><span>na pasta</span></div>
    <div class="kpi"><b>${emBox}</b><span>discos em boxes</span></div>
    <div class="kpi"><b>${multi}</b><span>títulos com mais de uma cópia</span></div>
    <div class="kpi"><b>${upg}</b><span>na lista de upgrade</span></div>
  </div>
  <div class="statsgrid">
    <div class="panel" style="grid-column:1/-1"><h3>Por década</h3><div class="vbars">${decs.map(([d, n]) => `<div class="vbar" data-stat="decada" data-v="${d}"><span class="n">${n}</span><div class="fill" style="height:${100 * n / maxDec}%"></div><span>${String(d).slice(2)}s</span></div>`).join('')}</div></div>
    <div class="panel"><h3>Países</h3>${bars(paises, 15, 'pais')}</div>
    <div class="panel"><h3>Diretores e diretoras</h3>${bars(dirs, 15, 'pessoa')}</div>
    <div class="panel"><h3>Diretoras <span class="pill">${comDiretora} títulos</span></h3>${diretoras.length ? bars(diretoras, 15, 'pessoa') : '<div class="note">Nenhuma ainda.</div>'}<div class="note">${comDirInfo ? `${Math.round(100 * comDiretora / comDirInfo)}% dos títulos com gênero da direção informado no TMDb têm uma mulher na direção.` : 'O gênero vem do cadastro das pessoas no TMDb, que às vezes está em branco.'}</div></div>
    <div class="panel"><h3>Gêneros</h3>${bars(generos, 15, 'genero')}</div>
    <div class="panel"><h3>Atores</h3>${bars(atores, 15, 'pessoa')}<div class="note">Conta os 10 primeiros nomes do elenco de cada título.</div></div>
    <div class="panel"><h3>Atrizes</h3>${bars(atrizes, 15, 'pessoa')}<div class="note">Conta os 10 primeiros nomes do elenco de cada título.</div></div>
    <div class="panel" style="grid-column:1/-1"><h3>Discos adicionados por ano</h3><div class="vbars">${anosCompra.map(([a, n]) => `<div class="vbar"><span class="n">${n}</span><div class="fill" style="height:${100 * n / maxAno}%"></div><span>${a}</span></div>`).join('')}</div><div class="note">Pela data de cadastro. Os discos cadastrados em lote no CLZ em setembro de 2020 aparecem todos naquele ano.</div></div>
  </div>
  ${semTmdb ? `<div class="note" style="margin-top:14px">${semTmdb} títulos sem dados do TMDb ficam de fora de diretores, elenco e, em parte, de países e gêneros.</div>` : ''}`;
}

// ---------- modais ----------
function modal(html, onMount) {
  fechaModal();
  const m = document.createElement('div'); m.className = 'modal'; m.id = 'modal';
  m.innerHTML = `<div class="sheet">${html}</div>`;
  m.addEventListener('click', e => { if (e.target === m) fechaModal(); });
  document.body.appendChild(m);
  onMount && onMount(m);
}
function fechaModal() { document.getElementById('modal')?.remove(); }

function formCopia(t, c) {
  const novo = !c; c = c || { formato: 'Blu-ray', na_pasta: false };
  const box = c.box_id ? S.boxById.get(c.box_id)?.nome : '';
  modal(`<h2>${novo ? 'Nova cópia' : 'Editar cópia'}</h2><form id="fc">
    <div class="row2"><div class="field"><label>Formato</label><select name="formato">${['DVD', 'Blu-ray', '4K'].map(f => `<option ${c.formato === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
    <div class="field"><label>Data de compra</label><input type="date" name="data_compra" value="${esc(c.data_compra || '')}"></div></div>
    <div class="field"><label>Versão</label><input name="versao" value="${esc(c.versao || '')}" placeholder="Ex.: Coppola Restoration, Steelbook, Temporada 2"></div>
    <div class="field"><label>Box ${c.box_id ? `<a href="#/box/${c.box_id}" id="irbox" style="float:right;color:var(--acc2);text-transform:none;letter-spacing:0">editar este box ›</a>` : ''}</label><input name="box" list="listaboxes" value="${esc(box)}" placeholder="Deixe vazio se for avulso"><datalist id="listaboxes">${S.boxes.map(b => `<option value="${esc(b.nome)}">`).join('')}</datalist></div>
    <label class="check"><input type="checkbox" name="na_pasta" ${c.na_pasta ? 'checked' : ''}> Está na pasta (fora da caixa)</label>
    <div class="row2"><div class="field"><label>Selo</label><input name="selo" value="${esc(c.selo || '')}" placeholder="Versátil, Criterion..."></div>
    <div class="field"><label>Distribuidora</label><input name="distribuidora" value="${esc(c.distribuidora || '')}"></div></div>
    <div class="row2"><div class="field"><label>Região</label><input name="regiao" value="${esc(c.regiao || '')}"></div>
    <div class="field"><label>Código de barras</label><input name="codigo_barras" value="${esc(c.codigo_barras || '')}" inputmode="numeric"></div></div>
    <div class="field"><label>Notas</label><textarea name="notas" rows="2">${esc(c.notas || '')}</textarea></div>
    <div class="sheetactions">${novo ? '' : '<button type="button" class="btn danger" id="delc">Apagar cópia</button>'}<div class="r"><button type="button" class="btn" id="cancel">Cancelar</button><button class="btn primary">Salvar</button></div></div></form>`, m => {
    m.querySelector('#cancel').onclick = fechaModal;
    m.querySelector('#irbox')?.addEventListener('click', () => { fechaModal(); setTimeout(() => formBox(S.boxById.get(c.box_id)), 80); });
    m.querySelector('#delc')?.addEventListener('click', async () => {
      const resto = (S.copiasPor.get(t.id) || []).length - 1;
      if (!confirm(resto ? 'Apagar esta cópia?' : 'Esta é a única cópia. Apagar a cópia vai apagar também o título da coleção. Continuar?')) return;
      if (resto) await apaga('copias', c.id); else { await apaga('titulos', t.id); fechaModal(); location.hash = '#/filmes'; return; }
      fechaModal(); render(); toast('Cópia apagada');
    });
    m.querySelector('#fc').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      const nomeBox = String(f.get('box') || '').trim();
      let box_id = null;
      if (nomeBox) {
        let b = S.boxes.find(x => norm(x.nome) === norm(nomeBox));
        if (!b) { b = { id: uid(), nome: nomeBox, a_confirmar: false }; await insere('boxes', [b]); }
        box_id = b.id;
      }
      const dados = {
        formato: f.get('formato'), versao: f.get('versao').trim() || null, box_id, na_pasta: !!f.get('na_pasta'),
        selo: f.get('selo').trim() || null, distribuidora: f.get('distribuidora').trim() || null, regiao: f.get('regiao').trim() || null,
        codigo_barras: f.get('codigo_barras').trim() || null, data_compra: f.get('data_compra') || null, notas: f.get('notas').trim() || null,
      };
      if (novo) await insere('copias', [{ id: uid(), titulo_id: t.id, adicionado_em: new Date().toISOString(), ...dados }]);
      else await salva('copias', c.id, dados);
      fechaModal(); render(); toast('Salvo');
    };
  });
}

function formTitulo(t) {
  modal(`<h2>Editar título</h2><form id="ft">
    <div class="field"><label>Título (como estava no CLZ)</label><input name="titulo" value="${esc(t.titulo)}" required></div>
    <div class="field"><label>Título em português</label><input name="titulo_br" value="${esc(t.titulo_br || '')}"></div>
    <div class="field"><label>Título original</label><input name="titulo_original" value="${esc(t.titulo_original || '')}"></div>
    <div class="row2"><div class="field"><label>Aba</label><select name="categoria">${Object.entries(CAT_LABEL).map(([v, l]) => `<option value="${v}" ${t.categoria === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>Ano</label><input name="ano" type="number" value="${esc(t.ano || '')}"></div></div>
    <div class="field"><label>Notas</label><textarea name="notas" rows="3">${esc(t.notas || '')}</textarea></div>
    <label class="check"><input type="checkbox" name="a_confirmar" ${t.a_confirmar ? 'checked' : ''}> Marcar como a confirmar</label>
    <div class="field"><label>Cópias: versão, box e onde está</label>${(S.copiasPor.get(t.id) || []).map(c => { const b = c.box_id ? S.boxById.get(c.box_id) : null; return `<div class="copyrow"><span class="fmt ${fmtClasse(c.formato)}">${esc(c.formato)}</span><span class="cr">${esc(c.versao || 'Edição simples')}<small>${b ? 'Box ' + esc(b.nome) : 'Avulso'} · ${c.na_pasta ? 'pasta' : 'caixa'}</small></span><button type="button" class="btn" data-editc="${c.id}">Editar</button></div>`; }).join('')}
    <button type="button" class="btn" id="addc" style="width:100%">+ Adicionar cópia</button></div>
    <button type="button" class="btn" id="troca" style="width:100%;margin-top:4px">Trocar correspondência no TMDb</button>
    <div class="sheetactions"><button type="button" class="btn danger" id="delt">Apagar título</button><div class="r"><button type="button" class="btn" id="cancel">Cancelar</button><button class="btn primary">Salvar</button></div></div></form>`, m => {
    m.querySelector('#cancel').onclick = fechaModal;
    m.querySelector('#troca').onclick = () => buscaTmdb('trocar', t);
    m.querySelector('#addc').onclick = () => formCopia(t);
    m.querySelectorAll('[data-editc]').forEach(b => b.onclick = () => formCopia(t, S.copias.find(c => c.id === b.dataset.editc)));
    m.querySelector('#delt').onclick = async () => {
      if (!confirm(`Apagar "${nomeDe(t)}" e todas as suas cópias? Não dá para desfazer.`)) return;
      await apaga('titulos', t.id); fechaModal(); location.hash = '#/filmes'; toast('Título apagado');
    };
    m.querySelector('#ft').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      await salva('titulos', t.id, {
        titulo: f.get('titulo').trim(), titulo_br: f.get('titulo_br').trim() || null, titulo_original: f.get('titulo_original').trim() || null,
        categoria: f.get('categoria'), ano: parseInt(f.get('ano')) || null, notas: f.get('notas').trim() || null, a_confirmar: !!f.get('a_confirmar'),
      });
      fechaModal(); render(); toast('Salvo');
    };
  });
}

function formBox(b) {
  const novo = !b; b = b || { nome: '' };
  modal(`<h2>${novo ? 'Novo box' : 'Editar box'}</h2><form id="fb">
    <div class="field"><label>Nome</label><input name="nome" value="${esc(b.nome)}" required></div>
    <div class="field"><label>Link da imagem da capa</label><input name="capa_url" value="${esc(b.capa_url || '')}" placeholder="https://..."></div>
    <div class="field"><label>Página do box (blu-ray.com, loja...)</label><input name="link" value="${esc(b.link || '')}" placeholder="https://..."></div>
    <div class="field"><label>Notas</label><textarea name="notas" rows="2">${esc(b.notas || '')}</textarea></div>
    ${novo ? '' : `<label class="check"><input type="checkbox" name="a_confirmar" ${b.a_confirmar ? 'checked' : ''}> A confirmar</label>`}
    <div class="sheetactions">${novo ? '' : '<button type="button" class="btn danger" id="delb">Apagar box</button>'}<div class="r"><button type="button" class="btn" id="cancel">Cancelar</button><button class="btn primary">Salvar</button></div></div></form>`, m => {
    m.querySelector('#cancel').onclick = fechaModal;
    m.querySelector('#delb')?.addEventListener('click', async () => {
      if (!confirm('Apagar o box? Os discos continuam na coleção, só deixam de estar ligados a ele.')) return;
      await apaga('boxes', b.id); fechaModal(); location.hash = '#/boxes'; toast('Box apagado');
    });
    m.querySelector('#fb').onsubmit = async e => {
      e.preventDefault();
      const f = new FormData(e.target);
      const dados = { nome: f.get('nome').trim(), capa_url: f.get('capa_url').trim() || null, link: f.get('link').trim() || null, notas: f.get('notas').trim() || null };
      if (!novo) dados.a_confirmar = !!f.get('a_confirmar');
      if (novo) { const id = uid(); await insere('boxes', [{ id, a_confirmar: false, ...dados }]); fechaModal(); location.hash = '#/box/' + id; }
      else { await salva('boxes', b.id, dados); fechaModal(); render(); }
      toast('Salvo');
    };
  });
}

function buscaTmdb(modo, t) {
  const inicial = t ? (t.titulo_original || t.titulo) : '';
  modal(`<h2>${modo === 'trocar' ? 'Trocar correspondência' : 'Adicionar título'}</h2>
    <form id="fs"><div class="row2" style="grid-template-columns:1fr 90px"><div class="field"><label>Busca no TMDb</label><input name="q" value="${esc(inicial)}" required></div>
    <div class="field"><label>Ano</label><input name="ano" type="number" value="${esc(t?.ano || '')}"></div></div>
    <div class="seg" id="tipo"><button type="button" data-v="movie" class="${t?.categoria === 'serie' ? '' : 'on'}">Filme</button><button type="button" data-v="tv" class="${t?.categoria === 'serie' ? 'on' : ''}">Série</button></div>
    <button class="btn primary" style="margin-left:8px">Buscar</button></form>
    <div class="results" id="res"></div>
    <div class="sheetactions"><button type="button" class="btn" id="cancel">Fechar</button>${modo === 'novo' ? '<button type="button" class="btn" id="manual">Cadastrar sem TMDb</button>' : ''}</div>`, m => {
    let tipo = t?.categoria === 'serie' ? 'tv' : 'movie';
    m.querySelector('#cancel').onclick = fechaModal;
    m.querySelectorAll('#tipo button').forEach(b => b.onclick = () => { tipo = b.dataset.v; m.querySelectorAll('#tipo button').forEach(x => x.classList.toggle('on', x === b)); });
    m.querySelector('#manual')?.addEventListener('click', () => {
      const q = m.querySelector('[name=q]').value.trim(); if (!q) return;
      novoTitulo({ titulo: q, ano: parseInt(m.querySelector('[name=ano]').value) || null, categoria: 'filme', tmdb_id: -1, a_confirmar: false });
    });
    const busca = async e => {
      e?.preventDefault();
      const f = new FormData(m.querySelector('#fs'));
      const res = m.querySelector('#res'); res.innerHTML = '<div class="note">Buscando...</div>';
      try {
        const r = await tmdb(`/search/${tipo}`, { query: f.get('q'), language: 'pt-BR', year: tipo === 'movie' ? f.get('ano') : undefined, first_air_date_year: tipo === 'tv' ? f.get('ano') : undefined });
        const l = (r?.results || []).slice(0, 12);
        res.innerHTML = l.length ? l.map(x => {
          const ano = (x.release_date || x.first_air_date || '').slice(0, 4);
          const ja = S.titulos.find(y => y.tmdb_id === x.id && y.tmdb_tipo === tipo);
          return `<button class="result" data-id="${x.id}">${x.poster_path ? `<img src="${IMG}w92${x.poster_path}" alt="">` : '<span class="noimg"></span>'}<span><b>${esc(x.title || x.name)}</b> ${ano ? `(${ano})` : ''}<small>${esc(x.original_title || x.original_name || '')}${ja ? ' · já está na coleção' : ''}</small></span></button>`;
        }).join('') : '<div class="note">Nada encontrado. Tente o título original ou tire o ano.</div>';
        res.querySelectorAll('.result').forEach(b => b.onclick = async () => {
          b.disabled = true;
          const p = await detalhesTmdb(+b.dataset.id, tipo);
          if (modo === 'trocar') {
            const patch = aplicaPatchTmdb(t, p, false); patch.a_confirmar = false;
            await salva('titulos', t.id, patch); fechaModal(); render(); toast('Correspondência trocada');
          } else {
            const ja = S.titulos.find(y => y.tmdb_id === p.tmdb_id && y.tmdb_tipo === tipo);
            if (ja) { fechaModal(); location.hash = '#/t/' + ja.id; formCopia(ja); toast('Já está na coleção: adicione uma cópia'); return; }
            const base = { titulo: p.titulo_original || p.titulo_br, ano: p.ano_tmdb || null, categoria: tipo === 'tv' ? 'serie' : 'filme', a_confirmar: false };
            novoTitulo({ ...base, ...aplicaPatchTmdb(base, p, false) });
          }
        });
      } catch (err) { res.innerHTML = `<div class="note">Erro ao buscar no TMDb: ${esc(err.message)}</div>`; }
    };
    m.querySelector('#fs').onsubmit = busca;
    if (inicial) busca();
    else m.querySelector('[name=q]').focus();
  });
}
async function novoTitulo(dados) {
  const t = { id: uid(), paises: [], generos: [], diretores: [], elenco: [], quero_upgrade: false, ...dados };
  const r = rota();
  if (CATS[r.p] && !dados.tmdb_tipo) t.categoria = CATS[r.p];
  if (dados.tmdb_tipo === 'movie' && r.p === 'musicais') t.categoria = 'musical';
  await insere('titulos', [t]);
  fechaModal();
  location.hash = '#/t/' + t.id;
  setTimeout(() => formCopia(t), 50);
}

function menu() {
  if (document.getElementById('menu')) return document.getElementById('menu').remove();
  const d = document.createElement('div'); d.className = 'menu'; d.id = 'menu';
  d.innerHTML = `<button data-act="nomes">${S.nomePt ? 'Mostrar títulos originais' : 'Mostrar títulos em português'}</button>
    <button data-act="omdb">Notas do IMDb${S.omdbKey ? ' (configurado)' : ': configurar'}</button>
    <button data-act="backup">Baixar backup da coleção</button><button data-act="sair">Sair</button>`;
  document.body.appendChild(d);
  setTimeout(() => document.addEventListener('click', function f(e) { if (!d.contains(e.target)) { d.remove(); document.removeEventListener('click', f); } }), 0);
}
function backup() {
  const blob = new Blob([JSON.stringify({ gerado_em: new Date().toISOString(), titulos: S.titulos, copias: S.copias, boxes: S.boxes }, null, 1)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `midia-fisica-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  localStorage.setItem('mf_backup', Date.now());
}

// ---------- cliques ----------
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-act],[data-f],[data-ft],[data-pessoa],[data-fpais],[data-fgenero],[data-stat]');
  if (!el) return;
  const f = S.filtros, { p, id } = rota();
  const t = p === 't' ? S.byId.get(id) : null;
  if (el.dataset.f) { f[el.dataset.f] = el.dataset.v; S.limite = 120; return render(); }
  if (el.dataset.ft) { f[el.dataset.ft] = !f[el.dataset.ft]; S.limite = 120; return render(); }
  if (el.dataset.pessoa) { limpaFiltros(); f.pessoa = el.dataset.pessoa; return; }
  if (el.dataset.fpais) { limpaFiltros(); f.pais = el.dataset.fpais; return; }
  if (el.dataset.fgenero) { limpaFiltros(); f.genero = el.dataset.fgenero; return; }
  if (el.dataset.stat) {
    limpaFiltros();
    const k = el.dataset.stat; f[k] = el.dataset.v;
    const aba = S.statsCat === 'serie' ? 'series' : S.statsCat === 'musical' ? 'musicais' : 'filmes';
    location.hash = '#/' + aba; return;
  }
  const a = el.dataset.act;
  if (a === 'filtros') { S.filtrosAbertos = !S.filtrosAbertos; return render(); }
  if (a === 'mais') { S.limite += 240; return render(); }
  if (a === 'tam') { S.tamanho = el.dataset.v; localStorage.setItem('mf_tam', S.tamanho); S.limite = S.tamanho === 'pequeno' ? 360 : S.tamanho === 'medio' ? 200 : 120; return render(); }
  if (a === 'omdb') { document.getElementById('menu')?.remove(); return formOmdb(); }
  if (a === 'limpapessoa') { f.pessoa = ''; return render(); }
  if (a === 'menu') return menu();
  if (a === 'nomes') { S.nomePt = !S.nomePt; localStorage.setItem('mf_nome', S.nomePt ? 'pt' : 'original'); document.getElementById('menu')?.remove(); return render(); }
  if (a === 'backup') { document.getElementById('menu')?.remove(); return backup(); }
  if (a === 'sair') { await sb.auth.signOut(); location.reload(); return; }
  if (a === 'adicionar') return buscaTmdb('novo');
  if (a === 'enr') return rodaEnriquecimento();
  if (a === 'pausaenr') { S.enriquecendo = false; return; }
  if (a === 'statscat') { S.statsCat = el.dataset.v; return render(); }
  if (a === 'boxconf') { f.boxConf = !f.boxConf; return render(); }
  if (a === 'novobox') return formBox();
  if (a === 'editbox') return formBox(S.boxById.get(el.dataset.id));
  if (a === 'confirmabox') { await salva('boxes', el.dataset.id, { a_confirmar: false }); render(); return toast('Box confirmado'); }
  if (!t) return;
  if (a === 'nota') { const v = +el.dataset.v; await salva('titulos', t.id, { nota_pessoal: t.nota_pessoal === v ? null : v }); return render(); }
  if (a === 'upgrade') { await salva('titulos', t.id, { quero_upgrade: !t.quero_upgrade }); render(); return toast(t.quero_upgrade ? 'Adicionado à lista de upgrade' : 'Removido da lista de upgrade'); }
  if (a === 'novacopia') return formCopia(t);
  if (a === 'watch') { await salva('titulos', t.id, { watchlist_em: t.watchlist_em ? null : new Date().toISOString() }); render(); return toast(t.watchlist_em ? 'Adicionado à watchlist' : 'Removido da watchlist'); }
  if (a === 'editcopia') return formCopia(t, S.copias.find(c => c.id === el.dataset.id));
  if (a === 'edittitulo') return formTitulo(t);
  if (a === 'trocatmdb') return buscaTmdb('trocar', t);
  if (a === 'confirma') { await salva('titulos', t.id, { a_confirmar: false }); render(); return toast('Confirmado'); }
});
function limpaFiltros() {
  Object.assign(S.filtros, { formato: 'todos', decada: '', pais: '', genero: '', onde: 'todas', upgrade: false, confirmar: false, multi: false, pessoa: '' });
  S.busca = ''; S.limite = 120;
  setTimeout(render, 0);
}
document.addEventListener('change', e => {
  const el = e.target.closest('[data-fs]');
  if (!el) return;
  S.filtros[el.dataset.fs] = el.value; S.limite = 120; render();
});

// ---------- início ----------
async function inicia() {
  $app.innerHTML = '<div class="center"><div class="logo">Mídia <span>Física</span></div></div>';
  try {
    await carregaTudo();
  } catch (e) {
    $app.innerHTML = `<div class="center"><div class="loginbox"><div class="logo">Mídia <span>Física</span></div><p class="err">Não consegui ler o banco: ${esc(e.message)}</p><button class="btn" onclick="location.reload()">Tentar de novo</button></div></div>`;
    return;
  }
  if (!S.titulos.length) return telaImportar();
  render();
  if (S.titulos.some(t => t.tmdb_id == null)) rodaEnriquecimento().then(rodaImdb);
  else rodaImdb();
}
(async () => {
  const { data } = await sb.auth.getSession();
  if (data?.session) { S.user = data.session.user; inicia(); }
  else telaLogin();
})();
