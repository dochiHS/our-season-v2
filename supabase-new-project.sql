-- 그 자리, 그 계절: 전용 Supabase 프로젝트를 처음 만들 때 한 번만 실행하는 파일
-- 다른 앱과 같이 쓰는 프로젝트에서는 실행하지 않는다. 탈퇴하면 로그인 계정 자체가 지워지기 때문이다.
-- (public에 표가 하나라도 있으면 아래 검사에서 멈추고 아무것도 바꾸지 않는다.)

begin;

do $$
begin
  if exists (select 1 from pg_tables where schemaname = 'public') then
    raise exception '비어 있는 새 프로젝트에서만 실행하세요. 이 프로젝트에는 이미 표가 있습니다.';
  end if;
end $$;

-- 1) 표 ----------------------------------------------------------------

create table public.season_admins (
  user_id uuid primary key references auth.users(id) on delete cascade
);

create table public.season_bans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table public.season_photos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid default auth.uid() references auth.users(id) on delete cascade,
  kind text not null default 'spot' check (kind in ('spot', 'free')),
  spot_id text,
  point_id text,
  city text check (city is null or city in (
    'seoul', 'busan', 'daegu', 'incheon', 'gwangju', 'daejeon', 'ulsan', 'sejong',
    'gyeonggi', 'gangwon', 'chungbuk', 'chungnam', 'jeonbuk', 'jeonnam',
    'gyeongbuk', 'gyeongnam', 'jeju')),
  district text check (district is null or char_length(district) between 1 and 20),
  place_name text check (place_name is null or char_length(place_name) between 1 and 40),
  season text not null check (season in ('spring', 'summer', 'autumn', 'winter')),
  time_of_day text not null check (time_of_day in ('sunrise', 'day', 'sunset', 'night')),
  weather text not null check (weather in ('clear', 'cloudy', 'rain', 'snow', 'fog', 'other')),
  weather_note text check (weather_note is null or char_length(weather_note) <= 10),
  memo text check (memo is null or char_length(memo) <= 30),
  nickname text not null check (char_length(nickname) between 1 and 20),
  photo_path text not null,
  taken_at timestamptz not null,
  heading smallint check (heading is null or heading between 0 and 359),
  approx_lat numeric(6,3),
  approx_lng numeric(7,3),
  location_verified boolean not null default true,
  status text not null default 'pending' check (status in ('pending', 'approved')),
  created_at timestamptz not null default now(),
  constraint season_photos_place_check check (
    (kind = 'spot' and spot_id is not null and point_id is not null)
    or (kind = 'free' and city is not null and place_name is not null)),
  constraint season_photos_approx_location_check check (
    (approx_lat is null and approx_lng is null)
    or (kind = 'free' and approx_lat between 32.8 and 38.7 and approx_lng between 124.4 and 132.0))
);
create index season_photos_user_id_idx on public.season_photos (user_id);
create index season_photos_status_idx on public.season_photos (status, created_at desc);

-- 신고: 사진이나 신고한 사람이 지워지면 같이 지워진다.
create table public.season_reports (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references public.season_photos(id) on delete cascade,
  reporter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  target text not null check (target in ('photo', 'user')),
  reason text not null check (reason in ('face', 'sexual', 'violence', 'hate', 'copyright', 'wrong_place', 'spam', 'other')),
  detail text check (detail is null or char_length(detail) <= 200),
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  unique (photo_id, reporter_id, target)
);

-- 차단: 차단한 사람에게만 상대 사진이 안 보인다. 상대에게 알리지 않는다.
create table public.season_blocks (
  blocker_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  blocked_id uuid not null references auth.users(id) on delete cascade,
  blocked_nickname text not null default '' check (char_length(blocked_nickname) <= 20),
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- 2) 판단 함수 ----------------------------------------------------------

create function public.is_season_admin() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.season_admins where user_id = auth.uid()); $$;

create function public.is_season_banned() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.season_bans where user_id = auth.uid()); $$;

