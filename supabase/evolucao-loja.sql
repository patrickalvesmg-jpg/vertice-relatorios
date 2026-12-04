-- ============================================================
-- EVOLUCAO DA LOJA NO RELATORIO (vendas por dia, faturamento do mes, Instagram)
-- Projeto Supabase central (hyypvthzalzexhuwojjn), schema "relatorio".
-- Nada em public e tocado.
--
-- Depende de registro-diario.sql (tabelas acessos e historico, funcao
-- relatorio._confere). Rode ESTE arquivo DEPOIS dele.
--
-- O que entra:
--  - vendas_dia: o que o CRM conta por dia e por origem (anuncio, bio,
--    outras): atendimentos, orcamentos, vendas, valor, cliques. Quem grava
--    e o servidor do CRM (service role); o relatorio so le, por ler_vendas.
--  - meses: o faturamento total do mes, que o cliente digita no relatorio
--    (salvar_mes). Vale do mes atual ate 12 meses atras.
--  - instagram_dias: seguidores, alcance etc. por dia, gravado pela rotina
--    de coleta (salvar_instagram, que exige a chave da coleta).
--  - coleta: guarda so sha256 da chave da rotina de coleta (id sempre 1).
--
-- Seguranca (igual ao registro-diario.sql):
--  - Tabelas com RLS ligada, sem policy e sem GRANT: ninguem le ou grava
--    direto pelo navegador.
--  - Tudo passa por funcoes SECURITY DEFINER que exigem a chave do
--    relatorio (sha256(slug || ':' || chave)) ou a chave da coleta.
--
-- Pode rodar de novo sem estragar nada (if not exists / or replace).
-- ============================================================

create schema if not exists relatorio;

-- ------------------------------------------------------------
-- Vendas por dia e por origem
-- ------------------------------------------------------------
create table if not exists relatorio.vendas_dia (
  slug          text not null references relatorio.acessos(slug),
  data          date not null,
  grupo         text not null check (grupo in ('anuncio', 'bio', 'outras')),
  atendimentos  integer not null default 0 check (atendimentos >= 0),
  orcamentos    integer not null default 0 check (orcamentos >= 0),
  vendas        integer not null default 0 check (vendas >= 0),
  valor         numeric(12,2) not null default 0 check (valor >= 0),
  cliques       integer not null default 0 check (cliques >= 0),
  atualizado_em timestamptz not null default now(),
  primary key (slug, data, grupo)
);

-- ------------------------------------------------------------
-- Faturamento do mes (digitado pelo cliente)
-- ------------------------------------------------------------
create table if not exists relatorio.meses (
  slug          text not null references relatorio.acessos(slug),
  mes           date not null check (extract(day from mes) = 1),
  faturamento   numeric(14,2) not null check (faturamento >= 0 and faturamento < 100000000),
  atualizado_em timestamptz not null default now(),
  primary key (slug, mes)
);

-- ------------------------------------------------------------
-- Instagram por dia (coletado por rotina)
-- ------------------------------------------------------------
create table if not exists relatorio.instagram_dias (
  slug             text not null references relatorio.acessos(slug),
  data             date not null,
  seguidores       integer,
  seguindo         integer,
  posts            integer,
  visitas_perfil   integer,
  alcance          integer,
  contas_engajadas integer,
  novos_seguidores integer,
  atualizado_em    timestamptz not null default now(),
  primary key (slug, data)
);

-- ------------------------------------------------------------
-- Chave da rotina de coleta (so o hash; uma linha so)
-- ------------------------------------------------------------
create table if not exists relatorio.coleta (
  id         integer primary key check (id = 1),
  chave_hash text not null
);

alter table relatorio.vendas_dia     enable row level security;
alter table relatorio.meses          enable row level security;
alter table relatorio.instagram_dias enable row level security;
alter table relatorio.coleta         enable row level security;
-- (sem policy de proposito: so as funcoes abaixo, SECURITY DEFINER, entram)

-- ------------------------------------------------------------
-- Vendas de um periodo (null = sem limite daquele lado).
-- ------------------------------------------------------------
create or replace function relatorio.ler_vendas(p_slug text, p_chave text, p_desde date, p_ate date)
returns setof relatorio.vendas_dia
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not relatorio._confere(p_slug, p_chave) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  return query
    select v.*
      from relatorio.vendas_dia v
     where v.slug = p_slug
       and (p_desde is null or v.data >= p_desde)
       and (p_ate   is null or v.data <= p_ate)
     order by v.data, v.grupo;
end;
$$;

-- ------------------------------------------------------------
-- Faturamento de todos os meses anotados.
-- ------------------------------------------------------------
create or replace function relatorio.ler_meses(p_slug text, p_chave text)
returns setof relatorio.meses
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not relatorio._confere(p_slug, p_chave) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  return query
    select m.*
      from relatorio.meses m
     where m.slug = p_slug
     order by m.mes;
end;
$$;

-- ------------------------------------------------------------
-- Grava (ou corrige) o faturamento de um mes. Aceita do mes atual ate
-- 12 meses atras (fuso de Sao Paulo). Guarda antes/depois no historico.
-- ------------------------------------------------------------
create or replace function relatorio.salvar_mes(p_slug text, p_chave text, p_mes date, p_faturamento numeric)
returns relatorio.meses
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_mes_atual date := date_trunc('month', now() at time zone 'America/Sao_Paulo')::date;
  v_antes     jsonb;
  v_depois    jsonb;
  v_linha     relatorio.meses;
