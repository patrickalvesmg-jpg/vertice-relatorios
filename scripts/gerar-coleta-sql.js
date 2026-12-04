// Gera supabase/coleta.sql: grava o HASH da chave da rotina de coleta do Instagram em relatorio.coleta.
//
// Uso:  RELATORIO_COLETA_CHAVE='<a chave>' node scripts/gerar-coleta-sql.js
//
// A chave vem so do ambiente (a mesma que vai no Secret RELATORIO_COLETA_CHAVE do GitHub).
// O arquivo gerado leva so sha256(chave), nunca a chave, e fica fora do Git (.gitignore):
// o repositorio e publico. Rode DEPOIS de supabase/evolucao-loja.sql e cole no SQL Editor.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function gerarSql(chave) {
  const c = (chave || '').trim();
  if (!c) throw new Error('RELATORIO_COLETA_CHAVE nao esta definida no ambiente.');
  const hash = crypto.createHash('sha256').update(c, 'utf8').digest('hex');
  return `-- Chave da rotina de coleta do Instagram (gerado por scripts/gerar-coleta-sql.js).
-- NAO vai para o Git. Rode DEPOIS de supabase/evolucao-loja.sql.
insert into relatorio.coleta (id, chave_hash) values (1, '${hash}')
  on conflict (id) do update set chave_hash = excluded.chave_hash;
`;
}

module.exports = { gerarSql };

if (require.main === module) {
  try {
    const destino = path.join(__dirname, '..', 'supabase', 'coleta.sql');
    fs.writeFileSync(destino, gerarSql(process.env.RELATORIO_COLETA_CHAVE), 'utf8');
    console.log('supabase/coleta.sql gerado');
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
