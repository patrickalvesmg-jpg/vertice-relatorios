// Coleta o Instagram dos clientes e grava no Supabase pela RPC relatorio.salvar_instagram.
// Roda na GitHub Action (passo "Coletar Instagram"), depois de puxar os dados da Meta.
//
// Uso:  node scripts/meta/salvar-instagram.js [--inicio]
//   --inicio  1a vez: pega 30 dias (limite de follower_count) e reconstroi os seguidores dos dias passados.
//             Sem a flag pega 3 dias (anteontem, ontem e hoje); os dias passados vao com seguidores null e o
//             banco mantem o que a rodada do proprio dia gravou.
//
// Ambiente: META_ACCESS_TOKEN (meta-client), RELATORIO_COLETA_CHAVE (Secret; so o hash dela fica no banco).
// A chave publica do Supabase e a URL vem do dashboard.html (constante REGISTRO_API), a mesma que a pagina usa.
//
// Nao derruba a Action: sem RELATORIO_COLETA_CHAVE avisa e sai com 0; a falha de um cliente nao para os outros
// (o codigo de saida so fica 1 para o passo aparecer com aviso). Nunca imprime a chave nem o token.
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');

function lerApiDoDashboard() {
  const html = fs.readFileSync(path.join(RAIZ, 'scripts', 'dashboard.html'), 'utf8');
  const bloco = (html.match(/const REGISTRO_API=\{[\s\S]*?\};/) || [''])[0];
  const url = (bloco.match(/url:\s*'([^']+)'/) || [])[1];
  const chave = (bloco.match(/chave:\s*'([^']+)'/) || [])[1];
  if (!url || !chave) throw new Error('REGISTRO_API nao encontrado em scripts/dashboard.html');
  return { url, chave };
}

function lerClientes() {
  const indice = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'dados', 'clientes.json'), 'utf8'));
  return indice.clientes || [];
}

const CAMPOS = ['seguidores', 'seguindo', 'posts', 'visitas_perfil', 'alcance', 'contas_engajadas', 'novos_seguidores'];

// true se nenhuma linha tem nenhum numero: nao vale chamar a RPC
function todoNull(linhas) {
  return linhas.every((l) => CAMPOS.every((k) => l[k] === null || l[k] === undefined));
}

// "; sem retorno: reach(2), follower_count" (so nomes e quantidades; chamada inteira = so o nome)
function descreverFaltas(sem) {
  const itens = Object.entries(sem).filter(([, n]) => n > 0)
    .map(([nome, n]) => (nome === 'follower_count' || nome === 'perfil' ? nome : `${nome}(${n})`));
  return itens.length ? `; sem retorno: ${itens.join(', ')}` : '';
}

async function chamarRpc(fetchFn, api, chaveColeta, slug, linhas) {
  const r = await fetchFn(`${api.url}salvar_instagram`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: api.chave,
      Authorization: `Bearer ${api.chave}`,
      'Content-Profile': 'relatorio',
      'Accept-Profile': 'relatorio',
    },
    body: JSON.stringify({ p_coleta: chaveColeta, p_slug: slug, p_linhas: linhas }),
  });
  const txt = await r.text();
  let j = null;
  try { j = txt ? JSON.parse(txt) : null; } catch (e) { /* corpo nao e JSON */ }
  if (!r.ok) throw new Error((j && (j.message || j.hint)) || `erro ${r.status}`);
  return j;
}

// Tudo injetavel para o teste; sem opcoes usa o ambiente real.
async function rodar(opc = {}) {
  const log = opc.log || console.log;
  const env = opc.env || process.env;
  const argv = opc.argv || process.argv.slice(2);
  const clientes = opc.clientes || lerClientes();

  const chave = (env.RELATORIO_COLETA_CHAVE || '').trim();
  if (!chave) {
    log('aviso: RELATORIO_COLETA_CHAVE nao esta definida; coleta do Instagram pulada.');
    return { codigo: 0 };
  }

  const { hojeSaoPaulo, lerInstagram: lerReal } = require('./coleta-instagram');
  const ler = opc.lerInstagram || lerReal;
  const api = opc.api || lerApiDoDashboard();
  const fetchFn = opc.fetchFn || fetch;
  const getMeta = opc.getMeta || require('./meta-client').get; // so carrega (e exige o token) se for coletar
  const agora = opc.agora || new Date();
  const hoje = hojeSaoPaulo(agora);
  const inicio = argv.includes('--inicio');
  const dias = inicio ? 30 : 3;

  const alvo = clientes.filter((c) => c.ativo !== false && c.instagram_id);
  if (!alvo.length) { log('nenhum cliente ativo com instagram_id.'); return { codigo: 0 }; }

  let falhas = 0;
  for (const c of alvo) {
    try {
      const linhas = await ler(getMeta, String(c.instagram_id), { hoje, dias, agora: agora.getTime(), reconstruir: inicio });
      const sem = linhas.semRetorno || {};
      if (todoNull(linhas)) {
        falhas++;
        log(`::warning::${c.slug}: a Meta nao devolveu nenhuma metrica do Instagram; nada foi gravado.`);
        continue;
      }
      const gravadas = await chamarRpc(fetchFn, api, chave, c.slug, linhas);
      log(`${c.slug}: ${gravadas} dia(s) gravado(s)${descreverFaltas(sem)}`);
    } catch (e) {
      falhas++;
      log(`${c.slug}: falhou (${String(e.message || e).replace(chave, '***')})`);
    }
  }
  return { codigo: falhas ? 1 : 0 };
}

module.exports = { rodar, lerApiDoDashboard };

if (require.main === module) {
  rodar().then((r) => { process.exitCode = r.codigo; }).catch((e) => { console.log(`erro: ${e.message}`); process.exitCode = 1; });
}
