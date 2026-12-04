# Relatórios Vértice

Publicação do dashboard de tráfego da Vértice Assessoria. Gera um site
estático protegido por senha, hospedado no GitHub Pages, onde cada cliente
acompanha os resultados das campanhas.

## Como publicar

```bash
# 1. atualiza os dados dos clientes (na pasta vertice-meta-api)
cd ../vertice-meta-api
./atualizar-dashboard.bat

# 2. gera o site protegido
cd ../vertice-relatorios
node scripts/publicar.js

# 3. sobe
git add docs/
git commit -m "atualiza relatorios"
git push
```

O GitHub Pages publica a pasta `docs/`. Alguns minutos depois o site está
no ar com os números novos.

## Senha de acesso

Fica em `senha.txt`, na raiz — **fora do Git**. Sem esse arquivo o
`publicar.js` não roda.

Para trocar:

```bash
echo "nova-senha" > senha.txt
node scripts/publicar.js
git add docs/ && git commit -m "troca senha" && git push
```

A senha antiga para de funcionar assim que o deploy sai: a chave é
derivada dela, então os dados cifrados mudam junto. Não existe "senha
antiga ainda válida" — quem tinha o link precisa da nova.

É a mesma senha para todos os clientes. Isso significa que um cliente com
a senha consegue abrir o relatório de outro trocando o seletor no topo do
painel — considere isso antes de adicionar clientes concorrentes entre si.

## Como a proteção funciona

O GitHub Pages serve arquivos estáticos, e qualquer arquivo é acessível por
URL direta. Uma tela de senha em JavaScript esconderia a tela, mas
`dados/cliente.json` continuaria podendo ser baixado.

Por isso os dados não vão em arquivo separado: eles são **criptografados
com AES-256-GCM** e embutidos dentro do `index.html`. A senha deriva a
chave (PBKDF2-SHA256, 210 mil iterações) já no navegador.

Sem a senha correta não existe nada legível — nem no código-fonte, nem por
URL. Verificado: nome do cliente, ID da conta de anúncio, valores e nomes
de campanha não aparecem em texto claro no arquivo publicado.

A página também vai com `noindex, nofollow`, então buscadores não a listam.

### O que isso não protege

- Quem tem a senha pode salvar a página e repassar os dados.
- Não é autenticação de verdade: não há usuário, sessão no servidor nem
  registro de quem acessou.

Para o uso pretendido — o cliente abrir o link e ver os próprios números,
sem que o relatório circule aberto na internet — é adequado. Se um dia
precisar de acesso por usuário, aí o caminho é um backend de verdade.

## Estrutura

```
vertice-relatorios/
├── docs/                 site publicado (gerado — não editar à mão)
│   ├── index.html        dashboard + dados criptografados
│   └── .nojekyll
├── scripts/
│   └── publicar.js       empacotador
├── senha.txt             senha de acesso (fora do Git)
└── README.md
```

O `dashboard.html` original **não** é copiado para cá. A fonte da verdade
continua em `Projetos/vertice/dashboards/trafego/dashboard.html`, e o
`publicar.js` lê de lá na hora de gerar. Assim não existem duas versões do
painel para manter em sincronia.

## Adicionar um cliente

1. Cadastre em `CLIENTES` no topo de
   `../vertice-meta-api/src/gerar-dados-dashboard.js`
2. Acrescente o cliente em
   `../vertice/dashboards/trafego/dados/clientes.json`
3. Adicione a linha correspondente em `atualizar-dashboard.bat`
4. Rode o `.bat` e depois `publicar.js`

Só clientes com `ativo: true` entram no site publicado.

## Vendas, faturamento e Instagram no relatório da loja (03/12/2026)

O relatório de uma loja pode ganhar quatro seções além das campanhas. Cada seção só aparece se o cliente tiver a marca certa em `scripts/dados/clientes.json`. Hoje só a `ella-vesty` usa. Registro completo do que foi feito: `../crm/docs/superpowers/2026-12-03-ellavesty-ledger.md`. A ordem de publicar, com os comandos prontos, está no `../crm/LEIA-ME.md` (seção "Vendas marcadas pela IA e relatório da Ella").

### As marcas do `clientes.json`

| Marca | O que liga |
|---|---|
| `"crm": true` | "Vendas pelo WhatsApp" (vendas por origem, retorno do anúncio, custo por cliente) e "Campanha de visita ao perfil" |
| `"faturamento": true` | "Faturamento da loja" (o cliente digita o faturamento do mês; o gráfico mostra o mesmo mês do ano anterior e quanto passou pelo WhatsApp) |
| `"instagram_id": "<id>"` | "Instagram" (seguidores, visitas ao perfil e alcance por dia) e a coleta diária do Instagram |

