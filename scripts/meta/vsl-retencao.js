// Retenção da VSL da VitalClean (vitalclean.com.br/assista), lida da contagem de eventos do Pixel.
// Pedido do Patrick em 25/11/2026: ver onde o pessoal sai do vídeo, publicado e se atualizando sozinho.
//
// A página manda um evento no começo de cada bloco do roteiro (VSL01Pia ... VSL16Fim), uma vez por visita, só quando
// a pessoa chega assistindo (assista.js). Aqui eu somo os eventos desde INICIO_PADRAO.
// O Pixel recebe cada evento DUAS vezes, pelo navegador e pelo servidor (25/11: 115 x 118, todas as contagens pares):
// quando chega a cópia do servidor, divido por 2.
//
// Na automação (GitHub Actions): node scripts/meta/vsl-retencao.js  ->  <DESTINO_DADOS>/vital-clean-vsl.json
// O publicar.js cifra esse arquivo com a senha da Vital Clean e publica /vital-clean/vsl/.
// O relatório local (meta-api/src/vital-vsl-retencao.js --html) usa este mesmo arquivo com o cliente da Meta dele.
const fs = require('fs');
const path = require('path');

const PIXEL = '680556785020968';
// campanhas da VSL: a do agendamento (24/11, pausada em 25/11 à tarde) e a que otimiza 25% assistido (25/11 à tarde).
// O gasto, os cliques e as visitas do quadro do anúncio somam as duas.
// 15/12/2026: + as 3 campanhas de VSL por cidade (João Pessoa, Natal, Fortaleza), criadas pausadas.
const CAMPANHAS = ['120252355793250544', '120252375692700544', '120252633574970544', '120252633672840544', '120252633762130544'];
// 10/12/2026: VSL curta (video-v5, 5:05) no lugar da longa (video-v4, 9:10). Blocos com nomes novos (VSLC..).
// A tabela da longa (VSL01Pia ... VSL16Fim, convite aos 399 s, desde 24/11 19h) está no histórico do git.
const DURACAO = 305;                   // segundos do vídeo no ar (video-v5 = VSL curta v1)
const CONVITE = 245;                   // CTA_SEGUNDOS do assista.js: o botão do WhatsApp aparece
// 16/12/2026 10h, hora de Brasília (pedido do Patrick, "zera o relatório"): conta do zero a partir daqui, com as 3 campanhas
// de VSL por cidade otimizando o clique no WhatsApp e a mensagem própria do botão direto. Antes: '2026-12-10 16:00'.
const INICIO_PADRAO = '2026-12-16 10:00';
// Segundo em que cada bloco começa no vídeo no ar (os BLOCOS do assista.js?v=12) e o que acontece nele.
// Vídeo novo = copiar os segundos do assista.js pra cá e acertar DURACAO e CONVITE.
const BLOCOS = [
  ['VSLC01Pia', 1, 'a pia às 23h10 e o que vem'], ['VSLC02QuemFala', 15, 'nós somos a VitalClean'],
  ['VSLC03Crosta', 24, 'por que a crosta não sai na pia'], ['VSLC04Tanque', 51, 'o RestoClean'],
  ['VSLC05UmaNoite', 68, 'uma noite no tanque'], ['VSLC06NaCozinha', 94, 'restaurante, padaria, hotel e os 6 tamanhos'],
  ['VSLC07Custo', 116, 'onde o custo cai e o filtro dos R$ 800'], ['VSLC08Augustin', 145, 'Augustín (L\'Ô)'],
  ['VSLC09Karla', 177, 'Karla Dummont'], ['VSLC10ProntoPizza', 194, 'Pronto Pizza'],
  ['VSLC11PizzaHut', 215, 'Pizza Hut do Eusébio'], ['VSLC12Jacquin', 225, 'Jacquin'],
  ['VSLC13Convite1', 243, '1º convite (aos 4:05 aparece o botão)'], ['VSLC14Duvidas', 252, 'as dúvidas'],
  ['VSLC15Convite', 276, 'a conversa online e o convite final'], ['VSLC16Fim', 300, 'fim do vídeo'],
];
// ChamouDiretoVSL (25/11): botão "Falar direto com o especialista", embaixo do vídeo desde o começo
const OUTROS = ['DeuPlayVSL', 'AssistiuVSL25', 'AssistiuVSL50', 'AssistiuVSL75', 'AssistiuVSL95', 'ChegouNoConvite', 'Schedule', 'ChamouDiretoVSL', 'AvisoSaida', 'FicouNoVideo'];

const diaBR = (ms) => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);

// "2026-11-27" (0h) ou "2026-11-27 14:00", hora de Brasília -> segundos
function inicioEm(texto) {
  const t = String(texto).trim();
  const quando = /^\d{4}-\d{2}-\d{2}$/.test(t) ? `${t}T00:00` : t.replace(' ', 'T');
  const s = Math.floor(new Date(`${quando}:00-03:00`).getTime() / 1000);
  if (!s) throw new Error(`data inválida: ${texto} (use 2026-11-27 ou "2026-11-27 14:00")`);
  return s;
}

