-- 그 자리, 그 계절: 닉네임이 겹치지 않게 한다. (supabase-new-project.sql 다음에 한 번 실행)
-- 이메일 확인을 끝낸 회원의 닉네임만 자리를 차지한다. 띄어쓰기·대소문자·안 보이는 글자만 다른 것은 같은 닉네임으로 본다.

create table public.season_nicknames (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(nickname) between 1 and 20),
  nickname_key text not null unique check (nickname_key <> '')
);
alter table public.season_nicknames enable row level security;
revoke all on public.season_nicknames from anon, authenticated;

create function public.season_nickname_key(value text) returns text
language sql immutable set search_path = ''
as $$
  select lower(regexp_replace(normalize(coalesce(value, ''), NFKC),
    '[\s\u00AD\u115F\u1160\u200B-\u200F\u2060\u3164\uFEFF]+', '', 'g'));
$$;

-- 가입하기 전에도 물어볼 수 있다. 내가 쓰고 있는 닉네임은 쓸 수 있는 것으로 답한다.
create function public.nickname_available(value text) returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.season_nickname_key(value) <> '' and not exists (
    select 1 from public.season_nicknames
    where nickname_key = public.season_nickname_key(value) and user_id is distinct from auth.uid());
$$;

-- 닉네임 자리를 잡고, 이미 올린 사진의 닉네임도 맞춘다. (옛 닉네임을 다른 사람이 써도 헷갈리지 않게)
create function public.season_claim_nickname(owner uuid, value text) returns text
language plpgsql security definer set search_path = ''
as $$
declare name text := btrim(coalesce(value, ''));
begin
  if char_length(name) not between 1 and 20 or public.season_nickname_key(name) = '' then
    raise exception 'nickname_invalid';
  end if;
  begin
    insert into public.season_nicknames (user_id, nickname, nickname_key)
    values (owner, name, public.season_nickname_key(name))
    on conflict (user_id) do update set nickname = excluded.nickname, nickname_key = excluded.nickname_key;
  exception when unique_violation then
    raise exception 'nickname_taken';
  end;
  update public.season_photos set nickname = name where user_id = owner and nickname is distinct from name;
  return name;
end $$;

-- 회원 정보의 닉네임이 바뀌거나 이메일 확인이 끝날 때
create function public.season_sync_nickname() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare name text := btrim(coalesce(new.raw_user_meta_data->>'nickname', ''));
begin
  if new.email_confirmed_at is null then
    if tg_op = 'INSERT' and name <> '' and not public.nickname_available(name) then
      raise exception 'nickname_taken';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.email_confirmed_at is null then
    -- 확인하는 사이에 다른 사람이 먼저 가져갔어도 가입은 끝낸다. 사진을 올릴 때 새 닉네임을 정하게 된다.
    if name <> '' and public.nickname_available(name) then
      begin
        perform public.season_claim_nickname(new.id, name);
      exception when others then null;
      end;
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and name = btrim(coalesce(old.raw_user_meta_data->>'nickname', '')) then return new; end if;
  if name = '' then delete from public.season_nicknames where user_id = new.id;
  else perform public.season_claim_nickname(new.id, name);
  end if;
  return new;
end $$;
create trigger season_sync_nickname after insert or update of raw_user_meta_data, email_confirmed_at on auth.users
  for each row execute function public.season_sync_nickname();

-- 사진에는 화면이 보낸 닉네임이 아니라 계정의 닉네임을 적는다. 아직 없으면 보낸 닉네임으로 자리를 잡는다.
create function public.season_photo_nickname() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare name text;
begin
  if new.user_id is null then return new; end if;
  select nickname into name from public.season_nicknames where user_id = new.user_id;
  new.nickname := coalesce(name, public.season_claim_nickname(new.user_id, new.nickname));
  return new;
end $$;
create trigger season_photo_nickname before insert on public.season_photos
  for each row execute function public.season_photo_nickname();

revoke all on function public.season_nickname_key(text), public.nickname_available(text),
  public.season_claim_nickname(uuid, text), public.season_sync_nickname(), public.season_photo_nickname()
  from public, anon, authenticated;
grant execute on function public.nickname_available(text) to anon, authenticated;

-- 이미 가입한 회원
select public.season_claim_nickname(id, raw_user_meta_data->>'nickname') from auth.users
where email_confirmed_at is not null and btrim(coalesce(raw_user_meta_data->>'nickname', '')) <> ''
order by created_at;
