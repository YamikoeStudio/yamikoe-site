create table if not exists public.profiles (
    id uuid primary key references auth.users (id) on delete cascade,
    username text not null check (char_length(btrim(username)) between 2 and 24),
    yamikoe_coins integer not null default 0 check (yamikoe_coins >= 0),
    premium_until timestamptz,
    accent_color text not null default '#9b5cff' check (accent_color ~ '^#[0-9A-Fa-f]{6}$'),
    avatar_url text not null default '' check (char_length(avatar_url) <= 2048),
    banner_url text not null default '' check (char_length(banner_url) <= 2048),
    bio text not null default '' check (char_length(bio) <= 160),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

create table if not exists public.economy_favorite_events (
    user_id uuid not null references auth.users (id) on delete cascade,
    anime_id text not null,
    first_added_at timestamptz not null default now(),
    primary key (user_id, anime_id)
);

create table if not exists public.economy_catalog (
    id text primary key check (id ~ '^[a-z0-9][a-z0-9_]{0,63}$'),
    category text not null check (category in ('daily', 'story', 'achievement')),
    title text not null check (char_length(btrim(title)) between 1 and 80),
    description text not null default '' check (char_length(description) <= 200),
    event text not null check (event in ('login', 'episode_completed', 'favorite_added')),
    target integer not null check (target between 1 and 100000),
    reward integer not null check (reward between 0 and 100000),
    sort_order integer not null default 0 check (sort_order between 0 and 1000)
);

create table if not exists public.economy_catalog_sync (
    id smallint primary key check (id = 1),
    synced_at timestamptz not null
);

alter table public.profiles
    add column if not exists updated_at timestamptz not null default now();

create unique index if not exists profiles_username_lower_unique
    on public.profiles (lower(username));

alter table public.profiles enable row level security;

revoke all on table public.profiles from anon, authenticated;
grant select on table public.profiles to authenticated;
grant insert (id, username) on table public.profiles to authenticated;
grant update (username, avatar_url, banner_url, bio, accent_color)
    on table public.profiles to authenticated;

drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile"
    on public.profiles for select
    to authenticated
    using ((select auth.uid()) = id);

drop policy if exists "Users can update their editable profile fields" on public.profiles;
create policy "Users can update their editable profile fields"
    on public.profiles for update
    to authenticated
    using ((select auth.uid()) = id)
    with check ((select auth.uid()) = id);

drop policy if exists "Users can create their own profile" on public.profiles;
create policy "Users can create their own profile"
    on public.profiles for insert
    to authenticated
    with check ((select auth.uid()) = id);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    requested_username text;
begin
    requested_username := nullif(btrim(new.raw_user_meta_data ->> 'username'), '');
    if requested_username is null then
        requested_username := split_part(coalesce(new.email, 'user'), '@', 1);
    end if;

    insert into public.profiles (id, username)
    values (new.id, requested_username);
    return new;
end;
$$;

drop trigger if exists on_auth_user_created_create_profile on auth.users;
create trigger on_auth_user_created_create_profile
    after insert on auth.users
    for each row execute function public.create_profile_for_new_user();

create or replace function public.update_profile_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
    before update on public.profiles
    for each row execute function public.update_profile_updated_at();

create table if not exists public.favorites (
    user_id uuid not null references auth.users (id) on delete cascade,
    anime_id text not null,
    anime_title text not null default '',
    poster_url text not null default '',
    created_at timestamptz not null default now(),
    primary key (user_id, anime_id)
);

alter table public.favorites enable row level security;
revoke all on table public.favorites from anon, authenticated;
grant select, insert, update, delete on table public.favorites to authenticated;

drop policy if exists "Users can read their own favorites" on public.favorites;
create policy "Users can read their own favorites"
    on public.favorites for select
    to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own favorites" on public.favorites;
create policy "Users can add their own favorites"
    on public.favorites for insert
    to authenticated
    with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own favorites" on public.favorites;
create policy "Users can update their own favorites"
    on public.favorites for update
    to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own favorites" on public.favorites;
create policy "Users can delete their own favorites"
    on public.favorites for delete
    to authenticated
    using ((select auth.uid()) = user_id);

create table if not exists public.watch_history (
    user_id uuid not null references auth.users (id) on delete cascade,
    anime_id text not null,
    anime_title text not null default '',
    poster_url text not null default '',
    episode integer not null check (episode >= 0),
    position_seconds integer not null default 0 check (position_seconds >= 0),
    duration_seconds integer not null default 0 check (duration_seconds >= 0),
    updated_at timestamptz not null default now(),
    primary key (user_id, anime_id)
);

alter table public.watch_history
    alter column position_seconds type integer using round(position_seconds::numeric)::integer,
    alter column duration_seconds type integer using round(duration_seconds::numeric)::integer;

create index if not exists watch_history_user_updated_idx
    on public.watch_history (user_id, updated_at desc);

alter table public.watch_history enable row level security;
revoke all on table public.watch_history from anon, authenticated;
grant select, insert, update, delete on table public.watch_history to authenticated;

drop policy if exists "Users can read their own watch history" on public.watch_history;
create policy "Users can read their own watch history"
    on public.watch_history for select
    to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Users can add their own watch history" on public.watch_history;
create policy "Users can add their own watch history"
    on public.watch_history for insert
    to authenticated
    with check ((select auth.uid()) = user_id);

drop policy if exists "Users can update their own watch history" on public.watch_history;
create policy "Users can update their own watch history"
    on public.watch_history for update
    to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

drop policy if exists "Users can delete their own watch history" on public.watch_history;
create policy "Users can delete their own watch history"
    on public.watch_history for delete
    to authenticated
    using ((select auth.uid()) = user_id);

drop policy if exists "Users can read their own avatar objects" on storage.objects;
create policy "Users can read their own avatar objects"
    on storage.objects for select
    to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can upload their own avatar objects" on storage.objects;
create policy "Users can upload their own avatar objects"
    on storage.objects for insert
    to authenticated
    with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can update their own avatar objects" on storage.objects;
create policy "Users can update their own avatar objects"
    on storage.objects for update
    to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
    with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "Users can delete their own avatar objects" on storage.objects;
create policy "Users can delete their own avatar objects"
    on storage.objects for delete
    to authenticated
    using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.friendships (
    id uuid primary key default gen_random_uuid(),
    requester_id uuid not null references auth.users (id) on delete cascade,
    addressee_id uuid not null references auth.users (id) on delete cascade,
    status text not null default 'pending' check (status in ('pending', 'accepted')),
    created_at timestamptz not null default now(),
    constraint friendships_distinct_users check (requester_id <> addressee_id)
);

create unique index if not exists friendships_unique_pair
    on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists friendships_addressee_status_idx
    on public.friendships (addressee_id, status);

alter table public.friendships enable row level security;
revoke all on table public.friendships from anon, authenticated;
grant select, insert, delete on table public.friendships to authenticated;
grant update (status) on table public.friendships to authenticated;

drop policy if exists "Users can read their own friendships" on public.friendships;
create policy "Users can read their own friendships"
    on public.friendships for select
    to authenticated
    using ((select auth.uid()) in (requester_id, addressee_id));

drop policy if exists "Users can send friend requests" on public.friendships;
create policy "Users can send friend requests"
    on public.friendships for insert
    to authenticated
    with check (
        requester_id = (select auth.uid())
        and status = 'pending'
        and requester_id <> addressee_id
    );

drop policy if exists "Recipients can accept friend requests" on public.friendships;
create policy "Recipients can accept friend requests"
    on public.friendships for update
    to authenticated
    using (addressee_id = (select auth.uid()) and status = 'pending')
    with check (addressee_id = (select auth.uid()) and status = 'accepted');

drop policy if exists "Users can remove their own friendships" on public.friendships;
create policy "Users can remove their own friendships"
    on public.friendships for delete
    to authenticated
    using ((select auth.uid()) in (requester_id, addressee_id));

create table if not exists public.social_presence (
    user_id uuid primary key references auth.users (id) on delete cascade,
    last_seen_at timestamptz not null default now()
);

alter table public.social_presence enable row level security;
revoke all on table public.social_presence from anon, authenticated;

create or replace function public.record_social_presence()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then
        raise exception 'Authentication required';
    end if;

    insert into public.social_presence (user_id, last_seen_at)
    values (auth.uid(), now())
    on conflict (user_id) do update
        set last_seen_at = excluded.last_seen_at;
end;
$$;

create or replace function public.search_social_users(search_term text)
returns table (id uuid, username text, avatar_url text, is_online boolean)
language sql
security definer
set search_path = ''
stable
as $$
    select p.id,
           p.username,
           p.avatar_url,
           coalesce(sp.last_seen_at >= now() - interval '2 minutes', false) as is_online
    from public.profiles p
    left join public.social_presence sp on sp.user_id = p.id
    where auth.uid() is not null
      and char_length(btrim(coalesce(search_term, ''))) >= 2
      and p.id <> auth.uid()
      and position(lower(btrim(search_term)) in lower(p.username)) > 0
    order by (lower(p.username) = lower(btrim(search_term))) desc, p.username
    limit 20;
$$;

create or replace function public.list_social_users(
    search_term text default null,
    result_offset integer default 0
)
returns table (id uuid, username text, avatar_url text, is_online boolean)
language sql
security definer
set search_path = ''
stable
as $$
    select p.id,
           p.username,
           p.avatar_url,
           coalesce(sp.last_seen_at >= now() - interval '2 minutes', false) as is_online
    from public.profiles p
    left join public.social_presence sp on sp.user_id = p.id
    where auth.uid() is not null
      and p.id <> auth.uid()
      and (
          nullif(btrim(coalesce(search_term, '')), '') is null
          or (
              char_length(btrim(coalesce(search_term, ''))) >= 2
              and position(lower(btrim(search_term)) in lower(p.username)) > 0
          )
      )
    order by lower(p.username), p.id
    limit 20
    offset least(greatest(coalesce(result_offset, 0), 0), 10000);
$$;

drop function if exists public.get_public_social_profile(uuid);
create function public.get_public_social_profile(target_user_id uuid)
returns table (
    id uuid,
    username text,
    avatar_url text,
    banner_url text,
    bio text,
    accent_color text,
    is_online boolean
)
language sql
security definer
set search_path = ''
stable
as $$
    select p.id,
           p.username,
           p.avatar_url,
           p.banner_url,
           p.bio,
           p.accent_color,
           coalesce(sp.last_seen_at >= now() - interval '2 minutes', false) as is_online
    from public.profiles p
    left join public.social_presence sp on sp.user_id = p.id
    where auth.uid() is not null
      and p.id = target_user_id
      and p.id <> auth.uid()
    limit 1;
$$;

drop function if exists public.get_social_overview();
create function public.get_social_overview()
returns table (
    friendship_id uuid,
    user_id uuid,
    username text,
    avatar_url text,
    status text,
    is_requester boolean,
    is_online boolean
)
language sql
security definer
set search_path = ''
stable
as $$
    select f.id,
           p.id,
           p.username,
           p.avatar_url,
           f.status,
           f.requester_id = auth.uid(),
           coalesce(sp.last_seen_at >= now() - interval '2 minutes', false)
    from public.friendships f
    join public.profiles p
      on p.id = case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end
    left join public.social_presence sp on sp.user_id = p.id
    where auth.uid() is not null
      and auth.uid() in (f.requester_id, f.addressee_id)
    order by f.created_at desc;
$$;

revoke all on function public.record_social_presence() from public, anon;
revoke all on function public.search_social_users(text) from public, anon;
revoke all on function public.list_social_users(text, integer) from public, anon;
revoke all on function public.get_public_social_profile(uuid) from public, anon;
revoke all on function public.get_social_overview() from public, anon;
grant execute on function public.record_social_presence() to authenticated;
grant execute on function public.search_social_users(text) to authenticated;
grant execute on function public.list_social_users(text, integer) to authenticated;
grant execute on function public.get_public_social_profile(uuid) to authenticated;
grant execute on function public.get_social_overview() to authenticated;

create table if not exists public.friend_messages (
    id uuid primary key default gen_random_uuid(),
    sender_id uuid not null references auth.users (id) on delete cascade,
    recipient_id uuid not null references auth.users (id) on delete cascade,
    body text not null default '' check (char_length(body) <= 2000),
    share_data jsonb,
    created_at timestamptz not null default now(),
    constraint friend_messages_distinct_users check (sender_id <> recipient_id),
    constraint friend_messages_content_present check (
        char_length(btrim(body)) > 0 or share_data is not null
    ),
    constraint friend_messages_share_shape check (
        share_data is null
        or (
            jsonb_typeof(share_data) = 'object'
            and coalesce(share_data ->> 'kind' in ('anime', 'episode'), false)
            and char_length(coalesce(share_data ->> 'id', '')) between 1 and 100
            and char_length(coalesce(share_data ->> 'title', '')) between 1 and 200
            and char_length(coalesce(share_data ->> 'poster_url', '')) <= 2048
            and (
                share_data ->> 'kind' = 'anime'
                or coalesce((share_data ->> 'episode') ~ '^[1-9][0-9]{0,3}$', false)
            )
        )
    )
);

create index if not exists friend_messages_conversation_idx
    on public.friend_messages (sender_id, recipient_id, created_at desc);
create index if not exists friend_messages_recipient_conversation_idx
    on public.friend_messages (recipient_id, sender_id, created_at desc);

alter table public.friend_messages enable row level security;
revoke all on table public.friend_messages from anon, authenticated;
grant select, insert on table public.friend_messages to authenticated;

drop policy if exists "Friends can read their conversation" on public.friend_messages;
create policy "Friends can read their conversation"
    on public.friend_messages for select
    to authenticated
    using (
        (select auth.uid()) in (sender_id, recipient_id)
        and exists (
            select 1
            from public.friendships f
            where f.status = 'accepted'
              and least(f.requester_id, f.addressee_id) = least(sender_id, recipient_id)
              and greatest(f.requester_id, f.addressee_id) = greatest(sender_id, recipient_id)
        )
    );

drop policy if exists "Friends can send each other messages" on public.friend_messages;
create policy "Friends can send each other messages"
    on public.friend_messages for insert
    to authenticated
    with check (
        sender_id = (select auth.uid())
        and exists (
            select 1
            from public.friendships f
            where f.status = 'accepted'
              and least(f.requester_id, f.addressee_id) = least(sender_id, recipient_id)
              and greatest(f.requester_id, f.addressee_id) = greatest(sender_id, recipient_id)
        )
    );

alter table public.profiles
    add column if not exists equipped_badge text;

drop function if exists public.get_public_social_profile(uuid);
create function public.get_public_social_profile(target_user_id uuid)
returns table (
    id uuid,
    username text,
    avatar_url text,
    banner_url text,
    bio text,
    accent_color text,
    is_online boolean,
    equipped_badge text,
    equipped_badge_title text
)
language sql
security definer
set search_path = ''
stable
as $$
    select p.id,
           p.username,
           p.avatar_url,
           p.banner_url,
           p.bio,
           p.accent_color,
           coalesce(sp.last_seen_at >= now() - interval '2 minutes', false),
           p.equipped_badge,
           badge.title
    from public.profiles p
    left join public.social_presence sp on sp.user_id = p.id
    left join public.economy_catalog badge
      on badge.category = 'achievement'
     and badge.id = p.equipped_badge
    where auth.uid() is not null
      and p.id = target_user_id
      and p.id <> auth.uid()
    limit 1;
$$;
revoke all on function public.get_public_social_profile(uuid) from public, anon;
grant execute on function public.get_public_social_profile(uuid) to authenticated;

alter table public.friend_messages
    add column if not exists media_path text;

alter table public.friend_messages
    drop constraint if exists friend_messages_media_path_shape;
alter table public.friend_messages
    add constraint friend_messages_media_path_shape check (
        media_path is null
        or (
            char_length(media_path) <= 300
            and split_part(media_path, '/', 1) = sender_id::text
            and split_part(media_path, '/', 2) = recipient_id::text
            and split_part(media_path, '/', 3) <> ''
        )
    );
alter table public.friend_messages
    drop constraint if exists friend_messages_content_present;
alter table public.friend_messages
    add constraint friend_messages_content_present check (
        char_length(btrim(body)) > 0 or share_data is not null or media_path is not null
    );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('friend-chat-media', 'friend-chat-media', false, 6291456, array['image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Friends can read chat images" on storage.objects;
create policy "Friends can read chat images"
    on storage.objects for select
    to authenticated
    using (
        bucket_id = 'friend-chat-media'
        and (select auth.uid())::text in ((storage.foldername(name))[1], (storage.foldername(name))[2])
        and exists (
            select 1
            from public.friendships f
            where f.status = 'accepted'
              and least(f.requester_id, f.addressee_id) =
                  least((storage.foldername(name))[1]::uuid, (storage.foldername(name))[2]::uuid)
              and greatest(f.requester_id, f.addressee_id) =
                  greatest((storage.foldername(name))[1]::uuid, (storage.foldername(name))[2]::uuid)
        )
    );

drop policy if exists "Friends can upload chat images" on storage.objects;
create policy "Friends can upload chat images"
    on storage.objects for insert
    to authenticated
    with check (
        bucket_id = 'friend-chat-media'
        and (storage.foldername(name))[1] = (select auth.uid())::text
        and exists (
            select 1
            from public.friendships f
            where f.status = 'accepted'
              and least(f.requester_id, f.addressee_id) =
                  least((storage.foldername(name))[1]::uuid, (storage.foldername(name))[2]::uuid)
              and greatest(f.requester_id, f.addressee_id) =
                  greatest((storage.foldername(name))[1]::uuid, (storage.foldername(name))[2]::uuid)
        )
    );

create table if not exists public.friend_message_reads (
    user_id uuid not null references auth.users (id) on delete cascade,
    friend_id uuid not null references auth.users (id) on delete cascade,
    last_read_at timestamptz not null default now(),
    primary key (user_id, friend_id),
    constraint friend_message_reads_distinct_users check (user_id <> friend_id)
);

alter table public.friend_message_reads enable row level security;
revoke all on table public.friend_message_reads from anon, authenticated;

create or replace function public.mark_friend_messages_read(friend_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null or friend_user_id = auth.uid() then
        raise exception 'Invalid conversation';
    end if;
    if not exists (
        select 1 from public.friendships f
        where f.status = 'accepted'
          and least(f.requester_id, f.addressee_id) = least(auth.uid(), friend_user_id)
          and greatest(f.requester_id, f.addressee_id) = greatest(auth.uid(), friend_user_id)
    ) then
        raise exception 'Friendship required';
    end if;
    insert into public.friend_message_reads (user_id, friend_id, last_read_at)
    values (auth.uid(), friend_user_id, now())
    on conflict (user_id, friend_id) do update set last_read_at = excluded.last_read_at;
end;
$$;

drop function if exists public.get_social_overview();
create function public.get_social_overview()
returns table (
    friendship_id uuid,
    user_id uuid,
    username text,
    avatar_url text,
    status text,
    is_requester boolean,
    is_online boolean,
    last_message_preview text,
    unread_count bigint,
    last_message_at timestamptz
)
language sql
security definer
set search_path = ''
stable
as $$
    select f.id,
           p.id,
           p.username,
           p.avatar_url,
           f.status,
           f.requester_id = auth.uid(),
           coalesce(sp.last_seen_at >= now() - interval '2 minutes', false),
           case
               when lm.media_path is not null then 'Изображение'
               when lm.share_data is not null then coalesce(lm.share_data ->> 'title', 'Аниме')
               else coalesce(nullif(lm.body, ''), '')
           end,
           (select count(*)
            from public.friend_messages unread
            where unread.sender_id = p.id
              and unread.recipient_id = auth.uid()
              and unread.created_at > coalesce(reads.last_read_at, '-infinity'::timestamptz)),
           lm.created_at
    from public.friendships f
    join public.profiles p
      on p.id = case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end
    left join public.social_presence sp on sp.user_id = p.id
    left join public.friend_message_reads reads
      on reads.user_id = auth.uid() and reads.friend_id = p.id
    left join lateral (
        select m.body, m.share_data, m.media_path, m.created_at
        from public.friend_messages m
        where (m.sender_id = auth.uid() and m.recipient_id = p.id)
           or (m.sender_id = p.id and m.recipient_id = auth.uid())
        order by m.created_at desc
        limit 1
    ) lm on true
    where auth.uid() is not null
      and auth.uid() in (f.requester_id, f.addressee_id)
    order by f.created_at desc;
$$;

revoke all on function public.mark_friend_messages_read(uuid) from public, anon;
revoke all on function public.get_social_overview() from public, anon;
grant execute on function public.mark_friend_messages_read(uuid) to authenticated;
grant execute on function public.get_social_overview() to authenticated;

create table if not exists public.economy_daily_progress (
    user_id uuid not null references auth.users (id) on delete cascade,
    quest_date date not null,
    quest_id text not null,
    progress integer not null default 0 check (progress >= 0),
    completed_at timestamptz,
    primary key (user_id, quest_date, quest_id)
);
alter table public.economy_daily_progress
    drop constraint if exists economy_daily_progress_quest_id_check;

create table if not exists public.economy_story_progress (
    user_id uuid not null references auth.users (id) on delete cascade,
    quest_id text not null,
    progress integer not null default 0 check (progress >= 0),
    completed_at timestamptz,
    primary key (user_id, quest_id)
);
alter table public.economy_story_progress
    drop constraint if exists economy_story_progress_quest_id_check;

create table if not exists public.economy_activity (
    user_id uuid primary key references auth.users (id) on delete cascade,
    watched_episodes integer not null default 0 check (watched_episodes >= 0),
    favorites_added integer not null default 0 check (favorites_added >= 0),
    login_count integer not null default 0 check (login_count >= 0)
);
alter table public.economy_activity
    add column if not exists login_count integer not null default 0 check (login_count >= 0);

create table if not exists public.economy_achievements (
    user_id uuid not null references auth.users (id) on delete cascade,
    achievement_id text not null,
    unlocked_at timestamptz not null default now(),
    primary key (user_id, achievement_id)
);
alter table public.economy_achievements
    drop constraint if exists economy_achievements_achievement_id_check;

create table if not exists public.economy_login_events (
    user_id uuid not null references auth.users (id) on delete cascade,
    login_date date not null,
    primary key (user_id, login_date)
);

create table if not exists public.watch_heartbeats (
    user_id uuid not null references auth.users (id) on delete cascade,
    anime_id text not null,
    episode integer not null check (episode > 0),
    last_position numeric not null default 0,
    duration_seconds integer not null,
    last_ping_at timestamptz not null default now(),
    watched_seconds integer not null default 0,
    completed_at timestamptz,
    primary key (user_id, anime_id, episode)
);

create table if not exists public.completed_episodes (
    user_id uuid not null references auth.users (id) on delete cascade,
    anime_id text not null,
    episode integer not null,
    completed_at timestamptz not null default now(),
    primary key (user_id, anime_id, episode)
);

alter table public.economy_daily_progress enable row level security;
alter table public.economy_story_progress enable row level security;
alter table public.economy_activity enable row level security;
alter table public.economy_achievements enable row level security;
alter table public.economy_catalog enable row level security;
alter table public.economy_catalog_sync enable row level security;
alter table public.economy_login_events enable row level security;
alter table public.watch_heartbeats enable row level security;
alter table public.completed_episodes enable row level security;
revoke all on table public.economy_daily_progress, public.economy_story_progress, public.economy_activity,
    public.economy_achievements, public.economy_catalog, public.economy_catalog_sync,
    public.economy_login_events, public.watch_heartbeats, public.completed_episodes,
    public.economy_favorite_events
    from anon, authenticated;
grant select on table public.economy_daily_progress, public.economy_story_progress, public.economy_activity,
    public.economy_achievements, public.economy_catalog to authenticated;
grant select on table public.economy_catalog_sync to service_role;

drop policy if exists "Authenticated users can read the economy catalog" on public.economy_catalog;
create policy "Authenticated users can read the economy catalog"
    on public.economy_catalog for select to authenticated
    using (true);

drop policy if exists "Users can read their own economy progress" on public.economy_daily_progress;
create policy "Users can read their own economy progress"
    on public.economy_daily_progress for select to authenticated
    using ((select auth.uid()) = user_id);
drop policy if exists "Users can read their own story progress" on public.economy_story_progress;
create policy "Users can read their own story progress"
    on public.economy_story_progress for select to authenticated
    using ((select auth.uid()) = user_id);
drop policy if exists "Users can read their own economy activity" on public.economy_activity;
create policy "Users can read their own economy activity"
    on public.economy_activity for select to authenticated
    using ((select auth.uid()) = user_id);
drop policy if exists "Users can read their own achievements" on public.economy_achievements;
create policy "Users can read their own achievements"
    on public.economy_achievements for select to authenticated
    using ((select auth.uid()) = user_id);

create or replace function public.replace_economy_catalog(catalog_items jsonb)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
    item jsonb;
    item_id text;
    item_category text;
    item_title text;
    item_description text;
    item_event text;
    item_target integer;
    item_reward integer;
    item_sort_order integer;
    synced_at_result timestamptz;
begin
    if auth.role() is distinct from 'service_role' then
        raise exception 'Service role required';
    end if;
    perform pg_advisory_xact_lock(520, 1);
    if jsonb_typeof(catalog_items) is distinct from 'array' then
        raise exception 'Catalog must be an array';
    end if;
    if jsonb_array_length(catalog_items) not between 1 and 100 then
        raise exception 'Catalog must contain between 1 and 100 entries';
    end if;

    delete from public.economy_catalog where id is not null;
    for item in select value from jsonb_array_elements(catalog_items) as entries(value) loop
        if jsonb_typeof(item) is distinct from 'object'
           or jsonb_typeof(item -> 'id') is distinct from 'string'
           or jsonb_typeof(item -> 'category') is distinct from 'string'
           or jsonb_typeof(item -> 'title') is distinct from 'string'
           or jsonb_typeof(item -> 'description') is distinct from 'string'
           or jsonb_typeof(item -> 'event') is distinct from 'string'
           or jsonb_typeof(item -> 'target') is distinct from 'number'
           or jsonb_typeof(item -> 'reward') is distinct from 'number'
           or jsonb_typeof(item -> 'sort_order') is distinct from 'number' then
            raise exception 'Invalid economy catalog entry';
        end if;

        item_id := item ->> 'id';
        item_category := item ->> 'category';
        item_title := btrim(item ->> 'title');
        item_description := btrim(item ->> 'description');
        item_event := item ->> 'event';
        if item_id !~ '^[a-z0-9][a-z0-9_]{0,63}$'
           or item_category not in ('daily', 'story', 'achievement')
           or char_length(item_title) not between 1 and 80
           or char_length(item_description) > 200
           or item_event not in ('login', 'episode_completed', 'favorite_added') then
            raise exception 'Invalid economy catalog entry';
        end if;

        if (item ->> 'target')::numeric <> trunc((item ->> 'target')::numeric)
           or (item ->> 'reward')::numeric <> trunc((item ->> 'reward')::numeric)
           or (item ->> 'sort_order')::numeric <> trunc((item ->> 'sort_order')::numeric) then
            raise exception 'Catalog values must be integers';
        end if;
        item_target := (item ->> 'target')::integer;
        item_reward := (item ->> 'reward')::integer;
        item_sort_order := (item ->> 'sort_order')::integer;
        if item_target not between 1 and 100000
           or item_reward not between 0 and 100000
           or item_sort_order not between 0 and 1000 then
            raise exception 'Catalog values are out of range';
        end if;

        insert into public.economy_catalog (
            id, category, title, description, event, target, reward, sort_order
        ) values (
            item_id, item_category, item_title, item_description, item_event,
            item_target, item_reward, item_sort_order
        );
    end loop;

    insert into public.economy_catalog_sync (id, synced_at)
    values (1, clock_timestamp())
    on conflict (id) do update set synced_at = excluded.synced_at
    returning synced_at into synced_at_result;
    return synced_at_result;
end;
$$;

create or replace function public.process_economy_event(target_user uuid, target_event text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    definition record;
    current_progress integer;
    current_completion timestamptz;
    current_total integer;
    rows_changed integer;
    today_utc date := (clock_timestamp() at time zone 'utc')::date;
begin
    if target_user is null
       or target_event not in ('login', 'episode_completed', 'favorite_added') then
        raise exception 'Invalid economy event';
    end if;

    for definition in
        select id, category, target, reward
        from public.economy_catalog
        where category in ('daily', 'story') and event = target_event
        order by sort_order, id
    loop
        if definition.category = 'daily' then
            insert into public.economy_daily_progress (user_id, quest_date, quest_id)
            values (target_user, today_utc, definition.id)
            on conflict do nothing;
            select progress, completed_at into current_progress, current_completion
            from public.economy_daily_progress
            where user_id = target_user
              and quest_date = today_utc
              and quest_id = definition.id
            for update;
        else
            insert into public.economy_story_progress (user_id, quest_id)
            values (target_user, definition.id)
            on conflict do nothing;
            select progress, completed_at into current_progress, current_completion
            from public.economy_story_progress
            where user_id = target_user and quest_id = definition.id
            for update;
        end if;
        if current_completion is not null then continue; end if;

        current_progress := least(definition.target, current_progress + 1);
        if definition.category = 'daily' then
            update public.economy_daily_progress
            set progress = current_progress,
                completed_at = case when current_progress >= definition.target then clock_timestamp() end
            where user_id = target_user
              and quest_date = today_utc
              and quest_id = definition.id;
        else
            update public.economy_story_progress
            set progress = current_progress,
                completed_at = case when current_progress >= definition.target then clock_timestamp() end
            where user_id = target_user and quest_id = definition.id;
        end if;

        if current_progress >= definition.target then
            update public.profiles
            set yamikoe_coins = yamikoe_coins + definition.reward
            where id = target_user;
        end if;
    end loop;

    select case target_event
        when 'login' then login_count
        when 'episode_completed' then watched_episodes
        when 'favorite_added' then favorites_added
    end
    into current_total
    from public.economy_activity
    where user_id = target_user;
    current_total := coalesce(current_total, 0);

    for definition in
        select id, target, reward
        from public.economy_catalog
        where category = 'achievement'
          and event = target_event
          and target <= current_total
        order by sort_order, id
    loop
        insert into public.economy_achievements (user_id, achievement_id)
        values (target_user, definition.id)
        on conflict do nothing;
        get diagnostics rows_changed = row_count;
        if rows_changed > 0 then
            update public.profiles
            set yamikoe_coins = yamikoe_coins + definition.reward
            where id = target_user;
        end if;
    end loop;
end;
$$;

create or replace function public.reconcile_economy_catalog(target_user uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    definition record;
    current_progress integer;
    current_completion timestamptz;
    current_total integer;
    rows_changed integer;
begin
    if target_user is null then raise exception 'Authentication required'; end if;

    for definition in
        select id, event, target, reward
        from public.economy_catalog
        where category = 'story'
        order by sort_order, id
    loop
        select case definition.event
            when 'login' then login_count
            when 'episode_completed' then watched_episodes
            when 'favorite_added' then favorites_added
        end
        into current_total
        from public.economy_activity
        where user_id = target_user;
        current_total := coalesce(current_total, 0);

        insert into public.economy_story_progress (user_id, quest_id)
        values (target_user, definition.id)
        on conflict do nothing;
        select progress, completed_at into current_progress, current_completion
        from public.economy_story_progress
        where user_id = target_user and quest_id = definition.id
        for update;
        if current_completion is not null then continue; end if;

        current_progress := greatest(current_progress, least(definition.target, current_total));
        if current_progress >= definition.target then
            update public.economy_story_progress
            set progress = current_progress, completed_at = clock_timestamp()
            where user_id = target_user and quest_id = definition.id;
            update public.profiles
            set yamikoe_coins = yamikoe_coins + definition.reward
            where id = target_user;
        else
            update public.economy_story_progress
            set progress = current_progress
            where user_id = target_user and quest_id = definition.id;
        end if;
    end loop;

    for definition in
        select id, event, target, reward
        from public.economy_catalog
        where category = 'achievement'
        order by sort_order, id
    loop
        select case definition.event
            when 'login' then login_count
            when 'episode_completed' then watched_episodes
            when 'favorite_added' then favorites_added
        end
        into current_total
        from public.economy_activity
        where user_id = target_user;
        if coalesce(current_total, 0) < definition.target then continue; end if;

        insert into public.economy_achievements (user_id, achievement_id)
        values (target_user, definition.id)
        on conflict do nothing;
        get diagnostics rows_changed = row_count;
        if rows_changed > 0 then
            update public.profiles
            set yamikoe_coins = yamikoe_coins + definition.reward
            where id = target_user;
        end if;
    end loop;
end;
$$;

create or replace function public.record_app_login()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    rows_changed integer;
    today_utc date := (clock_timestamp() at time zone 'utc')::date;
begin
    if auth.uid() is null then raise exception 'Authentication required'; end if;
    insert into public.economy_login_events (user_id, login_date)
    values (auth.uid(), today_utc)
    on conflict do nothing;
    get diagnostics rows_changed = row_count;
    if rows_changed = 0 then return; end if;

    insert into public.economy_activity (user_id) values (auth.uid())
    on conflict (user_id) do nothing;
    update public.economy_activity
    set login_count = login_count + 1
    where user_id = auth.uid();
    perform public.process_economy_event(auth.uid(), 'login');
end;
$$;

create or replace function public.record_watch_heartbeat(
    target_anime_id text,
    target_episode integer,
    current_position numeric,
    current_duration numeric
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    uid uuid := auth.uid();
    heartbeat public.watch_heartbeats%rowtype;
    elapsed_seconds integer;
    position_delta numeric;
    new_watched integer;
    was_inserted integer;
begin
    if uid is null then raise exception 'Authentication required'; end if;
    if char_length(coalesce(target_anime_id, '')) not between 1 and 100
       or target_episode is null or target_episode not between 1 and 10000
       or current_duration is null or current_position is null
       or current_duration < 300 or current_duration > 21600
       or current_position < 0 or current_position > current_duration then
        raise exception 'Invalid playback heartbeat';
    end if;

    insert into public.watch_heartbeats (
        user_id, anime_id, episode, last_position, duration_seconds, last_ping_at
    ) values (
        uid, target_anime_id, target_episode, current_position,
        round(current_duration)::integer, clock_timestamp()
    )
    on conflict (user_id, anime_id, episode) do nothing;

    select * into heartbeat
    from public.watch_heartbeats
    where user_id = uid and anime_id = target_anime_id and episode = target_episode
    for update;

    if heartbeat.completed_at is not null then return false; end if;
    if abs(current_duration - heartbeat.duration_seconds) > greatest(5, heartbeat.duration_seconds * 0.02) then
        raise exception 'Playback duration changed';
    end if;

    elapsed_seconds := floor(extract(epoch from (clock_timestamp() - heartbeat.last_ping_at)))::integer;
    position_delta := current_position - heartbeat.last_position;
    if elapsed_seconds between 10 and 75
       and position_delta >= elapsed_seconds * 0.2
       and position_delta <= elapsed_seconds * 2.5 + 5 then
        new_watched := least(round(current_duration)::integer,
            heartbeat.watched_seconds + least(elapsed_seconds, floor(position_delta)::integer));
    else
        new_watched := heartbeat.watched_seconds;
    end if;

    update public.watch_heartbeats
    set last_position = current_position,
        duration_seconds = round(current_duration)::integer,
        last_ping_at = clock_timestamp(),
        watched_seconds = new_watched
    where user_id = uid and anime_id = target_anime_id and episode = target_episode;

    if new_watched >= ceil(current_duration * 0.8) then
        insert into public.completed_episodes (user_id, anime_id, episode)
        values (uid, target_anime_id, target_episode)
        on conflict do nothing;
        get diagnostics was_inserted = row_count;
        if was_inserted > 0 then
            insert into public.economy_activity (user_id) values (uid)
            on conflict (user_id) do nothing;
            update public.economy_activity
            set watched_episodes = watched_episodes + 1
            where user_id = uid;
            perform public.process_economy_event(uid, 'episode_completed');
            update public.watch_heartbeats
            set completed_at = clock_timestamp()
            where user_id = uid and anime_id = target_anime_id and episode = target_episode;
            return true;
        end if;
        return true;
    end if;
    return false;
end;
$$;

create or replace function public.record_new_favorite_economy()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    new_favorite_event integer;
begin
    insert into public.economy_favorite_events (user_id, anime_id)
    values (new.user_id, new.anime_id)
    on conflict do nothing;
    get diagnostics new_favorite_event = row_count;
    if new_favorite_event = 0 then return new; end if;

    insert into public.economy_activity (user_id) values (new.user_id)
    on conflict (user_id) do nothing;
    update public.economy_activity
    set favorites_added = favorites_added + 1
    where user_id = new.user_id;
    perform public.process_economy_event(new.user_id, 'favorite_added');
    return new;
end;
$$;

drop trigger if exists favorites_economy_progress on public.favorites;
create trigger favorites_economy_progress
    after insert on public.favorites
    for each row execute function public.record_new_favorite_economy();

create or replace function public.get_economy_state()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    uid uuid := auth.uid();
begin
    if uid is null then raise exception 'Authentication required'; end if;
    perform public.reconcile_economy_catalog(uid);
    return jsonb_build_object(
        'coins', (select yamikoe_coins from public.profiles where id = uid),
        'equipped_badge', (select equipped_badge from public.profiles where id = uid),
        'quests', coalesce((
            select jsonb_agg(jsonb_build_object(
                'quest_id', c.id,
                'title', c.title,
                'description', c.description,
                'target', c.target,
                'reward', c.reward,
                'progress', coalesce(q.progress, 0),
                'completed', coalesce(q.completed_at is not null, false)
            ) order by c.sort_order, c.id)
            from public.economy_catalog c
            left join public.economy_daily_progress q
              on q.user_id = uid
             and q.quest_date = (clock_timestamp() at time zone 'utc')::date
             and q.quest_id = c.id
            where c.category = 'daily'
        ), '[]'::jsonb),
        'story_quests', coalesce((
            select jsonb_agg(jsonb_build_object(
                'quest_id', c.id,
                'title', c.title,
                'description', c.description,
                'target', c.target,
                'reward', c.reward,
                'progress', coalesce(q.progress, 0),
                'completed', coalesce(q.completed_at is not null, false)
            ) order by c.sort_order, c.id)
            from public.economy_catalog c
            left join public.economy_story_progress q
              on q.user_id = uid and q.quest_id = c.id
            where c.category = 'story'
        ), '[]'::jsonb),
        'achievements', coalesce((
            select jsonb_agg(jsonb_build_object(
                'achievement_id', c.id,
                'title', c.title,
                'description', c.description,
                'reward', c.reward,
                'unlocked', a.achievement_id is not null,
                'unlocked_at', a.unlocked_at
            ) order by c.sort_order, c.id)
            from public.economy_catalog c
            left join public.economy_achievements a
              on a.user_id = uid and a.achievement_id = c.id
            where c.category = 'achievement'
        ), '[]'::jsonb),
        'activity', coalesce((
            select jsonb_build_object(
                'watched_episodes', s.watched_episodes,
                'favorites_added', s.favorites_added,
                'login_count', s.login_count
            )
            from public.economy_activity s where s.user_id = uid
        ), '{"watched_episodes":0,"favorites_added":0,"login_count":0}'::jsonb)
    );
end;
$$;

create or replace function public.equip_economy_badge(target_achievement text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    if auth.uid() is null then raise exception 'Authentication required'; end if;
    if target_achievement is not null and (
        not exists (
            select 1 from public.economy_catalog
            where category = 'achievement' and id = target_achievement
        )
        or not exists (
            select 1 from public.economy_achievements
            where user_id = auth.uid() and achievement_id = target_achievement
        )
    ) then
        raise exception 'Achievement is not unlocked';
    end if;
    update public.profiles
    set equipped_badge = target_achievement
    where id = auth.uid();
end;
$$;

drop function if exists public.grant_economy_achievement(uuid, text);
drop function if exists public.increment_daily_quest(uuid, text);
drop function if exists public.increment_story_quest(uuid, text);
revoke all on function public.replace_economy_catalog(jsonb) from public, anon, authenticated;
grant execute on function public.replace_economy_catalog(jsonb) to service_role;
revoke all on function public.process_economy_event(uuid, text) from public, anon, authenticated;
revoke all on function public.reconcile_economy_catalog(uuid) from public, anon, authenticated;
revoke all on function public.record_new_favorite_economy() from public, anon, authenticated;
revoke all on function public.record_app_login() from public, anon;
revoke all on function public.record_watch_heartbeat(text, integer, numeric, numeric) from public, anon;
revoke all on function public.get_economy_state() from public, anon;
revoke all on function public.equip_economy_badge(text) from public, anon;
grant execute on function public.record_app_login() to authenticated;
grant execute on function public.record_watch_heartbeat(text, integer, numeric, numeric) to authenticated;
grant execute on function public.get_economy_state() to authenticated;
grant execute on function public.equip_economy_badge(text) to authenticated;
