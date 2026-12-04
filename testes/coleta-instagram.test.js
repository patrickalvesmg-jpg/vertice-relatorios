// Testes da coleta diaria do Instagram. Numeros INVENTADOS: nada de dado real de cliente
// (o repositorio e publico). Rodar: node --test "testes/*.test.js"
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');

const { lerInstagram, diaDeEndTime, hojeSaoPaulo, janelaDia, addDias } = require('../scripts/meta/coleta-instagram');
const { rodar } = require('../scripts/meta/salvar-instagram');
const { gerarSql } = require('../scripts/gerar-coleta-sql');

const IG = '1784000000000001';

// Imita a Graph de verdade: follower_count volta uma lista com end_time no dia SEGUINTE as 08:00 UTC
// (formato "+0000"); as metricas total_value voltam um total por janela pedida (since/until em segundos).
function getFalso({ perfil, novos, total = {}, recusa = [], recusaFollowers = false, perfilErro = false }) {
  const chamadas = [];
  const get = async (caminho, params = {}) => {
    chamadas.push({ caminho, params });
    if (caminho === IG) {
      if (perfilErro) throw new Error('perfil recusado');
      return { id: IG, ...perfil };
    }
    assert.equal(caminho, `${IG}/insights`);
    const m = params.metric;
    if (recusa.includes(m)) throw new Error(`(#100) metric ${m} nao suportada`);
    if (m === 'follower_count') {
      if (recusaFollowers) throw new Error('follower_count recusado');
      assert.equal(params.period, 'day');
      return { data: [{ name: m, period: 'day', values: Object.entries(novos).map(([endTime, value]) => ({ value, end_time: endTime })) }] };
    }
    assert.equal(params.metric_type, 'total_value');
    assert.equal(params.period, 'day');
    // a janela e o dia UTC inteiro: since = 00:00 UTC
    const dia = new Date(Number(params.since) * 1000).toISOString().slice(0, 10);
    const v = (total[dia] || {})[m];
    if (v === undefined) return { data: [{ name: m, period: 'day', total_value: {} }] };
    return { data: [{ name: m, period: 'day', total_value: { value: v } }] };
  };
  get.chamadas = chamadas;
  return get;
}

const AGORA = Date.parse('2026-12-04T02:30:00Z'); // 23:30 de 03/12 em Sao Paulo

test('3 dias: seguidores reconstruidos a partir de hoje (regra do brief)', async () => {
  const get = getFalso({
    perfil: { followers_count: 12000, follows_count: 100, media_count: 50 },
    novos: { '2026-12-02T08:00:00+0000': 5, '2026-12-03T08:00:00+0000': 3, '2026-12-04T08:00:00+0000': 0 },
    total: {
      '2026-12-01': { profile_views: 11, reach: 21, accounts_engaged: 31 },
      '2026-12-02': { profile_views: 12, reach: 22, accounts_engaged: 32 },
      '2026-12-03': { profile_views: 13, reach: 23, accounts_engaged: 33 },
    },
  });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 3, agora: AGORA, reconstruir: true });
  assert.equal(linhas.length, 3);
  assert.deepEqual(linhas.map((l) => l.data), ['2026-12-01', '2026-12-02', '2026-12-03']);
  assert.deepEqual(linhas.map((l) => l.seguidores), [12000 - 0 - 3, 12000 - 0, 12000]);
  assert.deepEqual(linhas.map((l) => l.novos_seguidores), [5, 3, 0]);
  assert.deepEqual(linhas.map((l) => l.visitas_perfil), [11, 12, 13]);
  assert.deepEqual(linhas.map((l) => l.alcance), [21, 22, 23]);
  assert.deepEqual(linhas.map((l) => l.contas_engajadas), [31, 32, 33]);
  // seguindo e posts so existem "de hoje": nos dias passados ficam null (o banco mantem o que ja tinha)
  assert.deepEqual(linhas.map((l) => l.seguindo), [null, null, 100]);
  assert.deepEqual(linhas.map((l) => l.posts), [null, null, 50]);
});

