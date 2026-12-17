-- Supabase-provided event trigger function; not callable via RPC, but silence the linter.
revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
