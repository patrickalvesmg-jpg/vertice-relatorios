// Gera supabase/acessos.sql: a linha de acesso (relatorio.acessos) de cada cliente que usa o banco do
// relatorio: o registro diario ("registro": true), a coleta do Instagram ("instagram_id"), o CRM ("crm")
// ou o faturamento do mes ("faturamento") em scripts/dados/clientes.json.
//
// IMPORTANTE: "registro" continua sendo o que liga o formulario do registro diario na pagina. Os outros
// campos so pedem a linha de acesso no banco (a RPC exige o slug em relatorio.acessos), sem formulario.
//
// Uso: node scripts/gerar-acessos-sql.js
//
// O arquivo gerado leva so sha256(slug:chave), nunca a chave — mesmo
// assim fica fora do Git (.gitignore): o repositorio e publico, e um hash
// de senha curta pode ser quebrado por forca bruta.
//
// Rodar de novo sempre que trocar a senha de um cliente listado acima, e
// colar o resultado no SQL Editor do Supabase.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Cliente ativo que precisa de linha de acesso no banco
function precisaAcesso(c) {
  if (c.ativo === false) return false;
  return !!(c.registro || c.instagram_id || c.crm || c.faturamento);
}

// Devolve { linhas, avisos } para os clientes do indice. proprias = { slug: senha }, padrao = senha comum.
function montarLinhas(indice, proprias = {}, padrao = null) {
  const linhas = [];
  const avisos = [];
  for (const c of indice.clientes || []) {
    if (!precisaAcesso(c)) continue;
    const chave = proprias[c.slug] || (c.senha_propria ? null : padrao);
    if (!chave) { avisos.push(`sem chave para ${c.slug}, pulado`); continue; }
    const hash = crypto.createHash('sha256').update(`${c.slug}:${chave}`, 'utf8').digest('hex');
    linhas.push(`insert into relatorio.acessos (slug, chave_hash) values ('${c.slug}', '${hash}')
  on conflict (slug) do update set chave_hash = excluded.chave_hash;`);
  }
  return { linhas, avisos };
}

function gerarSql(linhas) {
  return `-- Acesso ao banco do relatorio (gerado por scripts/gerar-acessos-sql.js).
-- NAO vai para o Git. Rode DEPOIS de supabase/registro-diario.sql.
${linhas.join('\n')}
`;
}

module.exports = { precisaAcesso, montarLinhas, gerarSql };

if (require.main === module) {
  const RAIZ = path.join(__dirname, '..');
  const indice = JSON.parse(fs.readFileSync(path.join(__dirname, 'dados', 'clientes.json'), 'utf8'));
  const proprias = fs.existsSync(path.join(RAIZ, 'senhas-clientes.json'))
    ? JSON.parse(fs.readFileSync(path.join(RAIZ, 'senhas-clientes.json'), 'utf8')) : {};
  const padrao = fs.existsSync(path.join(RAIZ, 'senha.txt'))
    ? fs.readFileSync(path.join(RAIZ, 'senha.txt'), 'utf8').trim() : null;

  const { linhas, avisos } = montarLinhas(indice, proprias, padrao);
  avisos.forEach((a) => console.error(a));

  if (!linhas.length) {
    console.error('nenhum cliente ativo com "registro", "instagram_id", "crm" ou "faturamento" (e com chave)');
    process.exit(1);
  }

  fs.writeFileSync(path.join(RAIZ, 'supabase', 'acessos.sql'), gerarSql(linhas), 'utf8');
  console.log(`supabase/acessos.sql gerado (${linhas.length} cliente(s))`);
}
