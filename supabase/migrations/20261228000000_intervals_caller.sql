-- Lets the database call the `intervals` Edge Function (which holds the Intervals.icu key).
-- The function only answers callers that send this random token; it knows just the token's SHA-256.
create extension if not exists pg_net with schema extensions;
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'intervals_function_token', 'Sent by the database to the intervals Edge Function');