-- 위치 미확인 사진: 위치가 확인된 사진이 승인된 적 있는 사람만, 24시간에 3장까지
create function public.can_upload_unverified() returns boolean
language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null
    and exists (select 1 from public.season_photos
      where user_id = auth.uid() and status = 'approved' and location_verified)
    and (select count(*) from public.season_photos
      where user_id = auth.uid() and not location_verified
        and created_at > now() - interval '1 day') < 3;
$$;

-- 탈퇴 1단계: 내가 올린 파일 이름(등록에 실패해 남은 파일 포함)
create function public.my_photo_files() returns setof text
language sql stable security definer set search_path = ''
as $$
  select name from storage.objects
  where bucket_id = 'season-photos' and auth.uid() is not null and owner_id = auth.uid()::text;
$$;

-- 탈퇴 2단계: 계정 삭제. 사진 기록·신고·차단은 연결되어 있어 같이 지워진다.
create function public.delete_my_account() returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'login_required'; end if;
  if exists (select 1 from storage.objects
      where bucket_id = 'season-photos' and owner_id = auth.uid()::text) then
    raise exception 'files_remain';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

revoke all on function public.is_season_admin(), public.is_season_banned(), public.can_upload_unverified(),
  public.my_photo_files(), public.delete_my_account() from public, anon;
grant execute on function public.is_season_admin(), public.is_season_banned(), public.can_upload_unverified(),
  public.my_photo_files(), public.delete_my_account() to authenticated;

-- 3) 접근 규칙 ----------------------------------------------------------

alter table public.season_admins enable row level security;
alter table public.season_bans enable row level security;
alter table public.season_photos enable row level security;
alter table public.season_reports enable row level security;
alter table public.season_blocks enable row level security;

revoke all on public.season_admins, public.season_bans, public.season_photos,
  public.season_reports, public.season_blocks from anon, authenticated;
grant select on public.season_photos to anon;
grant select, insert, delete on public.season_photos to authenticated;
grant update (status) on public.season_photos to authenticated;
grant select, insert, delete on public.season_bans to authenticated;
grant select, insert on public.season_reports to authenticated;
grant update (status) on public.season_reports to authenticated;
grant select, insert, delete on public.season_blocks to authenticated;

create policy photos_public_select on public.season_photos for select to anon
  using (status = 'approved');
create policy photos_user_select on public.season_photos for select to authenticated
  using (status = 'approved' or user_id = (select auth.uid()) or (select public.is_season_admin()));
create policy photos_user_insert on public.season_photos for insert to authenticated
  with check (status = 'pending' and user_id = (select auth.uid())
    and not (select public.is_season_banned())
    and (location_verified or (kind = 'spot' and public.can_upload_unverified())));
create policy photos_delete on public.season_photos for delete to authenticated
  using (user_id = (select auth.uid()) or (select public.is_season_admin()));
create policy photos_admin_update on public.season_photos for update to authenticated
  using ((select public.is_season_admin())) with check ((select public.is_season_admin()));

create policy bans_admin on public.season_bans for all to authenticated
  using ((select public.is_season_admin())) with check ((select public.is_season_admin()));

create policy reports_select on public.season_reports for select to authenticated
  using (reporter_id = (select auth.uid()) or (select public.is_season_admin()));
create policy reports_insert on public.season_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()) and status = 'open');
create policy reports_admin_update on public.season_reports for update to authenticated
  using ((select public.is_season_admin())) with check ((select public.is_season_admin()));

create policy blocks_own on public.season_blocks for all to authenticated
  using (blocker_id = (select auth.uid())) with check (blocker_id = (select auth.uid()));

-- 4) 사진 파일 보관함 -----------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('season-photos', 'season-photos', true, 2097152, array['image/jpeg']);

create policy season_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'season-photos' and not (select public.is_season_banned()));
create policy season_files_select on storage.objects for select to authenticated
  using (bucket_id = 'season-photos' and (owner_id = (select auth.uid())::text or (select public.is_season_admin())));
create policy season_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'season-photos' and (owner_id = (select auth.uid())::text or (select public.is_season_admin())));

commit;

-- 5) 운영자 지정: 앱에서 운영자 계정으로 가입한 뒤, 아래 줄의 이메일만 바꿔 따로 실행한다.
-- insert into public.season_admins (user_id) select id from auth.users where email = '운영자 이메일';