test('formato real: o dia de hoje ainda nao tem follower_count (novos de hoje = null, seguidores de ontem = de hoje)', async () => {
  const get = getFalso({
    perfil: { followers_count: 1000, follows_count: 10, media_count: 5 },
    novos: { '2026-12-01T08:00:00+0000': 4, '2026-12-02T08:00:00+0000': 6, '2026-12-03T08:00:00+0000': 2 }, // dias 11-30, 12-01, 12-02
  });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 3, agora: AGORA, reconstruir: true });
  assert.deepEqual(linhas.map((l) => l.novos_seguidores), [6, 2, null]);
  assert.deepEqual(linhas.map((l) => l.seguidores), [998, 1000, 1000]); // 12-01 = 1000 - 2 (novos de 12-02)
});

test('rotina (sem reconstruir): dias passados vao com seguidores null, hoje com followers_count', async () => {
  const get = getFalso({
    perfil: { followers_count: 1000, follows_count: 10, media_count: 5 },
    novos: { '2026-12-01T08:00:00+0000': 4, '2026-12-02T08:00:00+0000': 6, '2026-12-03T08:00:00+0000': 2 },
  });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 3, agora: AGORA });
  assert.deepEqual(linhas.map((l) => l.seguidores), [null, null, 1000]);
  assert.deepEqual(linhas.map((l) => l.novos_seguidores), [6, 2, null]); // os novos dos dias passados seguem
});

test('--inicio com 30 dias as 23:30 de SP: follower_count nao passa de 30 dias (2.592.000 s)', async () => {
  const get = getFalso({ perfil: { followers_count: 1000, follows_count: 10, media_count: 5 }, novos: {} });
  await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 30, agora: AGORA, reconstruir: true }); // AGORA = 02:30Z de 04/12
  const fc = get.chamadas.find((c) => c.params.metric === 'follower_count');
  assert.equal(fc.params.since, Date.parse('2026-11-04T00:00:00Z') / 1000);
  assert.ok(fc.params.until - fc.params.since <= 30 * 86400);
  assert.equal(fc.params.until, fc.params.since + 30 * 86400);
  // mais cedo no dia o until continua sendo "agora"
  const cedo = Date.parse('2026-12-03T13:00:00Z');
  const get2 = getFalso({ perfil: { followers_count: 1000, follows_count: 10, media_count: 5 }, novos: {} });
  await lerInstagram(get2, IG, { hoje: '2026-12-03', dias: 30, agora: cedo, reconstruir: true });
  assert.equal(get2.chamadas.find((c) => c.params.metric === 'follower_count').params.until, cedo / 1000);
});

test('semRetorno: conta so os nomes das metricas que voltaram null (sem valores)', async () => {
  const get = getFalso({
    perfil: { followers_count: 50, follows_count: 5, media_count: 2 },
    novos: {}, recusaFollowers: true, recusa: ['reach'],
    total: { '2026-12-02': { profile_views: 7, accounts_engaged: 9 }, '2026-12-03': { profile_views: 17, accounts_engaged: 19 } },
  });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 2, agora: AGORA });
  assert.deepEqual({ ...linhas.semRetorno }, { follower_count: 1, reach: 2 });
  const ok = getFalso({
    perfil: { followers_count: 50, follows_count: 5, media_count: 2 }, novos: { '2026-12-03T08:00:00+0000': 1 },
    total: { '2026-12-03': { profile_views: 1, reach: 2, accounts_engaged: 3 } },
  });
  const l2 = await lerInstagram(ok, IG, { hoje: '2026-12-03', dias: 1, agora: AGORA });
  assert.deepEqual({ ...l2.semRetorno }, {});
});

