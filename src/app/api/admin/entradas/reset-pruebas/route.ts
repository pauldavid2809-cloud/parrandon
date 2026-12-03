import { fail, ok, route } from '@/lib/api';
import { supabaseAdmin } from '@/lib/supabase-admin';

export const POST = route(async () => {
  if (!supabaseAdmin) return fail('Para restablecer estas entradas, conecta la aplicación a Supabase.', 503);

  const { data, error } = await supabaseAdmin.rpc('reset_entradas_prueba');
  if (error?.code === 'PGRST202') {
    return fail('Falta instalar reset_entradas_prueba.sql en Supabase.', 503);
  }
  if (error?.code === 'P0001') return fail(error.message, 409);
  if (error) throw error;

  return ok({ count: data });
}, ['admin']);