async function somar(meta, aggregation, ini, fim) {
  const tot = {};
  let pg = await meta.get(`${PIXEL}/stats`, { aggregation, start_time: ini, end_time: fim });
  for (;;) {
    for (const b of pg.data || []) for (const d of b.data || []) tot[d.value] = (tot[d.value] || 0) + d.count;
    if (!pg.paging || !pg.paging.next) break;
    pg = await meta.getUrl(pg.paging.next);
  }
  return tot;
}

// meta = cliente com get(caminho, params) e getUrl(url)
async function coletar(meta, inicio = INICIO_PADRAO) {
  const ini = inicioEm(inicio);
  const fim = Math.floor(Date.now() / 1000);
  // Início no futuro (hora errada) = a Meta recusa com "Invalid parameter" (código 100).
  const bruto = await somar(meta, 'event', ini, fim);
  const fonte = await somar(meta, 'event_source', ini, fim);
  const dobrado = (fonte.SERVER || 0) > 0 && (fonte.SERVER || 0) >= 0.8 * (fonte.BROWSER || 0);
  const n = (ev) => Math.round((bruto[ev] || 0) / (dobrado ? 2 : 1));

  // Gasto, cliques e visitas hora a hora (fuso da conta = Brasília), só das horas a partir do início. 16/12: antes era o
  // dia inteiro, e o 1º dia somava as horas de antes do início.
  let anuncio = null;
  for (const campanha of CAMPANHAS) {
    try {
      let r = await meta.get(`${campanha}/insights`, {
        fields: 'spend,inline_link_clicks,actions',
        time_range: JSON.stringify({ since: diaBR(ini * 1000), until: diaBR(fim * 1000) }),
        time_increment: 1, breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone', limit: 500,
      });
      for (;;) {
        for (const d of r.data || []) {
          const hora = String(d.hourly_stats_aggregated_by_advertiser_time_zone || '').slice(0, 5); // "13:00"
          if (!/^\d\d:\d\d$/.test(hora) || inicioEm(`${d.date_start} ${hora}`) < ini) continue;
          const lpv = (d.actions || []).find((a) => a.action_type === 'landing_page_view');
          anuncio = anuncio || { gasto: 0, cliques: 0, visitas: 0 };
          anuncio.gasto += Number(d.spend || 0);
          anuncio.cliques += Number(d.inline_link_clicks || 0);
          anuncio.visitas += Number(lpv ? lpv.value : d.inline_link_clicks || 0);
        }
        if (!r.paging || !r.paging.next) break;
        r = await meta.getUrl(r.paging.next);
      }
    } catch (e) { console.log(`  vsl: não consegui ler o gasto da campanha ${campanha} (${e.message})`); }
  }
  if (anuncio) anuncio.gasto = Math.round(anuncio.gasto * 100) / 100;

  return {
    titulo: 'VSL do RestoClean: onde o pessoal sai', pagina: 'VitalClean · vitalclean.com.br/assista',
    inicioTexto: inicio, inicio: ini * 1000, fim: fim * 1000, geradoEm: Date.now(),
    duracao: DURACAO, conviteSeg: CONVITE, dobrado, fonte: { navegador: fonte.BROWSER || 0, servidor: fonte.SERVER || 0 },
    abriu: n('AbriuVSL'), deuPlay: n('DeuPlayVSL'), chegouConvite: n('ChegouNoConvite'), schedule: n('Schedule'),
    aviso: n('AvisoSaida'), ficou: n('FicouNoVideo'), chamouDireto: n('ChamouDiretoVSL'), anuncio,
    outros: Object.fromEntries(OUTROS.map((ev) => [ev, n(ev)])),
    blocos: BLOCOS.map(([ev, seg, desc]) => ({ ev, seg, desc, n: n(ev) })),
  };
}

module.exports = { coletar, inicioEm, INICIO_PADRAO };

if (require.main === module) {
  const meta = require('./meta-client');
  const RAIZ = path.join(__dirname, '..', '..');
  const local = path.join(RAIZ, '..', 'dashboard-trafego', 'dados'); // mesma regra do publicar.js
  const destino = process.env.DESTINO_DADOS
    ? path.resolve(RAIZ, process.env.DESTINO_DADOS)
    : (fs.existsSync(local) ? local : path.join(RAIZ, 'scripts', 'dados'));
  coletar(meta).then((dados) => {
    fs.mkdirSync(destino, { recursive: true });
    fs.writeFileSync(path.join(destino, 'vital-clean-vsl.json'), JSON.stringify(dados), 'utf8');
    console.log(`  vsl: ${dados.abriu} abriram a página, ${dados.blocos[0].n} viram o vídeo começar, ${dados.blocos[dados.blocos.length - 1].n} até o fim`);
  }).catch((e) => { console.error(`  vsl: ERRO ${e.message}`); process.exit(1); });
}