test('metricas por dia pedem uma janela por dia (dia UTC inteiro), total_value, period=day', async () => {
  const get = getFalso({ perfil: { followers_count: 1, follows_count: 1, media_count: 1 }, novos: {} });
  await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 2, agora: AGORA });
  const pv = get.chamadas.filter((c) => c.params.metric === 'profile_views');
  assert.equal(pv.length, 2);
  assert.equal(pv[0].params.since, Date.parse('2026-12-02T00:00:00Z') / 1000);
  assert.equal(pv[0].params.until, Date.parse('2026-12-03T00:00:00Z') / 1000);
  // hoje: 23:30 em SP ja e 02:30 de 04/12 em UTC, o dia 03 UTC esta completo
  assert.equal(pv[1].params.since, Date.parse('2026-12-03T00:00:00Z') / 1000);
  assert.equal(pv[1].params.until, Date.parse('2026-12-04T00:00:00Z') / 1000);
  // mais cedo no dia (10:00 em SP = 13:00Z) a janela termina agora, nao no futuro
  const cedo = Date.parse('2026-12-03T13:00:00Z');
  const get2 = getFalso({ perfil: { followers_count: 1, follows_count: 1, media_count: 1 }, novos: {} });
  await lerInstagram(get2, IG, { hoje: '2026-12-03', dias: 1, agora: cedo });
  assert.equal(get2.chamadas.find((c) => c.params.metric === 'reach').params.until, cedo / 1000);
});

test('metrica que a Meta recusa vira null e as outras seguem', async () => {
  const get = getFalso({
    perfil: { followers_count: 50, follows_count: 5, media_count: 2 },
    novos: { '2026-12-03T08:00:00+0000': 1, '2026-12-04T08:00:00+0000': 2 },
    total: { '2026-12-02': { profile_views: 7, reach: 8, accounts_engaged: 9 }, '2026-12-03': { profile_views: 17, reach: 18, accounts_engaged: 19 } },
    recusa: ['reach'],
  });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 2, agora: AGORA });
  assert.deepEqual(linhas.map((l) => l.alcance), [null, null]);
  assert.deepEqual(linhas.map((l) => l.visitas_perfil), [7, 17]);
  assert.deepEqual(linhas.map((l) => l.contas_engajadas), [9, 19]);
  assert.deepEqual(linhas.map((l) => l.novos_seguidores), [1, 2]);
});

test('Meta devolve menos dias do que o pedido: os dias que faltam ficam null', async () => {
  const get = getFalso({
    perfil: { followers_count: 80, follows_count: 8, media_count: 4 },
    novos: { '2026-12-04T08:00:00+0000': 2 }, // so o dia 12-03
    total: { '2026-12-03': { profile_views: 5, reach: 6, accounts_engaged: 7 } }, // 12-01 e 12-02 sem total
  });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 3, agora: AGORA, reconstruir: true });
  assert.equal(linhas.length, 3);
  assert.deepEqual(linhas.map((l) => l.visitas_perfil), [null, null, 5]);
  assert.deepEqual(linhas.map((l) => l.novos_seguidores), [null, null, 2]);
  // 12-02 = 80 - 2; 12-01 nao da pra saber (falta o novos de 12-02)
  assert.deepEqual(linhas.map((l) => l.seguidores), [null, 78, 80]);
});

test('follower_count recusado: dias passados sem seguidores, hoje mantem os campos do perfil', async () => {
  const get = getFalso({ perfil: { followers_count: 90, follows_count: 9, media_count: 3 }, novos: {}, recusaFollowers: true,
    total: { '2026-12-02': { profile_views: 1, reach: 2, accounts_engaged: 3 }, '2026-12-03': { profile_views: 4, reach: 5, accounts_engaged: 6 } } });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 2, agora: AGORA });
  assert.deepEqual(linhas.map((l) => l.seguidores), [null, 90]);
  assert.deepEqual(linhas.map((l) => l.novos_seguidores), [null, null]);
  assert.deepEqual(linhas.map((l) => l.visitas_perfil), [1, 4]);
});