begin
  if not relatorio._confere(p_slug, p_chave) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  if p_mes is null or extract(day from p_mes) <> 1 then
    raise exception 'o mes tem que ser o dia 1' using errcode = '22023';
  end if;
  if p_mes > v_mes_atual or p_mes < (v_mes_atual - interval '12 months')::date then
    raise exception 'mes fora do periodo permitido' using errcode = '22023';
  end if;
  if p_faturamento is null or p_faturamento < 0 then
    raise exception 'o faturamento nao pode ser vazio nem negativo' using errcode = '22023';
  end if;
  -- trava contra numero digitado errado (um zero a mais etc.)
  if p_faturamento >= 100000000 then
    raise exception 'numero alto demais, confira o que foi digitado' using errcode = '22023';
  end if;

  select to_jsonb(m.*) - 'slug' into v_antes
    from relatorio.meses m where m.slug = p_slug and m.mes = p_mes;

  insert into relatorio.meses as m (slug, mes, faturamento, atualizado_em)
  values (p_slug, p_mes, round(p_faturamento, 2), now())
  on conflict (slug, mes) do update set
    faturamento   = excluded.faturamento,
    atualizado_em = now()
  returning * into v_linha;

  v_depois := to_jsonb(v_linha) - 'slug';

  insert into relatorio.historico (slug, data, antes, depois)
  values (p_slug, p_mes, v_antes, v_depois);

  return v_linha;
end;
$$;

-- ------------------------------------------------------------
-- Instagram de um periodo (null = sem limite daquele lado).
-- ------------------------------------------------------------
create or replace function relatorio.ler_instagram(p_slug text, p_chave text, p_desde date, p_ate date)
returns setof relatorio.instagram_dias
language plpgsql stable security definer
set search_path = ''
as $$
begin
  if not relatorio._confere(p_slug, p_chave) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  return query
    select i.*
      from relatorio.instagram_dias i
     where i.slug = p_slug
       and (p_desde is null or i.data >= p_desde)
       and (p_ate   is null or i.data <= p_ate)
     order by i.data;
end;
$$;

-- ------------------------------------------------------------
-- Rotina de coleta grava o Instagram: lista de {data, seguidores, ...}.
-- Confere sha256(p_coleta) contra coleta.chave_hash. Campo ausente na
-- linha nao apaga o que ja estava gravado naquele dia. Devolve quantas
-- linhas gravou.
-- ------------------------------------------------------------
create or replace function relatorio.salvar_instagram(p_coleta text, p_slug text, p_linhas jsonb)
returns integer
language plpgsql volatile security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_data date;
  v_n    integer := 0;
begin
  if not exists (
    select 1 from relatorio.coleta c
     where c.id = 1
       and c.chave_hash = encode(sha256(convert_to(coalesce(p_coleta, ''), 'UTF8')), 'hex')
  ) then
    raise exception 'acesso negado' using errcode = '42501';
  end if;
  if not exists (select 1 from relatorio.acessos a where a.slug = p_slug) then
    raise exception 'cliente desconhecido' using errcode = '22023';
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' then
    raise exception 'as linhas tem que ser uma lista' using errcode = '22023';
  end if;
  if jsonb_array_length(p_linhas) > 400 then
    raise exception 'linhas demais de uma vez' using errcode = '22023';
  end if;

  for v_item in select value from jsonb_array_elements(p_linhas) loop
    v_data := (v_item ->> 'data')::date;
    if v_data is null then
      raise exception 'linha sem data' using errcode = '22023';
    end if;
    insert into relatorio.instagram_dias as i
      (slug, data, seguidores, seguindo, posts, visitas_perfil, alcance, contas_engajadas, novos_seguidores, atualizado_em)
    values
      (p_slug, v_data,
       (v_item ->> 'seguidores')::integer, (v_item ->> 'seguindo')::integer, (v_item ->> 'posts')::integer,
       (v_item ->> 'visitas_perfil')::integer, (v_item ->> 'alcance')::integer,
       (v_item ->> 'contas_engajadas')::integer, (v_item ->> 'novos_seguidores')::integer, now())
    on conflict (slug, data) do update set
      seguidores       = coalesce(excluded.seguidores,       i.seguidores),
      seguindo         = coalesce(excluded.seguindo,         i.seguindo),
      posts            = coalesce(excluded.posts,            i.posts),
      visitas_perfil   = coalesce(excluded.visitas_perfil,   i.visitas_perfil),
      alcance          = coalesce(excluded.alcance,          i.alcance),
      contas_engajadas = coalesce(excluded.contas_engajadas, i.contas_engajadas),
      novos_seguidores = coalesce(excluded.novos_seguidores, i.novos_seguidores),
      atualizado_em    = now();
    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$$;

-- ------------------------------------------------------------
-- Permissoes: tabelas fechadas; so as 5 funcoes publicas alcancaveis.
-- (Funcao nasce com EXECUTE para PUBLIC no Postgres — por isso o revoke.)
-- ------------------------------------------------------------
revoke all on all tables in schema relatorio from public, anon, authenticated;
revoke execute on function relatorio.ler_vendas(text, text, date, date) from public;
revoke execute on function relatorio.ler_meses(text, text) from public;
revoke execute on function relatorio.salvar_mes(text, text, date, numeric) from public;
revoke execute on function relatorio.ler_instagram(text, text, date, date) from public;
revoke execute on function relatorio.salvar_instagram(text, text, jsonb) from public;

grant usage on schema relatorio to anon, authenticated;
grant execute on function relatorio.ler_vendas(text, text, date, date) to anon, authenticated;
grant execute on function relatorio.ler_meses(text, text) to anon, authenticated;
grant execute on function relatorio.salvar_mes(text, text, date, numeric) to anon, authenticated;
grant execute on function relatorio.ler_instagram(text, text, date, date) to anon, authenticated;
grant execute on function relatorio.salvar_instagram(text, text, jsonb) to anon, authenticated;

-- a API passa a enxergar as funcoes novas sem esperar
notify pgrst, 'reload schema';