Regras:
- Cliente sem nenhuma das marcas não chama o banco para nada e a página fica como era.
- Cada seção lê o banco numa chamada própria (`ler_vendas`, `ler_meses`, `ler_instagram`). Se uma falhar, só ela mostra o aviso e o resto da página segue.
- As seções seguem o filtro de período da página. O faturamento é por mês e não segue.
- O arquivo é lido em dois lugares, e os dois têm que ficar iguais: `scripts/dados/clientes.json` (aqui) e `../dashboard-trafego/dados/clientes.json`. O mesmo vale para `scripts/dashboard.html` e `../dashboard-trafego/dashboard.html` (hoje idênticos).
- O `instagram_id` é só um identificador (como o `meta_ad_account_id`), pode ir no Git. Nenhum número de insight vai para o Git.

### A coleta do Instagram

Passo "Coletar Instagram" do `.github/workflows/atualizar.yml`, que roda o `scripts/meta/salvar-instagram.js` depois de puxar os dados da Meta.
- Para cada cliente ativo com `instagram_id`, lê o Instagram pela Graph API e grava pela função `relatorio.salvar_instagram` do Supabase.
- Na rotina (de hora em hora) lê **3 dias** (anteontem, ontem e hoje). Assim um número que a Meta fecha tarde ainda é corrigido.
- Com `--inicio` lê **30 dias** (o limite da Meta para os seguidores por dia) e reconstrói os seguidores dos dias passados. É a carga da 1ª vez.
- Na Action, a carga de 30 dias é uma rodada manual: Actions, "Atualizar relatórios", Run workflow, marcar a entrada `coleta_inicio` ("Instagram: carga inicial (30 dias)"). Pelo terminal:
```
cd "c:\Users\Patrick Alves\OneDrive\Área de Trabalho\Claude code\Projetos\vertice\sistemas\relatorios-online"
gh workflow run atualizar.yml --repo patrickalvesmg-jpg/vertice-relatorios -f coleta_inicio=true
```
- O passo é `continue-on-error` e tem limite de 10 minutos: se a Meta recusar, o site segue com os últimos dados. A falha de um cliente não para os outros.
- Sem o Secret `RELATORIO_COLETA_CHAVE`, o passo só avisa e sai sem erro (não chama a Meta nem o banco).
- O log mostra uma linha por cliente: `ella-vesty: N dia(s) gravado(s)`, e, se a Meta não devolver alguma métrica, `; sem retorno: reach(2), ...`. Na 1ª rodada, **não pode** aparecer "sem retorno" nas métricas de insight (`profile_views`, `reach`, `accounts_engaged`): se aparecer, o token da Action não tem a permissão de insights. Se a Meta não devolver NADA, o log traz um aviso `::warning::` e nada é gravado.
- Nem a chave nem o token entram no log.

### O `gerar-coleta-sql.js` e o `coleta.sql`

O banco guarda só o **hash** da chave da coleta (tabela `relatorio.coleta`, linha 1). O `scripts/gerar-coleta-sql.js` cria o `supabase/coleta.sql` a partir da chave que estiver na variável de ambiente `RELATORIO_COLETA_CHAVE`:
```
cd "c:\Users\Patrick Alves\OneDrive\Área de Trabalho\Claude code\Projetos\vertice\sistemas\relatorios-online"
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
$env:RELATORIO_COLETA_CHAVE = Read-Host "Cole a chave"
node scripts/gerar-coleta-sql.js
```
O 1º comando mostra a chave (48 letras e números). Guarde no gerenciador de senhas. O `Read-Host` pergunta a chave e não deixa ela no histórico.
- O `coleta.sql` está no `.gitignore` e **nunca** vai para o Git (o repositório é público e hash de chave curta se quebra por força bruta).
- Rode o `evolucao-loja.sql` ANTES. Depois rode o `coleta.sql` no banco (LEIA-ME do CRM, passo 8b).
- Para trocar a chave: gere de novo com a chave nova, rode o `coleta.sql` e troque o Secret.

### O Secret `RELATORIO_COLETA_CHAVE`

- No repositório `vertice-relatorios`: Settings, Secrets and variables, Actions. Nome exato: `RELATORIO_COLETA_CHAVE`.
- O valor é a MESMA chave usada para gerar o `coleta.sql`. O banco só confere o hash dela.
- Nunca escreva a chave em arquivo do projeto, no chat ou no log.