test('perfil recusado: so as metricas por dia seguem', async () => {
  const get = getFalso({ perfil: {}, perfilErro: true, novos: {}, total: { '2026-12-03': { profile_views: 4, reach: 5, accounts_engaged: 6 } } });
  const linhas = await lerInstagram(get, IG, { hoje: '2026-12-03', dias: 1, agora: AGORA });
  assert.equal(linhas[0].seguidores, null);
  assert.equal(linhas[0].visitas_perfil, 4);
});

test('end_time da Graph (dia seguinte 07:00 ou 08:00 UTC) cai no dia certo', () => {
  assert.equal(diaDeEndTime('2026-12-03T08:00:00+0000'), '2026-12-02'); // horario padrao do Pacifico
  assert.equal(diaDeEndTime('2026-07-03T07:00:00+0000'), '2026-07-02'); // horario de verao
  assert.equal(diaDeEndTime('2026-12-01T08:00:00+0000'), '2026-11-30');
});

test('hoje e a data de Sao Paulo, nao a de UTC', () => {
  assert.equal(hojeSaoPaulo(new Date('2026-12-04T02:30:00Z')), '2026-12-03'); // 23:30 em SP, ja e dia 4 em UTC
  assert.equal(hojeSaoPaulo(new Date('2026-12-04T00:10:00Z')), '2026-12-03'); // 21:10 em SP
  assert.equal(hojeSaoPaulo(new Date('2026-12-04T03:10:00Z')), '2026-12-04'); // 00:10 em SP
  assert.equal(hojeSaoPaulo(new Date('2026-12-03T15:00:00Z')), '2026-12-03');
});

test('janelaDia e addDias', () => {
  assert.deepEqual(janelaDia('2026-12-02', AGORA), { since: Date.parse('2026-12-02T00:00:00Z') / 1000, until: Date.parse('2026-12-03T00:00:00Z') / 1000 });
  assert.equal(addDias('2026-12-01', -1), '2026-11-30');
  assert.equal(addDias('2026-12-31', 1), '2027-01-01');
});

// ---------------------------------------------------------------- salvar-instagram

const CLIENTES = [
  { slug: 'a', nome: 'A', ativo: true, instagram_id: 'IG-A' },
  { slug: 'b', nome: 'B', ativo: true },                       // sem instagram_id: ignorado
  { slug: 'c', nome: 'C', ativo: false, instagram_id: 'IG-C' }, // inativo: ignorado
  { slug: 'd', nome: 'D', ativo: true, instagram_id: 'IG-D' },
];
const CHAVE_FALSA = 'chave-de-teste-inventada';

function ambiente(extra = {}) {
  const logs = [];
  const rpcs = [];
  const lidos = [];
  return {
    logs, rpcs, lidos,
    opcoes: {
      clientes: CLIENTES,
      env: { RELATORIO_COLETA_CHAVE: CHAVE_FALSA },
      argv: [],
      agora: new Date('2026-12-04T02:30:00Z'),
      api: { url: 'https://exemplo.invalid/rest/v1/rpc/', chave: 'anon-falsa' },
      lerInstagram: async (get, id, o) => { lidos.push({ id, ...o }); return [{ data: o.hoje, seguidores: 1 }]; },
      getMeta: async () => ({}),
      fetchFn: async (url, init) => { rpcs.push({ url, init, corpo: JSON.parse(init.body) }); return { ok: true, status: 200, text: async () => '1' }; },
      log: (m) => logs.push(String(m)),
      ...extra,
    },
  };
}

