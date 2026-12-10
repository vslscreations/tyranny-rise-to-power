import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { serve } from 'https://deno.land/std@0.168.0/http/server.ts';
import { createTecMobileUrlHandler } from './handler.mjs';

serve(createTecMobileUrlHandler({
  createClient,
  env: (name: string) => Deno.env.get(name),
}));