### O `gerar-acessos-sql.js`

Gera o `supabase/acessos.sql`: a linha de acesso de cada cliente em `relatorio.acessos` (o hash de `slug:chave`). Agora gera a linha para o cliente ativo que tiver `registro`, `instagram_id`, `crm` ou `faturamento`.
- Só o `registro: true` liga o formulário do registro diário na página. As outras marcas pedem a linha de acesso no banco, **sem formulário**.
- Sem a linha de acesso, as funções do relatório recusam o cliente ("cliente desconhecido") e a sincronização do CRM pula a conta sem erro: o relatório fica sem número, em silêncio.
- Cliente com `senha_propria: true` só sai se a senha dele estiver em `senhas-clientes.json` (fora do Git). Se faltar, o gerador avisa "sem chave para <slug>, pulado".
- Para conferir sem abrir o arquivo (ele tem hash), deve dar `1`:
```
cd "c:\Users\Patrick Alves\OneDrive\Área de Trabalho\Claude code\Projetos\vertice\sistemas\relatorios-online"
(Select-String -Path supabase\acessos.sql -Pattern "ella-vesty").Count
```
- O `acessos.sql` também fica fora do Git. Rode de novo sempre que trocar a senha de um cliente. Como rodar no banco: LEIA-ME do CRM, passo 8a.

### Ligar um cliente novo nisso (em ordem)

1. Cadastre o cliente como em "Adicionar um cliente" (acima), se ainda não estiver.
2. No `scripts/dados/clientes.json` (e na cópia em `../dashboard-trafego/dados/`), ponha as marcas que ele vai usar: `"instagram_id": "<id numérico do Instagram profissional>"`, `"crm": true`, `"faturamento": true`. Não ponha `registro` se não quiser o formulário.
3. Se o cliente usa o CRM: na conta dele (tabela `crm.contas`), `relatorio_slug` = o slug do cliente, `relatorio_desde` = a data de início e `relatorio_vendas = true` (modelo: `../crm/supabase/contas/ellavesty-vendas.sql`). Sem isso a seção "Vendas pelo WhatsApp" fica vazia.
4. Ponha a senha do cliente em `senhas-clientes.json` (fora do Git), gere o `acessos.sql` e rode no banco. Atualize o Secret `SENHAS_CLIENTES` com o conteúdo desse arquivo.
5. Confira que o `coleta.sql` já está no banco (uma chave só serve para todos os clientes; `select id from relatorio.coleta;` devolve 1 linha) e que o Secret `RELATORIO_COLETA_CHAVE` existe.
6. Suba os arquivos (cuidado abaixo) e, se o cliente tem `instagram_id`, rode a Action uma vez com `coleta_inicio` marcado.
7. Confira o log do passo "Coletar Instagram" (`N dia(s) gravado(s)`, sem "sem retorno") e abra a página do cliente com o link de acesso: as seções novas aparecem.

### Cuidado ao subir (repositório público)

- **NUNCA** use `git add -A` nem `git add .`. O arquivo `scripts/meta/vsl-retencao.js` está mexido por outra sessão e não é desta frente. Adicione os arquivos pelo nome.
- Nada com hash ou senha vai para o Git: `supabase/acessos.sql`, `supabase/coleta.sql`, `senha.txt`, `senhas-clientes.json` e `.env` já estão no `.gitignore`. Antes do commit, rode `git status --short` e confira.
- Nenhum dado de cliente nem número de insight em arquivo versionado.
- Os dados da Meta vão para a página já cifrados; só o índice `clientes.json` vai em texto claro.
- A Action grava em `docs/` de hora em hora: antes de subir, rode:
```
cd "c:\Users\Patrick Alves\OneDrive\Área de Trabalho\Claude code\Projetos\vertice\sistemas\relatorios-online"
git pull --rebase --autostash
```

### Testes

```
cd "c:\Users\Patrick Alves\OneDrive\Área de Trabalho\Claude code\Projetos\vertice\sistemas\relatorios-online"
node --test "testes/*.test.js"
```
As aspas importam (no Node 24, `node --test testes/` não acha os arquivos). Cobre a leitura do Instagram (formatos reais da Graph, janelas, métrica que não volta), o `salvar-instagram.js` (só clientes ativos com `instagram_id`, 3 e 30 dias, chave ausente, falha de um cliente) e os dois geradores de SQL. Os números dos testes são inventados. A parte do banco é testada em `../crm` (`npm run test:relatorio-evolucao`) e a tela, em `npm run test:tela-relatorio-evolucao`.