test('so clientes ativos com instagram_id; 3 dias por padrao (sem reconstruir) e a chave vai no corpo, nunca no log', async () => {
  const a = ambiente();
  const r = await rodar(a.opcoes);
  assert.equal(r.codigo, 0);
  assert.deepEqual(a.lidos.map((l) => l.id), ['IG-A', 'IG-D']);
  assert.ok(a.lidos.every((l) => l.dias === 3 && l.hoje === '2026-12-03' && l.reconstruir === false));
  assert.equal(a.rpcs.length, 2);
  assert.equal(a.rpcs[0].url, 'https://exemplo.invalid/rest/v1/rpc/salvar_instagram');
  assert.deepEqual(Object.keys(a.rpcs[0].corpo).sort(), ['p_coleta', 'p_linhas', 'p_slug']);
  assert.equal(a.rpcs[0].corpo.p_coleta, CHAVE_FALSA);
  assert.equal(a.rpcs[0].init.headers['Content-Profile'], 'relatorio');
  assert.equal(a.rpcs[0].init.headers.apikey, 'anon-falsa');
  assert.ok(!a.logs.join('\n').includes(CHAVE_FALSA));
});

test('--inicio pede 30 dias e reconstruir', async () => {
  const a = ambiente({ argv: ['--inicio'] });
  await rodar(a.opcoes);
  assert.ok(a.lidos.every((l) => l.dias === 30 && l.reconstruir === true));
});

function comFaltas(linhas, sem) {
  Object.defineProperty(linhas, 'semRetorno', { value: sem, enumerable: false });
  return linhas;
}

test('log mostra as metricas sem retorno (so nomes e quantidades)', async () => {
  const a = ambiente({ lerInstagram: async (g, id, o) => comFaltas([{ data: o.hoje, seguidores: 5 }], id === 'IG-A' ? { reach: 2, follower_count: 1 } : {}) });
  await rodar(a.opcoes);
  assert.match(a.logs[0], /^a: 1 dia\(s\) gravado\(s\); sem retorno: reach\(2\), follower_count$/);
  assert.match(a.logs[1], /^d: 1 dia\(s\) gravado\(s\)$/);
});

test('todas as metricas de todas as linhas null: ::warning:: e a RPC nao e chamada para esse cliente', async () => {
  const vazio = (data) => ({ data, seguidores: null, seguindo: null, posts: null, visitas_perfil: null, alcance: null, contas_engajadas: null, novos_seguidores: null });
  const a = ambiente({ lerInstagram: async (g, id, o) => (id === 'IG-A' ? [vazio('2026-12-02'), vazio(o.hoje)] : [{ ...vazio(o.hoje), alcance: 9 }]) });
  const r = await rodar(a.opcoes);
  assert.equal(a.rpcs.length, 1);
  assert.equal(a.rpcs[0].corpo.p_slug, 'd');
  assert.match(a.logs.join('\n'), /::warning::a: /);
  assert.equal(r.codigo, 1);
});

test('RELATORIO_COLETA_CHAVE ausente: avisa, sai com 0 e nao chama a RPC nem a Meta', async () => {
  const a = ambiente({ env: {} });
  const r = await rodar(a.opcoes);
  assert.equal(r.codigo, 0);
  assert.equal(a.rpcs.length, 0);
  assert.equal(a.lidos.length, 0);
  assert.match(a.logs.join('\n'), /RELATORIO_COLETA_CHAVE/);
});

test('falha de um cliente nao para os outros', async () => {
  const a = ambiente({
    lerInstagram: async (get, id, o) => { if (id === 'IG-A') throw new Error('Meta recusou'); return [{ data: o.hoje, seguidores: 2 }]; },
  });
  const r = await rodar(a.opcoes);
  assert.equal(a.rpcs.length, 1);
  assert.equal(a.rpcs[0].corpo.p_slug, 'd');
  assert.equal(r.codigo, 1);
  assert.match(a.logs.join('\n'), /a: falhou \(Meta recusou\)/);
});

