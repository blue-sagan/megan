-- Mark a fully uploaded chat attachment as retained by its conversation.
-- This is not a backup; it prevents abandoned-upload cleanup from expiring a file that the user kept in chat.
create or replace function public.megan_keep_chat_file(p_file_id uuid)
returns public.megan_chat_files
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
  v_file public.megan_chat_files;
begin
  if v_user_id is null then
    raise exception 'Sign in to keep this chat attachment.' using errcode = '28000';
  end if;
  update public.megan_chat_files f
    set expires_at = null
    where f.id = p_file_id
      and f.user_id = v_user_id
      and f.status = 'ready'
    returning f.* into v_file;
  if not found then
    raise exception 'Completed chat attachment not found.' using errcode = 'P0002';
  end if;
  return v_file;
end;
$$;

revoke all on function public.megan_keep_chat_file(uuid) from public, anon;
grant execute on function public.megan_keep_chat_file(uuid) to authenticated;
