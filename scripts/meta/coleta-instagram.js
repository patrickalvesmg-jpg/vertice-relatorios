// Leitura diaria do Instagram de um cliente (seguidores, visitas ao perfil, alcance...).
// So LE da Graph API; quem grava no banco e o salvar-instagram.js.
//
// lerInstagram(get, igId, { hoje, dias, agora }) -> Linha[]
//   Linha = { data, seguidores, seguindo, posts, visitas_perfil, alcance, contas_engajadas, novos_seguidores }
//   get   = (caminho, params) => Promise<json>; na Action e o meta-client, no teste um falso.
//   hoje  = 'AAAA-MM-DD' no relogio de Sao Paulo (a Action roda em UTC: nao usar a data de UTC).
//   dias  = quantos dias, contando hoje (3 na rotina; 30 = carga inicial).
//   reconstruir = true so na carga inicial (--inicio): preenche os seguidores dos dias passados
//                 (seguidores de hoje menos os novos dos dias seguintes). Na rotina os dias passados vao com
//                 seguidores null e o banco (coalesce na RPC) mantem o valor gravado no proprio dia.
//   O array devolvido traz `semRetorno` (nao enumeravel): { metrica: quantos dias vieram null }, so nomes e
//   contagens, nunca valores. follower_count e perfil contam 1 quando a chamada inteira falha.
//   agora = ms (so para a janela de hoje nao terminar no futuro; padrao Date.now()).
//
// Como a Graph entrega cada coisa:
//  - followers_count / follows_count / media_count: so o valor de HOJE, no proprio no do perfil.
//  - profile_views, reach, accounts_engaged: metric_type=total_value e period=day; uma chamada por
//    metrica e por dia. A Graph arredonda since/until para dias UTC (conferido: a janela 03:00Z-03:00Z
//    de um dia da o mesmo numero que 00:00Z-00:00Z), entao a janela pedida e o dia UTC inteiro,
//    rotulado com a data do dia (o rotulo e a data de SP em que aquele dia UTC comeca).
//    Uma metrica recusada (ou sem valor) deixa so aquele campo null; as outras seguem.
//  - follower_count (period=day): lista de { value, end_time }. O end_time marca o FIM do periodo
//    (dia seguinte as 08:00 UTC, 07:00 no horario de verao do Pacifico), entao o valor e do dia
//    anterior ao end_time. O dia de hoje ainda nao existe na resposta (novos de hoje = null).
//  - seguidores dos dias passados (so com reconstruir): seguidores do dia seguinte menos os novos do dia seguinte
//    (novos de hoje, que a Graph ainda nao tem, contam como 0). Se faltar o novos de um dia que
//    nao e hoje, a corrente quebra e os dias anteriores ficam null.
const METRICAS_DIA = [
  ['profile_views', 'visitas_perfil'],
  ['reach', 'alcance'],
  ['accounts_engaged', 'contas_engajadas'],
];

const DIA_MS = 86400e3;

function addDias(iso, n) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d) + n * DIA_MS).toISOString().slice(0, 10);
}

// Data de hoje em America/Sao_Paulo (nao a de UTC: entre 21h e 24h em SP, UTC ja virou o dia)
function hojeSaoPaulo(data = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(data);
}

// Dia (AAAA-MM-DD) a que um end_time da Graph se refere: o periodo termina no end_time, entao e o dia anterior.
// Tirar 9h cobre os dois horarios (07:00 e 08:00 UTC) sem cair no dia errado.
function diaDeEndTime(endTime) {
  const ms = Date.parse(endTime);
  if (Number.isNaN(ms)) return null;
  return new Date(ms - 9 * 3600e3).toISOString().slice(0, 10);
}

// Janela (segundos unix) do dia UTC com esse rotulo; o fim nunca passa de "agora".
function janelaDia(dia, agora) {
  const [a, m, d] = dia.split('-').map(Number);
  const since = Date.UTC(a, m - 1, d) / 1000;
  const fim = since + 86400;
  return { since, until: Math.min(fim, Math.floor(agora / 1000)) };
}

const numero = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));

async function lerPerfil(get, igId) {
  try {
    const p = await get(igId, { fields: 'followers_count,follows_count,media_count' });
    return { seguidores: numero(p.followers_count), seguindo: numero(p.follows_count), posts: numero(p.media_count) };
  } catch (e) {
    return { seguidores: null, seguindo: null, posts: null, falhou: true };
  }
}

async function lerNovosSeguidores(get, igId, primeiro, agora) {
  const out = {};
  try {
    const { since } = janelaDia(primeiro, agora);
    // follower_count aceita no maximo 30 dias por chamada: o until nunca passa de since + 30 dias
    // (as 21h-24h de SP, agora ja e o dia seguinte em UTC e estouraria o limite)
    const until = Math.min(Math.floor(agora / 1000), since + 30 * 86400);
    const r = await get(`${igId}/insights`, { metric: 'follower_count', period: 'day', since, until });
    const serie = ((r.data || [])[0] || {}).values || [];
    for (const v of serie) {
      const dia = diaDeEndTime(v.end_time);
      if (dia && numero(v.value) !== null) out[dia] = numero(v.value);
    }
    if (!Object.keys(out).length) return null;
  } catch (e) { return null; /* sem follower_count: novos e seguidores dos dias passados ficam null */ }
  return out;
}

async function lerTotal(get, igId, metrica, dia, agora) {
  try {
    const { since, until } = janelaDia(dia, agora);
    if (until <= since) return null;
    const r = await get(`${igId}/insights`, { metric: metrica, metric_type: 'total_value', period: 'day', since, until });
    const tv = ((r.data || [])[0] || {}).total_value || {};
    return numero(tv.value);
  } catch (e) {
    return null;
  }
}

async function lerInstagram(get, igId, { hoje, dias, agora = Date.now(), reconstruir = false }) {
  const datas = [];
  for (let i = dias - 1; i >= 0; i--) datas.push(addDias(hoje, -i));

  const perfil = await lerPerfil(get, igId);
  const novos = await lerNovosSeguidores(get, igId, datas[0], agora);

  const semRetorno = {};
  const conta = (nome, n = 1) => { semRetorno[nome] = (semRetorno[nome] || 0) + n; };
  if (perfil.falhou) conta('perfil');
  if (!novos) conta('follower_count');

  const linhas = datas.map((data) => ({
    data,
    seguidores: data === hoje ? perfil.seguidores : null,
    seguindo: data === hoje ? perfil.seguindo : null,
    posts: data === hoje ? perfil.posts : null,
    visitas_perfil: null,
    alcance: null,
    contas_engajadas: null,
    novos_seguidores: novos && data in novos ? novos[data] : null,
  }));

  for (const linha of linhas) {
    for (const [metrica, campo] of METRICAS_DIA) {
      linha[campo] = await lerTotal(get, igId, metrica, linha.data, agora);
      if (linha[campo] === null) conta(metrica);
    }
  }

  // seguidores dos dias passados: so na carga inicial, de hoje para tras
  if (reconstruir) {
    let atual = perfil.seguidores;
    for (let i = linhas.length - 1; i >= 0; i--) {
      linhas[i].seguidores = atual;
      if (atual === null) continue;
      const n = linhas[i].novos_seguidores;
      if (n !== null) atual -= n;
      else if (linhas[i].data === hoje && novos) { /* ainda sem follower_count de hoje: conta como 0 */ }
      else atual = null;
    }
  }
  Object.defineProperty(linhas, 'semRetorno', { value: semRetorno, enumerable: false });
  return linhas;
}

module.exports = { lerInstagram, diaDeEndTime, hojeSaoPaulo, janelaDia, addDias };