test('RPC que recusa (chave errada) conta como falha e nao imprime a chave', async () => {
  const a = ambiente({ fetchFn: async () => ({ ok: false, status: 403, text: async () => JSON.stringify({ message: 'acesso negado' }) }) });
  const r = await rodar(a.opcoes);
  assert.equal(r.codigo, 1);
  assert.match(a.logs.join('\n'), /acesso negado/);
  assert.ok(!a.logs.join('\n').includes(CHAVE_FALSA));
});

// ---------------------------------------------------------------- gerar-coleta-sql

test('gerar-coleta-sql: upsert do sha256 da chave, sem drop/delete e sem a chave', () => {
  const sql = gerarSql(CHAVE_FALSA);
  const hash = crypto.createHash('sha256').update(CHAVE_FALSA, 'utf8').digest('hex');
  assert.ok(sql.includes(hash));
  assert.ok(!sql.includes(CHAVE_FALSA));
  assert.match(sql, /insert into relatorio\.coleta/);
  assert.match(sql, /on conflict \(id\) do update/);
  assert.ok(!/\b(drop|delete)\b/i.test(sql));
});

test('gerar-coleta-sql: chave vazia e erro', () => {
  assert.throws(() => gerarSql(''), /RELATORIO_COLETA_CHAVE/);
});

// ---------------------------------------------------------------- gerar-acessos-sql

test('gerar-acessos-sql: linha de acesso tambem para instagram_id, crm e faturamento; registro segue igual', () => {
  const { montarLinhas, precisaAcesso } = require('../scripts/gerar-acessos-sql');
  const indice = { clientes: [
    { slug: 'c-reg', registro: true },
    { slug: 'c-ig', instagram_id: '123' },
    { slug: 'c-crm', crm: true },
    { slug: 'c-fat', faturamento: true },
    { slug: 'c-nada' },
    { slug: 'c-inativo', instagram_id: '9', ativo: false },
    { slug: 'c-propria', instagram_id: '5', senha_propria: true },
    { slug: 'c-propria-ok', instagram_id: '6', senha_propria: true },
  ] };
  const { linhas, avisos } = montarLinhas(indice, { 'c-propria-ok': 'senha-falsa-2' }, 'senha-falsa-1');
  const slugs = linhas.map((l) => l.match(/values \('([^']+)'/)[1]);
  assert.deepEqual(slugs, ['c-reg', 'c-ig', 'c-crm', 'c-fat', 'c-propria-ok']);
  assert.deepEqual(avisos, ['sem chave para c-propria, pulado']);
  const hash = crypto.createHash('sha256').update('c-ig:senha-falsa-1', 'utf8').digest('hex');
  assert.ok(linhas[1].includes(hash));
  assert.equal(precisaAcesso({ slug: 'x', registro: true, ativo: false }), false);
  assert.equal(precisaAcesso({ slug: 'x' }), false);
});

test('gerar-acessos-sql: o script roda de ponta a ponta com clientes.json inventado em pasta temporaria', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const { execFileSync } = require('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acessos-'));
  fs.mkdirSync(path.join(tmp, 'scripts', 'dados'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'supabase'));
  fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'gerar-acessos-sql.js'), path.join(tmp, 'scripts', 'gerar-acessos-sql.js'));
  fs.writeFileSync(path.join(tmp, 'scripts', 'dados', 'clientes.json'), JSON.stringify({ clientes: [{ slug: 'so-ig', instagram_id: '1' }] }));
  fs.writeFileSync(path.join(tmp, 'senha.txt'), 'senha-falsa\n');
  const saida = execFileSync(process.execPath, [path.join(tmp, 'scripts', 'gerar-acessos-sql.js')], { encoding: 'utf8' });
  assert.match(saida, /1 cliente/);
  const sql = fs.readFileSync(path.join(tmp, 'supabase', 'acessos.sql'), 'utf8');
  assert.match(sql, /'so-ig'/);
  assert.ok(!sql.includes('senha-falsa'));
  fs.rmSync(tmp, { recursive: true, force: true });
});
